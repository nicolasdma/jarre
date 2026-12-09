/**
 * convex/voice.ts on convex-test (plan 6.1): the happy path, no session, an
 * account off the list, someone else's rows and a wrong service key; plus
 * what front E's sheet asks (plan 5.3): a repeated batch stores nothing twice,
 * two crossed batches read in order, someone else's transcript is not read,
 * a failed digest leaves `digest_status` as before, and `voice_daily` adds on
 * the close.
 *
 * Every text here is made up: the repository is public.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { insertRow } from '../../convex/lib/rows';
import { STALE_SESSION_MS, TRACE_INSTRUCTION_MAX, TRACE_NOTE_MAX, TRACE_NOTES_TOTAL_MAX } from '../../convex/voice';
import { errorCode, GUEST, harness, OWNER, service, wrongService, type TestConvex } from './harness';

const LESSON = 'lesson-a';
const OTHER_LESSON = 'lesson-b';

async function seedContent(t: TestConvex) {
  await t.run(async (ctx) => {
    for (const id of [LESSON, OTHER_LESSON]) {
      await insertRow(ctx, 'resources', { id, title: `Title of ${id}`, type: 'book', phase: '1' });
    }
    await insertRow(ctx, 'resources', { id: 'guest-own', title: 'Guest notes', type: 'article', phase: '1', created_by: GUEST.id });
    for (const [id, name] of [['c-one', 'One'], ['c-two', 'Two'], ['c-pre', 'Before']] as const) {
      await insertRow(ctx, 'concepts', { id, name, slug: id, canonical_definition: `${name} defined.`, phase: '1' });
    }
    await insertRow(ctx, 'resource_concepts', { resource_id: LESSON, concept_id: 'c-one' });
    await insertRow(ctx, 'resource_concepts', { resource_id: LESSON, concept_id: 'c-pre', is_prerequisite: true });
    await insertRow(ctx, 'resource_concepts', { resource_id: LESSON, concept_id: 'c-two' });
    const section = (id: string, resource_id: string, concept_id: string, sort_order: number) =>
      insertRow(ctx, 'resource_sections', {
        id, resource_id, concept_id, sort_order, section_title: `Section ${id}`, content_markdown: 'Text.',
      });
    await section('s-2', LESSON, 'c-two', 2);
    await section('s-1', LESSON, 'c-one', 1);
    await section('s-other', OTHER_LESSON, 'c-one', 1);
    await insertRow(ctx, 'lesson_drills', { resource_id: LESSON, slug: 'd1', title: 'Drill', text_en: 'Say it.' });
    await insertRow(ctx, 'user_resources', { id: 'ur-owner', user_id: OWNER.id, title: 'My article' });
    await insertRow(ctx, 'user_resources', { id: 'ur-guest', user_id: GUEST.id, title: 'Their article' });
    await insertRow(ctx, 'user_resource_concepts', {
      user_resource_id: 'ur-owner', concept_id: 'c-one', extracted_concept_name: 'one-ish',
    });
  });
}

async function setup() {
  const h = await harness();
  await seedContent(h.t);
  return h;
}

type Caller = Awaited<ReturnType<typeof harness>>['owner'];

const teaching = { session_type: 'teaching' as const, section_id: 's-1', resource_id: LESSON, user_resource_id: null };

async function startSession(caller: Caller, overrides: Record<string, unknown> = {}) {
  return (await caller.mutation(api.voice.start, { ...teaching, ...overrides } as never)).id as string;
}

const line = (n: number, role: 'user' | 'model' = 'user', at = n) => ({
  role,
  text: `line ${n}`,
  timestamp: new Date(Date.UTC(2026, 0, 1, 10, 0, at)).toISOString(),
  client_turn_id: `turn-${n}`,
  client_seq: n,
});

const sessionRow = (t: TestConvex, id: string) =>
  t.run(async (ctx) => ctx.db.query('voice_sessions').withIndex('by_id_key', (q) => q.eq('id', id)).unique());

const patchSession = (t: TestConvex, id: string, patch: Record<string, unknown>) =>
  t.run(async (ctx) => {
    const row = await ctx.db.query('voice_sessions').withIndex('by_id_key', (q) => q.eq('id', id)).unique();
    await ctx.db.patch(row!._id, patch);
  });

describe('voice.start', () => {
  it('opens a session of the signed-in user with the defaults of the table', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner);
    expect(await sessionRow(t, id)).toMatchObject({
      user_id: OWNER.id, session_type: 'teaching', section_id: 's-1', resource_id: LESSON,
      ended_at: null, turn_count: 0, digest_status: 'none', digest_attempts: 0, cached_summary: null,
    });
  });

  it('refuses no session, an account off the list, and references that do not exist', async () => {
    const { anonymous, outsider, owner } = await setup();
    expect(await errorCode(anonymous.mutation(api.voice.start, teaching))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.voice.start, teaching))).toBe('forbidden');
    expect(await errorCode(owner.mutation(api.voice.start, { ...teaching, section_id: 'nope' }))).toBe('invalid');
    expect(await errorCode(owner.mutation(api.voice.start, { ...teaching, resource_id: 'nope' }))).toBe('invalid');
    expect(
      await errorCode(owner.mutation(api.voice.start, {
        session_type: 'exploration', section_id: null, resource_id: null, user_resource_id: 'ur-guest',
      })),
    ).toBe('invalid');
  });
});

describe('voice.appendTranscript', () => {
  it('stores a batch and moves last_activity_at; the same batch again stores nothing', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner);
    const batch = [line(1), line(2, 'model'), line(2, 'model')];
    const args = { ...service, session_id: id, user_id: OWNER.id, rows: batch };
    expect(await t.mutation(api.voice.appendTranscript, args)).toEqual({ stored: 2 });
    expect(await t.mutation(api.voice.appendTranscript, args)).toEqual({ stored: 0 });
    const rows = await t.run(async (ctx) => ctx.db.query('voice_transcripts').collect());
    expect(rows.map((r) => r.client_turn_id).sort()).toEqual(['turn-1', 'turn-2']);
    expect(rows[0]).toMatchObject({ session_id: id, role: 'user', text: 'line 1', client_seq: 1 });
    expect((await sessionRow(t, id))?.last_activity_at).toEqual(expect.any(String));
  });

  it('two crossed batches read in the order of the conversation', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner);
    const send = (rows: ReturnType<typeof line>[]) =>
      t.mutation(api.voice.appendTranscript, { ...service, session_id: id, user_id: OWNER.id, rows });
    // The second half arrives first; lines 3 and 4 share a timestamp.
    await send([line(4, 'model', 3), line(5), line(6, 'model')]);
    await send([line(3, 'user', 3), line(1), line(2, 'model')]);

    const page = await owner.query(api.voice.transcript, { session_id: id, cursor: null, limit: 500 });
    expect(page.rows.map((r) => r.timestamp)).toEqual([...page.rows.map((r) => r.timestamp)].sort());
    expect(page.cursor).toBeNull();
    const input = await owner.query(api.voice.scoringInput, { session_id: id });
    expect(input.transcripts.map((r) => r.text)).toEqual(['line 1', 'line 2', 'line 3', 'line 4', 'line 5', 'line 6']);
    const digest = await t.query(api.voice.digestInput, { ...service, session_id: id, user_id: OWNER.id });
    expect(digest.transcripts.map((r) => r.client_seq)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('refuses a wrong key, a session of another user, a session that does not exist, and over 100 rows', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner);
    const rows = [line(1)];
    expect(await errorCode(t.mutation(api.voice.appendTranscript, { ...wrongService, session_id: id, user_id: OWNER.id, rows }))).toBe('forbidden');
    expect(await errorCode(t.mutation(api.voice.appendTranscript, { ...service, session_id: id, user_id: GUEST.id, rows }))).toBe('not_found');
    expect(await errorCode(t.mutation(api.voice.appendTranscript, { ...service, session_id: 'nope', user_id: OWNER.id, rows }))).toBe('not_found');
    const many = Array.from({ length: 101 }, (_, i) => line(i + 1));
    expect(await errorCode(t.mutation(api.voice.appendTranscript, { ...service, session_id: id, user_id: OWNER.id, rows: many }))).toBe('invalid');
    expect(await t.run(async (ctx) => ctx.db.query('voice_transcripts').collect())).toEqual([]);
  });
});

describe('voice.session and voice.transcript', () => {
  it('the owner reads the session and pages its transcript', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner);
    await t.mutation(api.voice.appendTranscript, {
      ...service, session_id: id, user_id: OWNER.id, rows: [line(1), line(2, 'model'), line(3)],
    });
    expect((await owner.query(api.voice.session, { session_id: id }))?.id).toBe(id);
    const first = await owner.query(api.voice.transcript, { session_id: id, cursor: null, limit: 2 });
    expect(first.rows.map((r) => r.text)).toEqual(['line 1', 'line 2']);
    expect(first.cursor).toEqual(expect.any(String));
    const second = await owner.query(api.voice.transcript, { session_id: id, cursor: first.cursor, limit: 2 });
    expect(second.rows.map((r) => r.text)).toEqual(['line 3']);
  });

  it('someone else\'s session and transcript are not read', async () => {
    const { t, owner, guest, anonymous, outsider } = await setup();
    const id = await startSession(owner);
    await t.mutation(api.voice.appendTranscript, { ...service, session_id: id, user_id: OWNER.id, rows: [line(1)] });
    expect(await guest.query(api.voice.session, { session_id: id })).toBeNull();
    const args = { session_id: id, cursor: null, limit: 10 };
    expect(await errorCode(guest.query(api.voice.transcript, args))).toBe('not_found');
    expect(await errorCode(anonymous.query(api.voice.transcript, args))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.voice.transcript, args))).toBe('forbidden');
    const scoring = await guest.query(api.voice.scoringInput, { session_id: id });
    expect(scoring).toMatchObject({ session: null, transcripts: [] });
  });
});

describe('voice.finalize', () => {
  it('closes once, counts the turns, adds the seconds to the day and marks the digest pending', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner);
    await patchSession(t, id, { started_at: '2026-01-01T10:00:00.000Z' });
    await t.mutation(api.voice.appendTranscript, { ...service, session_id: id, user_id: OWNER.id, rows: [line(1), line(2, 'model')] });
    const close = { ...service, session_id: id, user_id: OWNER.id, ended_at: '2026-01-01T10:02:05.900Z', diag: { counters: { stored: 2 }, events: [], usage: {} } };
    expect(await t.mutation(api.voice.finalize, close)).toEqual({ digest: true });
    expect(await sessionRow(t, id)).toMatchObject({
      ended_at: '2026-01-01T10:02:05.900Z', duration_seconds: 125, turn_count: 2, digest_status: 'pending',
      client_diag: { counters: { stored: 2 } },
    });
    const daily = () => t.run(async (ctx) => ctx.db.query('voice_daily').collect());
    expect(await daily()).toMatchObject([{ user_id: OWNER.id, day: '2026-01-01', seconds: 125, sessions: 1 }]);

    // `end` arrives again, later: the first close stands and the day does not grow.
    expect(await t.mutation(api.voice.finalize, { ...close, ended_at: '2026-01-01T11:00:00.000Z' })).toEqual({ digest: true });
    expect(await sessionRow(t, id)).toMatchObject({ ended_at: '2026-01-01T10:02:05.900Z', duration_seconds: 125 });
    expect(await daily()).toMatchObject([{ seconds: 125, sessions: 1 }]);
  });

  it('asks for no digest without conversation, for an exploration, or when one is running or done', async () => {
    const { t, owner } = await setup();
    const end = (session_id: string) => t.mutation(api.voice.finalize, { ...service, session_id, user_id: OWNER.id });
    const empty = await startSession(owner);
    expect(await end(empty)).toEqual({ digest: false });
    expect((await sessionRow(t, empty))?.digest_status).toBe('none');

    const exploration = await startSession(owner, { session_type: 'exploration', section_id: null, resource_id: null, user_resource_id: 'ur-owner' });
    await t.mutation(api.voice.appendTranscript, { ...service, session_id: exploration, user_id: OWNER.id, rows: [line(1)] });
    expect(await end(exploration)).toEqual({ digest: false });

    for (const status of ['running', 'done']) {
      const id = await startSession(owner);
      await t.mutation(api.voice.appendTranscript, { ...service, session_id: id, user_id: OWNER.id, rows: [line(1)] });
      await patchSession(t, id, { digest_status: status });
      expect(await end(id)).toEqual({ digest: false });
      expect(await sessionRow(t, id)).toMatchObject({ digest_status: status, turn_count: 1 });
    }
  });

  it('refuses a wrong key and a session of another user', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner);
    expect(await errorCode(t.mutation(api.voice.finalize, { ...wrongService, session_id: id, user_id: OWNER.id }))).toBe('forbidden');
    expect(await errorCode(t.mutation(api.voice.finalize, { ...service, session_id: id, user_id: GUEST.id }))).toBe('not_found');
    expect((await sessionRow(t, id))?.ended_at).toBeNull();
  });
});

describe('the digest of a session', () => {
  async function closed(h: Awaited<ReturnType<typeof setup>>) {
    const id = await startSession(h.owner);
    await h.t.mutation(api.voice.appendTranscript, { ...service, session_id: id, user_id: OWNER.id, rows: [line(1), line(2, 'model')] });
    await h.t.mutation(api.voice.finalize, { ...service, session_id: id, user_id: OWNER.id });
    return id;
  }
  const own = (id: string) => ({ ...service, session_id: id, user_id: OWNER.id });

  it('is claimed once, reads its input, stores the summary and ends done', async () => {
    const h = await setup();
    const id = await closed(h);
    expect(await h.t.mutation(api.voice.claimDigest, own(id))).toEqual({ attempts: 1 });
    expect(await h.t.mutation(api.voice.claimDigest, own(id))).toBeNull();
    expect(await sessionRow(h.t, id)).toMatchObject({ digest_status: 'running', digest_attempts: 1 });

    const input = await h.t.query(api.voice.digestInput, own(id));
    expect(input.session).toMatchObject({ section_id: 's-1', resource_id: LESSON, session_type: 'teaching' });
    expect(input.section).toEqual({ section_title: 'Section s-1', resource_id: LESSON });
    expect(input.lesson_sections.map((s) => s.id)).toEqual(['s-1', 's-2']);
    expect(input.transcripts.map((r) => [r.role, r.text, r.client_seq])).toEqual([['user', 'line 1', 1], ['model', 'line 2', 2]]);

    await h.t.mutation(api.voice.saveSummary, { ...own(id), summary: 'A made-up summary.' });
    await h.t.mutation(api.voice.settleDigest, { ...own(id), status: 'done' });
    expect(await sessionRow(h.t, id)).toMatchObject({ digest_status: 'done', cached_summary: 'A made-up summary.' });
  });

  it('a failed run goes back to pending with its attempt counted, and can end failed', async () => {
    const h = await setup();
    const id = await closed(h);
    await h.t.mutation(api.voice.claimDigest, own(id));
    await h.t.mutation(api.voice.settleDigest, { ...own(id), status: 'pending' });
    expect(await sessionRow(h.t, id)).toMatchObject({ digest_status: 'pending', digest_attempts: 1, cached_summary: null });
    expect(await h.t.mutation(api.voice.claimDigest, own(id))).toEqual({ attempts: 2 });
    await h.t.mutation(api.voice.settleDigest, { ...own(id), status: 'failed' });
    expect(await sessionRow(h.t, id)).toMatchObject({ digest_status: 'failed', digest_attempts: 2 });
    expect(await h.t.mutation(api.voice.claimDigest, own(id))).toBeNull();
  });

  it('every step refuses a wrong key and another user', async () => {
    const h = await setup();
    const id = await closed(h);
    const wrong = { ...wrongService, session_id: id, user_id: OWNER.id };
    const other = { ...service, session_id: id, user_id: GUEST.id };
    expect(await errorCode(h.t.mutation(api.voice.claimDigest, wrong))).toBe('forbidden');
    expect(await errorCode(h.t.mutation(api.voice.claimDigest, other))).toBe('not_found');
    expect(await errorCode(h.t.query(api.voice.digestInput, wrong))).toBe('forbidden');
    expect(await errorCode(h.t.query(api.voice.digestInput, other))).toBe('not_found');
    expect(await errorCode(h.t.mutation(api.voice.saveSummary, { ...wrong, summary: 'x' }))).toBe('forbidden');
    expect(await errorCode(h.t.mutation(api.voice.saveSummary, { ...other, summary: 'x' }))).toBe('not_found');
    expect(await errorCode(h.t.mutation(api.voice.settleDigest, { ...wrong, status: 'done' }))).toBe('forbidden');
    expect(await errorCode(h.t.mutation(api.voice.settleDigest, { ...other, status: 'done' }))).toBe('not_found');
    expect(await sessionRow(h.t, id)).toMatchObject({ digest_status: 'pending', cached_summary: null });
  });
});

describe('voice.recover', () => {
  it('closes a session that went quiet at its last activity and returns the digests to run', async () => {
    const { t, owner, guest } = await setup();
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    const at = (msAgo: number) => new Date(now - msAgo).toISOString();

    const stale = await startSession(owner);
    await patchSession(t, stale, { started_at: at(60 * 60_000) });
    await t.mutation(api.voice.appendTranscript, {
      ...service, session_id: stale, user_id: OWNER.id,
      rows: [{ ...line(1), timestamp: at(40 * 60_000) }],
    });
    await patchSession(t, stale, { last_activity_at: at(30 * 60_000) });

    const live = await startSession(owner);
    await patchSession(t, live, { started_at: at(STALE_SESSION_MS - 1000) });

    const justClosed = await startSession(owner);
    await patchSession(t, justClosed, { ended_at: at(5000), digest_status: 'pending', digest_updated_at: at(5000) });
    const waiting = await startSession(owner);
    await patchSession(t, waiting, { ended_at: at(90_000), digest_status: 'pending', digest_updated_at: at(90_000) });
    const dead = await startSession(owner);
    await patchSession(t, dead, { ended_at: at(600_000), digest_status: 'running', digest_updated_at: at(600_000) });
    const running = await startSession(owner);
    await patchSession(t, running, { ended_at: at(60_000), digest_status: 'running', digest_updated_at: at(60_000) });

    const theirs = await startSession(guest);
    await patchSession(t, theirs, { started_at: at(60 * 60_000) });

    const result = await t.mutation(api.voice.recover, { ...service, user_id: OWNER.id, now });
    expect(result.closed).toEqual([stale]);
    expect([...result.digest].sort()).toEqual([stale, waiting, dead].sort());

    expect(await sessionRow(t, stale)).toMatchObject({
      ended_at: at(30 * 60_000), duration_seconds: 30 * 60, turn_count: 1, digest_status: 'pending',
    });
    expect((await sessionRow(t, live))?.ended_at).toBeNull();
    expect((await sessionRow(t, dead))?.digest_status).toBe('pending');
    expect((await sessionRow(t, running))?.digest_status).toBe('running');
    expect((await sessionRow(t, theirs))?.ended_at).toBeNull();
    expect(await t.run(async (ctx) => ctx.db.query('voice_daily').collect())).toMatchObject([
      { user_id: OWNER.id, seconds: 30 * 60, sessions: 1 },
    ]);
  });

  it('refuses a wrong key', async () => {
    const { t } = await setup();
    expect(await errorCode(t.mutation(api.voice.recover, { ...wrongService, user_id: OWNER.id }))).toBe('forbidden');
  });
});

describe('what the tutor opens with', () => {
  async function withSummaries(h: Awaited<ReturnType<typeof setup>>) {
    const add = async (caller: Caller, section_id: string, resource_id: string, started_at: string, patch: Record<string, unknown>) => {
      const id = await startSession(caller, { section_id, resource_id });
      await patchSession(h.t, id, { started_at, ...patch });
    };
    await add(h.owner, 's-1', LESSON, '2026-01-01T10:00:00.000Z', { ended_at: 'x', cached_summary: 'old of s-1' });
    await add(h.owner, 's-2', LESSON, '2026-01-02T10:00:00.000Z', { ended_at: 'x', cached_summary: 'newest, of s-2' });
    await add(h.owner, 's-1', LESSON, '2026-01-03T10:00:00.000Z', { cached_summary: 'still open' });
    await add(h.owner, 's-1', LESSON, '2026-01-04T10:00:00.000Z', { ended_at: 'x' });
    await add(h.owner, 's-other', OTHER_LESSON, '2026-01-05T10:00:00.000Z', { ended_at: 'x', cached_summary: 'another lesson' });
    await add(h.guest, 's-1', LESSON, '2026-01-06T10:00:00.000Z', { ended_at: 'x', cached_summary: 'someone else' });
  }

  it('sectionContext: the last summary of the section, or of the lesson, with memory and drills', async () => {
    const h = await setup();
    await withSummaries(h);
    await h.owner.mutation(api.tutorMemory.merge, { entries: [{ concept_id: 'c-one', strengths: ['made-up strength'] }] });

    const section = await h.owner.query(api.voice.sectionContext, { section_id: 's-1', resource_id: null, concept_ids: ['c-one', 'c-two'] });
    expect(section).toMatchObject({ summary: 'old of s-1', practices_english: true, lesson_memory: null });
    expect(section.memory.map((m) => [m.concept_id, m.strengths])).toEqual([['c-one', ['made-up strength']]]);

    const lesson = await h.owner.query(api.voice.sectionContext, { section_id: 's-1', resource_id: LESSON, concept_ids: [] });
    expect(lesson).toMatchObject({ summary: 'newest, of s-2', memory: [], lesson_memory: { evidence: [], preferences: [] } });

    // A section of another lesson: the section alone, and no lesson memory.
    const mismatch = await h.owner.query(api.voice.sectionContext, { section_id: 's-other', resource_id: LESSON, concept_ids: [] });
    expect(mismatch).toMatchObject({ summary: 'another lesson', practices_english: false, lesson_memory: null });

    const nothing = await h.owner.query(api.voice.sectionContext, { section_id: '', resource_id: null, concept_ids: [] });
    expect(nothing).toEqual({ summary: null, memory: [], practices_english: false, lesson_memory: null });
  });

  it('explorationContext: the user\'s resource with its links, and nothing of someone else\'s', async () => {
    const { t, owner } = await setup();
    await t.run(async (ctx) => {
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-one', level: '2' });
    });
    const own = await owner.query(api.voice.explorationContext, { user_resource_id: 'ur-owner', concept_ids: [] });
    expect(own.resource).toEqual({ title: 'My article', type: 'article', summary: null, user_notes: null });
    expect(own.links).toEqual([
      { extracted_concept_name: 'one-ish', relationship: 'relates', relevance_score: 0.5, explanation: null, concept_id: 'c-one' },
    ]);
    expect(own.concepts).toEqual([{ id: 'c-one', name: 'One', definition: 'One defined.', level: '2' }]);

    const theirs = await owner.query(api.voice.explorationContext, { user_resource_id: 'ur-guest', concept_ids: [] });
    expect(theirs).toEqual({ resource: null, links: [], concepts: [], memory: [] });
  });

  it('freeformContext: the user\'s progress, activity and memory, with the names they mention', async () => {
    const { t, owner, guest } = await setup();
    await t.run(async (ctx) => {
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-one', level: '1' });
      await insertRow(ctx, 'concept_progress', { user_id: GUEST.id, concept_id: 'c-two', level: '3' });
      const log = (user_id: string, extra: Record<string, unknown>, created_at: string) =>
        insertRow(ctx, 'consumption_log', { user_id, event_type: 'read', created_at, ...extra });
      await log(OWNER.id, { resource_id: LESSON, concepts_touched: ['c-two'] }, '2026-01-01T00:00:00.000Z');
      await log(OWNER.id, { user_resource_id: 'ur-owner' }, '2026-01-02T00:00:00.000Z');
      await log(OWNER.id, { resource_id: 'guest-own' }, '2026-01-03T00:00:00.000Z');
      await log(GUEST.id, { resource_id: LESSON }, '2026-01-04T00:00:00.000Z');
    });
    await owner.mutation(api.tutorMemory.merge, { entries: [{ concept_id: 'c-one', open_questions: ['a made-up question'] }] });
    await guest.mutation(api.tutorMemory.merge, { entries: [{ concept_id: 'c-two', strengths: ['theirs'] }] });

    const context = await owner.query(api.voice.freeformContext, {});
    expect(context.progress).toEqual([{ concept_id: 'c-one', level: '1' }]);
    expect(context.activity.map((e) => e.created_at)).toEqual([
      '2026-01-03T00:00:00.000Z', '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z',
    ]);
    expect(context.memory.map((m) => m.concept_id)).toEqual(['c-one']);
    expect(context.concepts.map((c) => c.id).sort()).toEqual(['c-one', 'c-two']);
    // A resource another user created is not named.
    expect(context.resources).toEqual([{ id: LESSON, title: `Title of ${LESSON}` }]);
    expect(context.user_resources).toEqual([{ id: 'ur-owner', title: 'My article', type: 'article' }]);
  });

  it('refuse no session and an account off the list', async () => {
    const { anonymous, outsider } = await setup();
    const section = { section_id: 's-1', resource_id: null, concept_ids: [] };
    const exploration = { user_resource_id: 'ur-owner', concept_ids: [] };
    expect(await errorCode(anonymous.query(api.voice.sectionContext, section))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.voice.sectionContext, section))).toBe('forbidden');
    expect(await errorCode(anonymous.query(api.voice.explorationContext, exploration))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.voice.explorationContext, exploration))).toBe('forbidden');
    expect(await errorCode(anonymous.query(api.voice.freeformContext, {}))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.voice.freeformContext, {}))).toBe('forbidden');
  });
});

describe('practice results', () => {
  const practice = { session_type: 'practice' as const, section_id: null, resource_id: LESSON };

  it('the last practice with a result: an open session first, then the newest close', async () => {
    const { t, owner, guest } = await setup();
    expect(await owner.query(api.voice.practiceResult, { resource_id: LESSON })).toBeNull();

    const older = await startSession(owner, practice);
    await patchSession(t, older, { ended_at: '2026-01-01T10:00:00.000Z' });
    await owner.mutation(api.voice.setPracticeResult, { session_id: older, practice_result: { overallScore: 50 } });
    const newer = await startSession(owner, practice);
    await patchSession(t, newer, { ended_at: '2026-01-02T10:00:00.000Z' });
    await owner.mutation(api.voice.setPracticeResult, { session_id: newer, practice_result: { overallScore: 80 } });
    const without = await startSession(owner, practice);
    await patchSession(t, without, { ended_at: '2026-01-03T10:00:00.000Z' });

    expect(await owner.query(api.voice.practiceResult, { resource_id: LESSON })).toEqual({
      practice_result: { overallScore: 80 }, ended_at: '2026-01-02T10:00:00.000Z',
    });

    const open = await startSession(owner, practice);
    await owner.mutation(api.voice.setPracticeResult, { session_id: open, practice_result: { overallScore: 90 } });
    expect(await owner.query(api.voice.practiceResult, { resource_id: LESSON })).toEqual({
      practice_result: { overallScore: 90 }, ended_at: null,
    });
    expect(await guest.query(api.voice.practiceResult, { resource_id: LESSON })).toBeNull();
  });

  it('a result is stored only on the user\'s own session', async () => {
    const { t, owner, guest, anonymous, outsider } = await setup();
    const id = await startSession(owner, practice);
    const args = { session_id: id, practice_result: { overallScore: 1 } };
    expect(await errorCode(guest.mutation(api.voice.setPracticeResult, args))).toBe('not_found');
    expect(await errorCode(anonymous.mutation(api.voice.setPracticeResult, args))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.voice.setPracticeResult, args))).toBe('forbidden');
    expect((await sessionRow(t, id))?.practice_result).toBeNull();
    expect(await errorCode(anonymous.query(api.voice.practiceResult, { resource_id: LESSON }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.voice.practiceResult, { resource_id: LESSON }))).toBe('forbidden');
  });
});

describe('interview reports', () => {
  const report = (session_id: string) => ({
    session_id,
    resource_id: LESSON,
    style: 'real-call',
    persona_id: 'expert',
    depth: 1,
    prompt_version: 'interview-report-test',
    model: 'deepseek-chat',
    reading: { turns: [{ turn: 1, kind: 'small_talk' }], repairs: [] },
    report: { total: 0, max: 0 },
  });

  it('keeps a report with its reading, on the user\'s own session only', async () => {
    const { t, owner, guest, anonymous } = await setup();
    const id = await startSession(owner, { session_type: 'practice' as const, section_id: null, resource_id: LESSON });
    const { id: reportId } = await owner.mutation(api.voice.saveInterviewReport, report(id));
    const stored = await t.run((ctx) => ctx.db.query('interview_reports').withIndex('by_session', (q) => q.eq('session_id', id)).collect());
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id: reportId, user_id: OWNER.id, style: 'real-call', reading: { turns: [{ turn: 1, kind: 'small_talk' }], repairs: [] } });
    expect(typeof stored[0].created_at).toBe('string');
    expect(await errorCode(guest.mutation(api.voice.saveInterviewReport, report(id)))).toBe('not_found');
    expect(await errorCode(anonymous.mutation(api.voice.saveInterviewReport, report(id)))).toBe('unauthenticated');
  });

  it('sessionTrace: the session with what the client saw, its transcript in order and its reports, for the service only', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner, { session_type: 'practice' as const, section_id: null, resource_id: LESSON });
    await t.mutation(api.voice.appendTranscript, { ...service, session_id: id, user_id: OWNER.id, rows: [line(2, 'model'), line(1)] });
    await owner.mutation(api.voice.saveInterviewReport, report(id));
    const diag = { counters: { persona: 'expert', depth: 1 }, events: [{ k: 'end_refused', t: 1000, answers: 2, questions: 6 }], usage: {} };
    await t.mutation(api.voice.finalize, { ...service, session_id: id, user_id: OWNER.id, diag });

    const trace = await t.query(api.voice.sessionTrace, { ...service, session_id: id });
    expect(trace.session).toMatchObject({ id, user_id: OWNER.id, session_type: 'practice', resource_id: LESSON, turn_count: 2, client_diag: diag });
    expect(typeof trace.session.ended_at).toBe('string');
    expect(trace.transcripts.map((r) => r.text)).toEqual(['line 1', 'line 2']);
    expect(trace.reports).toHaveLength(1);
    expect(trace.reports[0]).toMatchObject({ style: 'real-call', persona_id: 'expert', depth: 1, report: { total: 0, max: 0 } });

    expect(await errorCode(t.query(api.voice.sessionTrace, { ...service, session_id: 'nope' }))).toBe('not_found');
    expect(await errorCode(t.query(api.voice.sessionTrace, { service_key: 'wrong', session_id: id }))).toBe('forbidden');
  });
});

describe('session trace text', () => {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 9, 19, 22, n)).toISOString();

  it('saveTrace: one row per session, filled and appended call after call, read back by sessionTrace', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner, { session_type: 'practice' as const, section_id: null, resource_id: LESSON });
    const base = { ...service, session_id: id, user_id: OWNER.id };
    expect(await t.mutation(api.voice.saveTrace, { ...base, setup: { persona: 'expert', depth: 3 }, instruction: 'You play the expert.', instruction_hash: '0123456789abcdef' })).toEqual({ notes: 0, dropped: 0 });
    expect(await t.mutation(api.voice.saveTrace, { ...base, notes: [{ at: at(5), kind: 'agenda', text: 'FOLLOW UP' }] })).toEqual({ notes: 1, dropped: 0 });
    expect(await t.mutation(api.voice.saveTrace, { ...base, notes: [{ at: at(40), kind: 'end_refused', text: 'Not over.' }] })).toEqual({ notes: 2, dropped: 0 });

    const rows = await t.run((ctx) => ctx.db.query('voice_session_traces').withIndex('by_session', (q) => q.eq('session_id', id)).collect());
    expect(rows).toHaveLength(1);
    const { trace } = await t.query(api.voice.sessionTrace, { ...service, session_id: id });
    expect(trace).toEqual({
      setup: { persona: 'expert', depth: 3 },
      instruction: 'You play the expert.',
      instruction_hash: '0123456789abcdef',
      notes: [
        { at: at(5), kind: 'agenda', text: 'FOLLOW UP' },
        { at: at(40), kind: 'end_refused', text: 'Not over.' },
      ],
      notes_dropped: 0,
    });
  });

  it('saveTrace: a note that does not fit is counted, a long one is cut, and only the session of that user is written', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner, { session_type: 'practice' as const, section_id: null, resource_id: LESSON });
    const base = { ...service, session_id: id, user_id: OWNER.id };
    const big = 'x'.repeat(TRACE_NOTE_MAX + 10);
    const many = Math.floor(TRACE_NOTES_TOTAL_MAX / TRACE_NOTE_MAX);
    let last = { notes: 0, dropped: 0 };
    for (let i = 0; i < many + 2; i += 10) {
      const notes = Array.from({ length: Math.min(10, many + 2 - i) }, (_, k) => ({ at: at(i + k), kind: 'editor', text: big }));
      last = await t.mutation(api.voice.saveTrace, { ...base, notes });
    }
    expect(last).toEqual({ notes: many, dropped: 2 });
    const { trace } = await t.query(api.voice.sessionTrace, { ...service, session_id: id });
    expect(trace?.notes[0].text).toHaveLength(TRACE_NOTE_MAX);
    expect(trace?.notes_dropped).toBe(2);

    expect(await errorCode(t.mutation(api.voice.saveTrace, { ...service, session_id: id, user_id: GUEST.id, instruction: 'x' }))).toBe('not_found');
    expect(await errorCode(t.mutation(api.voice.saveTrace, { ...base, instruction: 'x'.repeat(TRACE_INSTRUCTION_MAX + 1) }))).toBe('invalid');
    expect(await errorCode(t.mutation(api.voice.saveTrace, { ...base, service_key: 'wrong', instruction: 'x' }))).toBe('forbidden');
  });

  it('sessionTrace: a session with no trace row reads null', async () => {
    const { t, owner } = await setup();
    const id = await startSession(owner);
    expect((await t.query(api.voice.sessionTrace, { ...service, session_id: id })).trace).toBeNull();
  });
});

describe('scoring a session', () => {
  it('scoringInput: the session, its turns and the concepts its resource teaches', async () => {
    const { t, owner, anonymous, outsider } = await setup();
    const id = await startSession(owner, { session_type: 'evaluation', section_id: null });
    await t.mutation(api.voice.appendTranscript, { ...service, session_id: id, user_id: OWNER.id, rows: [line(1), line(2, 'model')] });
    const input = await owner.query(api.voice.scoringInput, { session_id: id });
    expect(input.session).toEqual({ id, resource_id: LESSON, session_type: 'evaluation', duration_seconds: null });
    expect(input.concepts).toEqual([
      { id: 'c-one', name: 'One', definition: 'One defined.' },
      { id: 'c-two', name: 'Two', definition: 'Two defined.' },
    ]);
    expect(input.transcripts).toEqual([
      { role: 'user', text: 'line 1', timestamp: line(1).timestamp },
      { role: 'model', text: 'line 2', timestamp: line(2).timestamp },
    ]);

    const teach = await owner.query(api.voice.scoringInput, { session_id: id, concept_id: 'c-one' });
    expect(teach).toMatchObject({ concepts: [], concept: { id: 'c-one', name: 'One' }, level: '0' });
    expect((await owner.query(api.voice.scoringInput, { session_id: id, concept_id: 'nope' })).concept).toBeNull();

    expect(await errorCode(anonymous.query(api.voice.scoringInput, { session_id: id }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.voice.scoringInput, { session_id: id }))).toBe('forbidden');
  });

  /** A session of the caller with three turns of the learner: enough to be scored. */
  async function taughtSession(t: TestConvex, caller: Caller, user_id: string) {
    const id = await startSession(caller);
    await t.mutation(api.voice.appendTranscript, { ...service, session_id: id, user_id, rows: [line(1), line(2), line(3)] });
    return id;
  }

  it('saveTeachResult: the advance, its history and XP, the memory and the session XP', async () => {
    const { t, owner } = await setup();
    const id = await taughtSession(t, owner, OWNER.id);
    await t.run(async (ctx) => {
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-one', level: '3' });
    });
    const result = await owner.mutation(api.voice.saveTeachResult, {
      session_id: id, concept_id: 'c-one', advance_to: '4',
      memory: { misconceptions: ['a made-up misconception'], strengths: [] },
    });
    expect(result.advanced).toBe(true);
    const stored = await t.run(async (ctx) => ({
      progress: await ctx.db.query('concept_progress').collect(),
      history: await ctx.db.query('mastery_history').collect(),
      xp: await ctx.db.query('xp_events').collect(),
      memory: await ctx.db.query('learner_concept_memory').collect(),
    }));
    expect(stored.progress).toMatchObject([{ concept_id: 'c-one', level: '4', last_evaluated_at: expect.any(String) }]);
    expect(stored.history).toMatchObject([
      { concept_id: 'c-one', old_level: '3', new_level: '4', trigger_type: 'teach_session', trigger_id: id },
    ]);
    expect(stored.xp.map((e) => [e.source, e.source_id])).toEqual(
      expect.arrayContaining([['mastery_advance', 'c-one'], ['teach_session_complete', id]]),
    );
    expect(result.xp?.totalXp).toBe(stored.xp.reduce((sum, e) => sum + e.xp_amount, 0));
    expect(stored.memory).toMatchObject([
      { user_id: OWNER.id, concept_id: 'c-one', misconceptions: ['a made-up misconception'], escalation_level: 'teach' },
    ]);

    // Scored again: the level is already there, and the session has already paid.
    const total = result.xp?.totalXp;
    const again = await owner.mutation(api.voice.saveTeachResult, { session_id: id, concept_id: 'c-one', advance_to: '4', memory: null });
    expect(again).toEqual({ advanced: false, xp: null });
    expect(await t.run(async (ctx) => (await ctx.db.query('mastery_history').collect()).length)).toBe(1);
    expect((await owner.query(api.account.profile, {})).total_xp).toBe(total);
  });

  it('saveTeachResult: the server decides the step, not the caller', async () => {
    const { t, owner } = await setup();
    const id = await taughtSession(t, owner, OWNER.id);
    // Any target but 4 is refused, whatever the stored level.
    for (const advance_to of ['1', '2', '3'] as const) {
      expect(await errorCode(owner.mutation(api.voice.saveTeachResult, { session_id: id, concept_id: 'c-one', advance_to, memory: null }))).toBe('invalid');
    }
    // 4 from a level other than 3 does not move it.
    const fromZero = await owner.mutation(api.voice.saveTeachResult, { session_id: id, concept_id: 'c-one', advance_to: '4', memory: null });
    expect(fromZero.advanced).toBe(false);
    expect(await t.run((ctx) => ctx.db.query('concept_progress').collect())).toEqual([]);
    // A session without three turns of the learner is not scored.
    const short = await startSession(owner);
    await t.mutation(api.voice.appendTranscript, { ...service, session_id: short, user_id: OWNER.id, rows: [line(1), line(2, 'model'), line(3, 'model')] });
    expect(await errorCode(owner.mutation(api.voice.saveTeachResult, { session_id: short, concept_id: 'c-one', advance_to: null, memory: null }))).toBe('invalid');
    const sources = (await t.run((ctx) => ctx.db.query('xp_events').collect())).map((e) => [e.source, e.source_id]);
    expect(sources).toEqual([['teach_session_complete', id]]);
  });

  it('saveTeachResult writes nothing for someone else\'s session, an unknown concept, or no session', async () => {
    const { t, owner, guest, anonymous, outsider } = await setup();
    const id = await taughtSession(t, owner, OWNER.id);
    const args = { session_id: id, concept_id: 'c-one', advance_to: '4' as const, memory: { misconceptions: ['x'], strengths: [] } };
    expect(await errorCode(guest.mutation(api.voice.saveTeachResult, args))).toBe('not_found');
    expect(await errorCode(owner.mutation(api.voice.saveTeachResult, { ...args, concept_id: 'nope' }))).toBe('not_found');
    expect(await errorCode(anonymous.mutation(api.voice.saveTeachResult, args))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.voice.saveTeachResult, args))).toBe('forbidden');
    const stored = await t.run(async (ctx) => ({
      progress: await ctx.db.query('concept_progress').collect(),
      xp: await ctx.db.query('xp_events').collect(),
      memory: await ctx.db.query('learner_concept_memory').collect(),
    }));
    expect(stored).toEqual({ progress: [], xp: [], memory: [] });
  });
});

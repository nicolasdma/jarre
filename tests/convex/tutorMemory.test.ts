/**
 * convex/tutorMemory.ts on convex-test (plan 6.1): the happy path, no session,
 * an account off the list, someone else's rows and a wrong service key, for
 * every function; and the adapters of both of front E's domains against the
 * real functions.
 *
 * Every text here is made up: the repository is public.
 */

import { describe, expect, it, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import { insertRow } from '../../convex/lib/rows';
import { dataForService, dataForUser, isDataError } from '../../src/data';
import type { Transport } from '../../src/data/convex/client';
import { runSessionDigest, registerDigestStep } from '../../src/lib/voice/session-digest';
import { generateConversationSummary } from '../../src/lib/voice/memory';
import { errorCode, GUEST, harness, OWNER, service, SERVICE_KEY, wrongService, type TestConvex } from './harness';

// The digest's summary is a model call: never made here.
vi.mock('../../src/lib/voice/memory', () => ({ generateConversationSummary: vi.fn(async () => 'A made-up summary.') }));

const LESSON = 'lesson-a';

async function setup() {
  const h = await harness();
  await h.t.run(async (ctx) => {
    await insertRow(ctx, 'resources', { id: LESSON, title: 'Lesson A', type: 'book', phase: '1' });
    for (const id of ['c-one', 'c-two']) {
      await insertRow(ctx, 'concepts', { id, name: id, slug: id, canonical_definition: `${id}.`, phase: '1' });
    }
    await insertRow(ctx, 'resource_sections', {
      id: 's-1', resource_id: LESSON, concept_id: 'c-one', sort_order: 1, section_title: 'Section one', content_markdown: 'Text.',
    });
  });
  const open = async (caller: typeof h.owner) =>
    (await caller.mutation(api.voice.start, {
      session_type: 'teaching', section_id: 's-1', resource_id: LESSON, user_resource_id: null,
    })).id;
  return { ...h, sessions: { owner: await open(h.owner), owner2: await open(h.owner), guest: await open(h.guest) } };
}

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

function evidence(overrides: Record<string, unknown> = {}) {
  return {
    resource_id: LESSON,
    section_id: 's-1',
    concept_id: 'c-one' as string | null,
    transcript_seq: 1,
    source: 'voice' as const,
    kind: 'explained' as const,
    verdict: 'correct' as const,
    resolved: null,
    statement: 'a made-up statement',
    quote: null,
    at: minutesAgo(10),
    digest_version: 1,
    ...overrides,
  } as never;
}

const allEvidence = (t: TestConvex) => t.run(async (ctx) => ctx.db.query('learner_evidence').collect());
const allMemory = (t: TestConvex) => t.run(async (ctx) => ctx.db.query('learner_concept_memory').collect());

describe('tutorMemory.merge and get', () => {
  it('accumulates without duplicates and keeps the escalation level unless given', async () => {
    const { owner } = await setup();
    await owner.mutation(api.tutorMemory.merge, {
      entries: [
        { concept_id: 'c-one', misconceptions: ['First thing'], strengths: ['Strong'], escalation_level: 'teach' },
        { concept_id: 'c-two', open_questions: ['Why?'] },
      ],
    });
    await owner.mutation(api.tutorMemory.merge, {
      entries: [{ concept_id: 'c-one', misconceptions: ['  first THING ', 'Second thing'], analogies: ['Like a made-up thing'] }],
    });
    const rows = await owner.query(api.tutorMemory.get, { concept_ids: ['c-one', 'c-two', 'c-none', 'c-one'] });
    expect(rows.map((r) => r.concept_id)).toEqual(['c-one', 'c-two']);
    expect(rows[0]).toMatchObject({
      user_id: OWNER.id,
      misconceptions: ['First thing', 'Second thing'],
      strengths: ['Strong'],
      analogies: ['Like a made-up thing'],
      escalation_level: 'teach',
    });
    expect(rows[1]).toMatchObject({ open_questions: ['Why?'], escalation_level: 'pump', misconceptions: [] });
  });

  it('each user reads and writes only their own memory', async () => {
    const { t, owner, guest } = await setup();
    await owner.mutation(api.tutorMemory.merge, { entries: [{ concept_id: 'c-one', strengths: ['mine'] }] });
    await guest.mutation(api.tutorMemory.merge, { entries: [{ concept_id: 'c-one', strengths: ['theirs'] }] });
    expect((await guest.query(api.tutorMemory.get, { concept_ids: ['c-one'] })).map((r) => r.strengths)).toEqual([['theirs']]);
    expect((await owner.query(api.tutorMemory.get, { concept_ids: ['c-one'] })).map((r) => r.strengths)).toEqual([['mine']]);
    expect((await allMemory(t)).length).toBe(2);
  });

  it('refuse no session and an account off the list', async () => {
    const { t, anonymous, outsider } = await setup();
    const entries = [{ concept_id: 'c-one', strengths: ['x'] }];
    expect(await errorCode(anonymous.mutation(api.tutorMemory.merge, { entries }))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.tutorMemory.merge, { entries }))).toBe('forbidden');
    expect(await errorCode(anonymous.query(api.tutorMemory.get, { concept_ids: ['c-one'] }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.tutorMemory.get, { concept_ids: ['c-one'] }))).toBe('forbidden');
    expect(await allMemory(t)).toEqual([]);
  });
});

describe('tutorMemory.replaceSessionEvidence', () => {
  it('stores the rows of a session with numbered ids and recomputes the concept state', async () => {
    const { t, sessions } = await setup();
    const result = await t.mutation(api.tutorMemory.replaceSessionEvidence, {
      ...service, user_id: OWNER.id, session_id: sessions.owner,
      rows: [
        evidence({ at: minutesAgo(30) }),
        evidence({ kind: 'tutor_question', verdict: null, statement: 'a made-up question', at: minutesAgo(20) }),
        evidence({ kind: 'preference', verdict: null, concept_id: null, section_id: null, statement: 'step by step', at: minutesAgo(5) }),
      ],
    });
    expect(result).toEqual({ stored: 3, concepts: ['c-one'] });
    const rows = await allEvidence(t);
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(rows[0]).toMatchObject({ user_id: OWNER.id, session_id: sessions.owner, source: 'voice', digest_version: 1 });
    expect(await allMemory(t)).toMatchObject([
      {
        user_id: OWNER.id, concept_id: 'c-one', mastery: 2, asked_questions: ['a made-up question'],
        last_seen_at: rows[1].at, misconceptions: [], escalation_level: 'pump',
      },
    ]);
  });

  it('a re-run replaces the rows of that session only, and keeps what a scoring stored', async () => {
    const { t, owner, sessions } = await setup();
    await owner.mutation(api.tutorMemory.merge, { entries: [{ concept_id: 'c-one', strengths: ['kept'] }] });
    const store = (session_id: string, rows: never[]) =>
      t.mutation(api.tutorMemory.replaceSessionEvidence, { ...service, user_id: OWNER.id, session_id, rows });
    await store(sessions.owner, [evidence({ at: minutesAgo(60) })]);
    await store(sessions.owner2, [evidence({ at: minutesAgo(30) })]);
    await store(sessions.owner, [evidence({ at: minutesAgo(60) }), evidence({ kind: 'gap', verdict: null, at: minutesAgo(59) })]);

    const rows = await allEvidence(t);
    expect(rows.map((r) => [r.id, r.session_id, r.kind]).sort()).toEqual([
      [2, sessions.owner2, 'explained'], [3, sessions.owner, 'explained'], [4, sessions.owner, 'gap'],
    ]);
    // Right in two sessions, but a gap after the first: weak, by the rules of mastery.ts.
    expect(await allMemory(t)).toMatchObject([{ concept_id: 'c-one', mastery: 1, strengths: ['kept'] }]);

    await store(sessions.owner, [evidence({ at: minutesAgo(60) })]);
    expect((await allMemory(t))[0].mastery).toBe(3);
  });

  it('refuses a wrong key, a session of another user, and texts over the limits, storing nothing', async () => {
    const { t, sessions } = await setup();
    const args = { user_id: OWNER.id, session_id: sessions.owner, rows: [evidence()] };
    expect(await errorCode(t.mutation(api.tutorMemory.replaceSessionEvidence, { ...wrongService, ...args }))).toBe('forbidden');
    expect(await errorCode(t.mutation(api.tutorMemory.replaceSessionEvidence, { ...service, ...args, session_id: sessions.guest }))).toBe('not_found');
    expect(await errorCode(t.mutation(api.tutorMemory.replaceSessionEvidence, { ...service, ...args, session_id: 'nope' }))).toBe('not_found');
    expect(
      await errorCode(t.mutation(api.tutorMemory.replaceSessionEvidence, { ...service, ...args, rows: [evidence(), evidence({ statement: 'x'.repeat(301) })] })),
    ).toBe('invalid');
    expect(
      await errorCode(t.mutation(api.tutorMemory.replaceSessionEvidence, { ...service, ...args, rows: [evidence({ quote: 'x'.repeat(201) })] })),
    ).toBe('invalid');
    expect(await allEvidence(t)).toEqual([]);
    expect(await allMemory(t)).toEqual([]);
  });
});

describe('tutorMemory.lessonEvidence and deleteEvidence', () => {
  async function seeded() {
    const h = await setup();
    await h.t.mutation(api.tutorMemory.replaceSessionEvidence, {
      ...service, user_id: OWNER.id, session_id: h.sessions.owner,
      rows: [
        evidence({ at: minutesAgo(30), statement: 'older' }),
        evidence({ at: minutesAgo(10), statement: 'newer' }),
        evidence({ kind: 'preference', verdict: null, concept_id: null, at: minutesAgo(20), statement: 'a preference' }),
      ],
    });
    await h.t.mutation(api.tutorMemory.replaceSessionEvidence, {
      ...service, user_id: GUEST.id, session_id: h.sessions.guest, rows: [evidence({ statement: 'theirs' })],
    });
    return h;
  }

  it('the user reads own evidence for the lesson, newest first, and own preferences', async () => {
    const { owner, guest } = await seeded();
    const mine = await owner.query(api.tutorMemory.lessonEvidence, { resource_id: LESSON });
    expect(mine.evidence.map((e) => e.statement)).toEqual(['newer', 'a preference', 'older']);
    expect(mine.preferences.map((e) => e.statement)).toEqual(['a preference']);
    expect(Object.keys(mine.evidence[0]).sort()).toEqual(
      ['at', 'concept_id', 'id', 'kind', 'quote', 'resolved', 'section_id', 'session_id', 'statement', 'verdict'],
    );
    const theirs = await guest.query(api.tutorMemory.lessonEvidence, { resource_id: LESSON });
    expect(theirs.evidence.map((e) => e.statement)).toEqual(['theirs']);
    expect(theirs.preferences).toEqual([]);
    expect((await owner.query(api.tutorMemory.lessonEvidence, { resource_id: 'nope' })).evidence).toEqual([]);
  });

  it('the user erases own evidence, never someone else\'s', async () => {
    const { t, owner, guest, anonymous, outsider } = await seeded();
    const mine = (await owner.query(api.tutorMemory.lessonEvidence, { resource_id: LESSON })).evidence[0];
    expect(await errorCode(guest.mutation(api.tutorMemory.deleteEvidence, { id: mine.id }))).toBe('not_found');
    expect(await errorCode(anonymous.mutation(api.tutorMemory.deleteEvidence, { id: mine.id }))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.tutorMemory.deleteEvidence, { id: mine.id }))).toBe('forbidden');
    expect(await errorCode(owner.mutation(api.tutorMemory.deleteEvidence, { id: 999 }))).toBe('not_found');
    expect((await allEvidence(t)).length).toBe(4);
    await owner.mutation(api.tutorMemory.deleteEvidence, { id: mine.id });
    expect((await allEvidence(t)).map((r) => r.id)).not.toContain(mine.id);
  });

  it('refuse no session and an account off the list', async () => {
    const { anonymous, outsider } = await seeded();
    expect(await errorCode(anonymous.query(api.tutorMemory.lessonEvidence, { resource_id: LESSON }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.tutorMemory.lessonEvidence, { resource_id: LESSON }))).toBe('forbidden');
  });
});

describe('data.voice and data.tutorMemory on Convex', () => {
  async function adapters() {
    const h = await setup();
    process.env.JARRE_SERVICE_KEY = SERVICE_KEY;
    const callers = { owner: h.owner, guest: h.guest, outsider: h.outsider } as const;
    const as = (token: string | null) => (token ? callers[token as keyof typeof callers] : h.anonymous);
    const transport: Transport = {
      query: (ref, args, token) => as(token).query(ref, args as never),
      mutation: (ref, args, token) => as(token).mutation(ref, args as never),
      action: (ref, args, token) => as(token).action(ref, args as never),
    };
    return { h, user: dataForUser('owner', transport), guest: dataForUser('guest', transport), server: dataForService(transport), transport };
  }

  it('a session from start to a digest that failed and one that ended', async () => {
    const { h, user, guest, server } = await adapters();
    const { id } = await user.voice.start({ session_type: 'teaching', section_id: 's-1', resource_id: LESSON, user_resource_id: null });
    const rows = [1, 2].map((n) => ({
      role: n % 2 ? ('user' as const) : ('model' as const), text: `line ${n}`,
      timestamp: minutesAgo(10 - n), client_turn_id: `${id}-${n}`, client_seq: n,
    }));
    expect(await server.voice.appendTranscript(id, OWNER.id, rows)).toEqual({ stored: 2 });
    expect(await server.voice.appendTranscript(id, OWNER.id, rows)).toEqual({ stored: 0 });
    expect((await user.voice.transcript(id)).rows.map((r) => r.text)).toEqual(['line 1', 'line 2']);
    expect(isDataError(await guest.voice.transcript(id).catch((e) => e), 'not_found')).toBe(true);
    expect(await guest.voice.session(id)).toBeNull();

    const ended_at = new Date(Date.now() + 90_000).toISOString();
    expect(await server.voice.end({ session_id: id, user_id: OWNER.id, ended_at, diag: null })).toEqual({ digest: true });
    expect(isDataError(await server.voice.end({ session_id: id, user_id: GUEST.id }).catch((e) => e), 'not_found')).toBe(true);

    // The step registered here stands for a run that fails after the claim.
    let fail = true;
    registerDigestStep(async () => {
      if (fail) throw new Error('made-up failure');
    });
    const summary = vi.mocked(generateConversationSummary);

    expect(await runSessionDigest(server, id, OWNER.id)).toBe('retry');
    expect(await user.voice.session(id)).toMatchObject({ digest_status: 'pending', digest_attempts: 1 });
    fail = false;
    expect(await runSessionDigest(server, id, OWNER.id)).toBe('done');
    expect(await user.voice.session(id)).toMatchObject({
      digest_status: 'done', digest_attempts: 2, cached_summary: 'A made-up summary.', turn_count: 2,
    });
    expect(await runSessionDigest(server, id, OWNER.id)).toBe('skipped');
    expect(summary).toHaveBeenCalledTimes(2);

    expect((await user.voice.sectionContext({ section_id: 's-1', resource_id: LESSON, concept_ids: [] })).summary).toBe('A made-up summary.');
    expect(await server.voice.recover(OWNER.id)).toEqual({ closed: [], digest: [] });
    expect(await h.t.run(async (ctx) => ctx.db.query('voice_daily').collect())).toMatchObject([{ user_id: OWNER.id, sessions: 1 }]);
  });

  it('memory and evidence through the port', async () => {
    const { h, user, guest, server } = await adapters();
    await user.tutorMemory.merge([{ concept_id: 'c-one', strengths: ['made-up'] }]);
    expect((await user.tutorMemory.get(['c-one']))[0].strengths).toEqual(['made-up']);
    expect(await guest.tutorMemory.get(['c-one'])).toEqual([]);

    const stored = await server.tutorMemory.replaceSessionEvidence({
      user_id: OWNER.id, session_id: h.sessions.owner, rows: [evidence()],
    });
    expect(stored).toEqual({ stored: 1, concepts: ['c-one'] });
    const { evidence: rows } = await user.tutorMemory.lessonEvidence(LESSON);
    expect(rows.length).toBe(1);
    expect(isDataError(await guest.tutorMemory.deleteEvidence(rows[0].id).catch((e) => e), 'not_found')).toBe(true);
    await user.tutorMemory.deleteEvidence(rows[0].id);
    expect((await user.tutorMemory.lessonEvidence(LESSON)).evidence).toEqual([]);
  });
});

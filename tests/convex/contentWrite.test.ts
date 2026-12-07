/**
 * The "contentWrite" domain end to end: scripts/seed-lesson.ts, as the owner
 * runs it, on the real functions (convex/contentWrite.ts, convex/files.ts)
 * through the adapters (src/data/convex). No backend, no network: the
 * transport hands each call to convex-test and `fetch` answers the audio
 * upload URL as Convex does.
 *
 * Lessons: tests/fixtures/lessons/mockjob-threadmoss-ai.json (a real lesson of
 * the repo, content/mock-jobs) and scripts/fixtures/sample-lesson.json (the
 * format's sample: one quiz, one open question, one card, one drill).
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import { patchRow } from '../../convex/lib/rows';
import { dataForService, type DataAccess } from '../../src/data';
import type { Transport } from '../../src/data/convex/client';
import { BATCH_ROWS, batches } from '../../src/data/convex/contentWrite';
import { seedLesson, type SeedArgs } from '../../scripts/seed-lesson';
import { LessonSchema } from '../../src/lib/lessons/lesson-format';
import { errorCode, GUEST, harness, OWNER, service, SERVICE_KEY, wrongService } from './harness';

type H = Awaited<ReturnType<typeof harness>>;

const REAL = join(__dirname, '..', 'fixtures', 'lessons', 'mockjob-threadmoss-ai.json');
const SAMPLE = join(__dirname, '..', '..', 'scripts', 'fixtures', 'sample-lesson.json');

let h: H;
let data: DataAccess;
let posted: string[];
let dir: string;
let logs: string[];

beforeEach(async () => {
  h = await harness();
  process.env.JARRE_SERVICE_KEY = SERVICE_KEY;
  const transport: Transport = {
    query: (ref, args) => h.anonymous.query(ref, args as never),
    mutation: (ref, args) => h.anonymous.mutation(ref, args as never),
    action: (ref, args) => h.anonymous.action(ref, args as never),
  };
  data = dataForService(transport);
  posted = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    posted.push(String(url));
    const body = new Uint8Array(init.body as Uint8Array);
    const storageId = await h.t.run((ctx) => ctx.storage.store(new Blob([body])));
    return new Response(JSON.stringify({ storageId }), { status: 200 });
  });
  dir = mkdtempSync(join(tmpdir(), 'seed-lesson-test-'));
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((...line: unknown[]) => {
    logs.push(line.join(' '));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

/** The sample lesson in its own folder, with a recorded drill, edited by `edit`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the lesson JSON as the owner edits it
function sampleLesson(edit: (lesson: Record<string, any>) => void = () => {}): string {
  const lesson = JSON.parse(readFileSync(SAMPLE, 'utf8'));
  edit(lesson);
  const file = join(dir, 'sample.json');
  writeFileSync(file, JSON.stringify(lesson));
  mkdirSync(join(dir, 'audios'), { recursive: true });
  if (!readFileSafe(join(dir, 'audios', '01-sample.m4a'))) writeFileSync(join(dir, 'audios', '01-sample.m4a'), 'first take');
  return file;
}

function readFileSafe(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

const seed = (file: string, extra: Partial<SeedArgs> = {}) =>
  seedLesson({ file, tts: false, dryRun: false, ...extra }, () => data);

/** Every row of a table, for the assertions (any table: the names come from the test). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows of any table, read by name
const table = (name: string) => h.t.run((ctx) => ctx.db.query(name as 'resources').collect()) as Promise<any[]>;

describe('contentWrite: only the service writes (content tables, family C)', () => {
  it('a user, the wrong key and no key are refused', async () => {
    const resource = { id: 'x', title: 'X', type: 'article' as const, phase: '1' as const, track: 'ai', description: null, language: 'es', estimated_hours: 1, sort_order: 10 };
    const args = { resource, activate_data: null, concept_ids: [] };
    expect(await errorCode(h.owner.mutation(api.contentWrite.writeResource, { ...args, ...wrongService }))).toBe('forbidden');
    expect(await errorCode(h.guest.mutation(api.contentWrite.writeResource, args as never))).toMatch(/^threw: /);
    expect(await errorCode(h.anonymous.query(api.contentWrite.lesson, { resource_id: 'x', ...wrongService }))).toBe('forbidden');
    expect(await errorCode(h.outsider.query(api.contentWrite.ownerCandidates, { limit: 5, ...wrongService }))).toBe('forbidden');
    const enroll = { user_id: OWNER.id, resource_id: 'x', concept_ids: [], card_ids: [] };
    expect(await errorCode(h.owner.mutation(api.contentWrite.enrollOwner, { ...enroll, ...wrongService }))).toBe('forbidden');
    await h.t.mutation(api.contentWrite.writeResource, { ...args, ...service });
    expect((await h.t.query(api.contentWrite.lesson, { resource_id: 'x', ...service }))?.resource.title).toBe('X');
  });

  it('a batch over the limit is refused', async () => {
    const ids = Array.from({ length: 201 }, (_, i) => `c${i}`);
    expect(await errorCode(h.t.query(api.contentWrite.existingConcepts, { ids, ...service }))).toBe('invalid');
  });
});

describe('scripts/seed-lesson.ts on Convex', () => {
  it('a real lesson: stored as the file says, and seeding again leaves the same rows', async () => {
    await seed(REAL);
    const lesson = JSON.parse(readFileSync(REAL, 'utf8'));
    const stored = await data.contentWrite.lesson(lesson.id);
    expect(stored?.resource).toMatchObject({
      id: lesson.id, title: lesson.title, type: 'article', track: 'entrevistas', phase: '5',
      curriculum_source: 'core', is_archived: false, created_by: null, sort_order: 10, estimated_hours: 0.5,
    });
    // The interview as the format reads it (its defaults filled), as the Supabase seed stored it.
    expect(stored?.resource.interview).toEqual(LessonSchema.parse(lesson).interview);
    expect(stored?.sections.map((s) => s.concept_id)).toEqual(lesson.concepts.map((c: { id: string }) => c.id));
    expect(stored?.sections[0].manually_reviewed).toBe(true);

    const counts = async () => Object.fromEntries(
      await Promise.all(['concepts', 'resources', 'resource_bodies', 'resource_concepts', 'resource_sections', 'inline_quizzes', 'concept_cards', 'lesson_drills', 'review_schedule', 'concept_progress']
        .map(async (name) => [name, (await table(name)).length])),
    );
    const first = await counts();
    await seed(REAL);
    expect(await counts()).toEqual(first);
    // enroll_cards: false in the file: the owner is untouched.
    expect(first.review_schedule).toBe(0);
    expect(first.concept_progress).toBe(0);
    expect(logs.at(-1)).toContain('review enrollment off');
  });

  it('a new lesson goes first in its phase; a re-seeded one keeps its place', async () => {
    await seed(REAL);
    const other = JSON.parse(readFileSync(REAL, 'utf8'));
    other.id = 'mockjob-second';
    other.concepts = other.concepts.map((c: { id: string }) => ({ ...c, id: `${c.id}-second` }));
    const file = join(dir, 'second.json');
    writeFileSync(file, JSON.stringify(other));
    await seed(file);
    const order = async () => (await table('resources')).map((r) => [r.id, r.sort_order]).sort();
    expect(await order()).toEqual([['mockjob-second', 0], ['mockjob-threadmoss-ai', 10]]);
    await seed(REAL);
    expect(await order()).toEqual([['mockjob-second', 0], ['mockjob-threadmoss-ai', 10]]);
  });

  it('enrolls the owner: level 1 with its history, the card in review; a re-seed keeps the review progress', async () => {
    const file = sampleLesson();
    await seed(file, { userId: OWNER.id });
    const [progress] = await table('concept_progress');
    expect(progress).toMatchObject({ user_id: OWNER.id, concept_id: 'interview-sample-rls', level: '1' });
    expect((await table('mastery_history')).map((m) => [m.new_level, m.trigger_type, m.trigger_id])).toEqual([['1', 'manual', 'interview-sample-lesson']]);
    const [schedule] = await table('review_schedule');
    expect(schedule.user_id).toBe(OWNER.id);

    await h.t.run(async (ctx) => {
      const doc = (await ctx.db.query('review_schedule').first())!;
      await patchRow(ctx, 'review_schedule', doc, { repetition_count: 4, correct_count: 3 });
    });
    await seed(file, { userId: OWNER.id });
    const after = await table('review_schedule');
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: schedule.id, repetition_count: 4, correct_count: 3 });
    expect(await table('mastery_history')).toHaveLength(1);
    expect(logs.at(-1)).toContain('owner progress raised to 1 on 0 concepts; 0 cards enrolled in review; 0 skipped');
  });

  it('a card with the content of one already in the deck is not enrolled twice', async () => {
    await seed(sampleLesson(), { userId: OWNER.id });
    const copy = JSON.parse(readFileSync(SAMPLE, 'utf8'));
    copy.id = 'interview-sample-copy';
    copy.concepts[0].id = 'interview-sample-copy-rls';
    copy.drills = [];
    const file = join(dir, 'copy.json');
    writeFileSync(file, JSON.stringify(copy));
    await seed(file, { userId: OWNER.id });
    expect(await table('review_schedule')).toHaveLength(1);
    expect(logs.at(-1)).toContain('0 cards enrolled in review; 1 skipped as duplicates');
  });

  it('without --user, the most recently active profile is enrolled', async () => {
    await h.t.run(async (ctx) => {
      const guest = (await ctx.db.query('user_profiles').withIndex('by_id_key', (q) => q.eq('id', GUEST.id)).unique())!;
      await patchRow(ctx, 'user_profiles', guest, { last_active_at: '2026-12-06T10:00:00.000Z' });
    });
    await seed(sampleLesson());
    expect((await table('review_schedule')).map((r) => r.user_id)).toEqual([GUEST.id]);
    expect(logs.some((l) => l.includes(`owner: ${GUEST.id}`))).toBe(true);
  });

  it('audio goes to storage once: the same bytes are not sent again, new bytes are', async () => {
    const file = sampleLesson();
    await seed(file, { enroll: false });
    expect(posted).toHaveLength(1);
    const [drill] = await table('lesson_drills');
    expect(drill.audio_path).toBe('interview-sample-lesson/01-sample.m4a');
    const [url] = await h.guest.query(api.files.drillAudio, { resource_id: 'interview-sample-lesson', slugs: ['01-sample'] });
    expect(url.url).toMatch(/^https:/);

    await seed(file, { enroll: false });
    expect(posted).toHaveLength(1);
    writeFileSync(join(dir, 'audios', '01-sample.m4a'), 'second take');
    await seed(file, { enroll: false });
    expect(posted).toHaveLength(2);
    expect(await table('lesson_audio')).toHaveLength(1);
    expect(logs.at(-1)).toContain('drills 1 (1 with audio uploaded to lesson-audio; 0 with phrase timings)');
  });

  it('what the lesson no longer has: quizzes and cards deactivated, drills and sections deleted', async () => {
    await seed(sampleLesson(), { userId: OWNER.id });
    const [quiz] = await table('inline_quizzes');
    const versionBefore = (await table('resources'))[0].content_version;

    await seed(sampleLesson((l) => {
      l.concepts[0].quizzes = [];
      l.concepts[0].cards = [];
      l.concepts[0].open = [];
      l.drills = [];
    }), { userId: OWNER.id });
    expect((await table('inline_quizzes')).map((q) => [q.id, q.is_active])).toEqual([[quiz.id, false]]);
    expect((await table('concept_cards')).map((c) => c.is_active)).toEqual([false]);
    expect((await table('question_bank')).map((q) => q.is_active)).toEqual([false]);
    expect(await table('lesson_drills')).toEqual([]);
    expect((await table('resources'))[0]).toMatchObject({ section_count: 1, drill_count: 0 });
    expect((await table('resources'))[0].content_version).toBeGreaterThan(versionBefore);
    // Review history on a deactivated card stays.
    expect(await table('review_schedule')).toHaveLength(1);
    expect(logs.at(-1)).toContain('deactivated stale: quizzes 1, questions 1, cards 1; deleted stale: sections 0, drills 1');

    // A concept the lesson drops: its section goes, with its quizzes; the question keeps its row, detached.
    await seed(sampleLesson(), { userId: OWNER.id });
    const second = { ...JSON.parse(readFileSync(SAMPLE, 'utf8')).concepts[0], id: 'interview-sample-two' };
    await seed(sampleLesson((l) => { l.concepts = [l.concepts[0], second]; }), { userId: OWNER.id });
    expect(await table('resource_sections')).toHaveLength(2);
    expect((await table('resources'))[0].section_count).toBe(2);
    await seed(sampleLesson(), { userId: OWNER.id });
    expect((await table('resource_sections')).map((s) => s.concept_id)).toEqual(['interview-sample-rls']);
    const detached = (await table('question_bank')).filter((q) => q.concept_id === 'interview-sample-two');
    expect(detached.map((q) => q.resource_section_id)).toEqual([null]);
    expect((await table('inline_quizzes')).filter((q) => q.is_active).length).toBe(1);
    expect(logs.at(-1)).toContain('deleted stale: sections 1');
    // The counts the library reads follow the rows.
    expect((await table('resources'))[0]).toMatchObject({
      section_count: (await table('resource_sections')).length,
      drill_count: (await table('lesson_drills')).length,
    });
  });

  it('--dry-run writes nothing and never asks for the backend', async () => {
    const getData = vi.fn(() => data);
    await seedLesson({ file: sampleLesson(), tts: false, dryRun: true }, getData);
    expect(getData).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
    expect(await table('resources')).toEqual([]);
    expect(logs.at(-1)).toBe('Dry run: lesson is valid, nothing written.');
  });

  it('the output is the one the owner reads', async () => {
    await seed(sampleLesson(), { userId: OWNER.id });
    expect(logs.at(-1)!.split('\n')).toEqual([
      'Done: interview-sample-lesson',
      '  concepts 1 · sections 1 · quizzes 1 · open 1 · cards 1',
      '  drills 1 (1 with audio uploaded to lesson-audio; 0 with phrase timings)',
      '  deactivated stale: quizzes 0, questions 0, cards 0; deleted stale: sections 0, drills 0',
      '  owner progress raised to 1 on 1 concepts; 1 cards enrolled in review; 0 skipped as duplicates of cards already in the deck',
      '  open: /learn/interview-sample-lesson · practice: /resource/interview-sample-lesson/practice',
    ]);
  });
});

describe('the curated card packs', () => {
  it('existing concepts, concepts with cards, and insert', async () => {
    await seed(sampleLesson(), { enroll: false });
    expect([...await data.contentWrite.existingConcepts(['interview-sample-rls', 'nope'])]).toEqual(['interview-sample-rls']);
    expect([...await data.contentWrite.conceptsWithCards(['interview-sample-rls', 'nope'])]).toEqual(['interview-sample-rls']);
    const card = { concept_id: 'interview-sample-rls', card_type: 'recall' as const, front_content: { prompt: 'Q' }, back_content: { definition: 'A' }, difficulty: 1 as const };
    expect(await data.contentWrite.insertCards([card, card])).toBe(2);
    const ids = (await table('concept_cards')).map((c) => c.id);
    expect(new Set(ids).size).toBe(3);
    expect(await errorCode(h.t.mutation(api.contentWrite.insertCards, { cards: [{ ...card, concept_id: 'nope' }], ...service }))).toBe('not_found');
  });
});


describe('the adapter splits a big lesson into calls', () => {
  it('by rows and by bytes; a row over the budget goes alone', () => {
    expect(batches([1, 2, 3, 4, 5], 2).map((b) => b.length)).toEqual([2, 2, 1]);
    const big = 'x'.repeat(100);
    expect(batches([big, big, big], 10, 250).map((b) => b.length)).toEqual([2, 1]);
    expect(batches(['x'.repeat(500), 'y'], 10, 250).map((b) => b.length)).toEqual([1, 1]);
    expect(batches([])).toEqual([]);
  });

  it('a lesson with more cards than one call takes is stored whole', async () => {
    await seed(sampleLesson((l) => {
      l.concepts[0].cards = Array.from({ length: BATCH_ROWS * 2 + 5 }, (_, i) => ({ type: 'recall', front: `Q${i}`, back: `A${i}` }));
    }), { userId: OWNER.id });
    expect(await table('concept_cards')).toHaveLength(BATCH_ROWS * 2 + 5);
    expect(await table('review_schedule')).toHaveLength(BATCH_ROWS * 2 + 5);
  });
});

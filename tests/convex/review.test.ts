/**
 * convex/review.ts on convex-test (plan 6.1, front C): every public function
 * with no session, with an account off the allow-list, and with someone
 * else's rows; the counts against what the Supabase queries counted; and a
 * graded review stored end to end against the FSRS fixtures recorded from the
 * Supabase-era code (tests/fixtures/review/schedule-cases.json).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import * as reviewModule from '../../convex/review';
import { insertRow } from '../../convex/lib/rows';
import { adjustReviewStats, enrollCards, enrollQuestions } from '../../convex/model/review';
import { dataForUser } from '../../src/data';
import type { Transport } from '../../src/data/convex/client';
import { nextSchedule, type StoredSchedule } from '../../src/lib/review/apply-schedule';
import { MICRO_TEST_THRESHOLD, canAdvanceFromMicroTests } from '../../src/lib/mastery';
import fixture from '../fixtures/review/schedule-cases.json';
import { errorCode, GUEST, harness, OWNER, SERVICE_KEY, type TestConvex } from './harness';

const NOW = '2026-12-07T15:00:00.000Z';
const TODAY = '2026-12-07T00:00:00.000Z';
const DAY = 86_400_000;
const at = (days: number) => new Date(Date.parse(NOW) + days * DAY).toISOString();
const CAP = 12;

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let t: TestConvex;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  h = await harness();
  t = h.t;
  await seedContent();
});

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Content: concepts in three phases, questions and cards, two sections
// ---------------------------------------------------------------------------

async function seedContent() {
  await t.run(async (ctx) => {
    const concept = (id: string, name: string, phase: '0' | '1' | '1.5' | '2' | '10') =>
      insertRow(ctx, 'concepts', { id, name, slug: id, canonical_definition: `${name}.`, phase });
    await concept('c-zero', 'Zero', '0');
    await concept('c-ten', 'Ten', '10');
    await concept('c-two', 'Two', '2');
    await concept('c-one', 'One', '1');
    await concept('c-half', 'One and a half', '1.5');

    const question = (id: string, concept_id: string, extra: Record<string, unknown> = {}) =>
      insertRow(ctx, 'question_bank', { id, concept_id, type: 'definition', question_text: `Q ${id}`, difficulty: 1, ...extra });
    await question('q1', 'c-one', { difficulty: 2, format: 'mc', correct_answer: 'A', options: [{ label: 'A', text: 'a' }] });
    await question('q2', 'c-one', { difficulty: 1 });
    await question('q3', 'c-one', { difficulty: 3, resource_section_id: 's-one' });
    await question('q-off', 'c-one', { is_active: false, resource_section_id: 's-one' });
    await question('q-two', 'c-two', { resource_section_id: 's-two', expected_answer: 'two' });

    const card = (id: string, concept_id: string, is_active = true) =>
      insertRow(ctx, 'concept_cards', {
        id, concept_id, card_type: 'recall', front_content: { prompt: id }, back_content: { connection: 'x' }, is_active,
      });
    await card('k1', 'c-one');
    await card('k2', 'c-one');
    await card('k-off', 'c-one', false);
    await card('k-two', 'c-two');

    const section = (id: string, concept_id: string, sort_order: number) =>
      insertRow(ctx, 'resource_sections', {
        id, resource_id: 'r1', concept_id, section_title: id, sort_order, content_markdown: '',
      });
    await section('s-two', 'c-two', 1);
    await section('s-one', 'c-one', 2);
  });
}

/** A schedule row stored for a user, and review_stats moved with it (as every writer does). */
async function seedSchedule(user_id: string, item: { question_id?: string; card_id?: string }, values: Record<string, unknown> = {}) {
  return await t.run(async (ctx) => {
    const row = await insertRow(ctx, 'review_schedule', { user_id, ...item, ...values } as never);
    await adjustReviewStats(ctx, user_id, item.card_id ? { cards: 1 } : { questions: 1 });
    return row;
  });
}

async function setLevel(user_id: string, concept_id: string, level: '0' | '1' | '2') {
  await t.run((ctx) => insertRow(ctx, 'concept_progress', { user_id, concept_id, level }));
}

async function scheduleRows(user_id: string) {
  return await t.run((ctx) =>
    ctx.db.query('review_schedule').withIndex('by_user_due', (q) => q.eq('user_id', user_id)).collect(),
  );
}

async function storedStats(user_id: string) {
  return await t.run((ctx) => ctx.db.query('review_stats').withIndex('by_user', (q) => q.eq('user_id', user_id)).unique());
}

const counts = { now: NOW, today_start: TODAY, cap: CAP };
const noColumns = nextSchedule(null, { itemType: 'card', rating: 'good', isCorrect: true }, new Date(NOW)).columns;

// ---------------------------------------------------------------------------
// Access: every function, every refusal (plan 6.1)
// ---------------------------------------------------------------------------

describe('access', () => {
  const calls: [string, (c: H['owner']) => Promise<unknown>][] = [
    ['headerCounts', (c) => c.query(api.review.headerCounts, counts)],
    ['sessionCounts', (c) => c.query(api.review.sessionCounts, counts)],
    ['stats', (c) => c.query(api.review.stats, { now: NOW, today_start: TODAY })],
    ['due', (c) => c.query(api.review.due, counts)],
    ['quick', (c) => c.query(api.review.quick, { question_limit: 3, card_limit: 3 })],
    ['deck', (c) => c.query(api.review.deck, {})],
    ['random', (c) => c.query(api.review.random, { concept_ids: ['c-one'], section_id: null, exclude_id: null, pick: 0 })],
    ['byResource', (c) => c.query(api.review.byResource, { resource_id: 'r1' })],
    ['enroll', (c) => c.mutation(api.review.enroll, {})],
    ['questionForSubmit', (c) => c.query(api.review.questionForSubmit, { question_id: 'q1' })],
    ['cardForSubmit', (c) => c.query(api.review.cardForSubmit, { card_id: 'k1' })],
    ['scheduleOf', (c) => c.query(api.review.scheduleOf, { item_type: 'card', item_id: 'k1' })],
    ['applyResult', (c) =>
      c.mutation(api.review.applyResult, { item_type: 'card', item_id: 'k1', columns: noColumns, xp: null, mastery: null })],
  ];

  it.each(calls)('%s: no session is unauthenticated, off the list is forbidden, the owner gets through', async (_name, call) => {
    expect(await errorCode(call(h.anonymous as never))).toBe('unauthenticated');
    expect(await errorCode(call(h.outsider))).toBe('forbidden');
    await expect(call(h.owner)).resolves.toBeDefined();
  });

  it('lists every public function of the module', () => {
    expect(Object.keys(reviewModule).sort()).toEqual(calls.map(([name]) => name).sort());
  });
});

// ---------------------------------------------------------------------------
// Counts against what the Supabase counts counted
// ---------------------------------------------------------------------------

describe('counts', () => {
  /** 20 due, 3 in the future; 15 reviewed today, 2 yesterday; and the guest's rows, due and reviewed. */
  async function seedMany() {
    for (let i = 0; i < 23; i++) {
      await seedSchedule(OWNER.id, { card_id: `k1` }, {
        next_review_at: i < 20 ? at(-1 - i / 10) : at(2 + i),
        last_reviewed_at: i < 15 ? at(-i / 100) : i < 17 ? at(-1.5) : null,
        streak: i,
      });
    }
    for (let i = 0; i < 5; i++) {
      await seedSchedule(GUEST.id, { card_id: 'k2' }, { next_review_at: at(-1), last_reviewed_at: at(-0.01), streak: 99 });
    }
  }

  /** The Supabase queries, as predicates over the stored rows. */
  async function oldCounts() {
    const rows = (await t.run((ctx) => ctx.db.query('review_schedule').collect())).filter((r) => r.user_id === OWNER.id);
    const due = rows.filter((r) => r.next_review_at <= NOW).length;
    const reviewedToday = rows.filter((r) => r.last_reviewed_at !== null && r.last_reviewed_at >= TODAY).length;
    return { due, reviewedToday, total: rows.length, best: Math.max(0, ...rows.map((r) => r.streak)) };
  }

  it('header: both counts stop at the cap; the session count is what the old formula gave', async () => {
    await seedMany();
    const old = await oldCounts();
    const header = await h.owner.query(api.review.headerCounts, counts);
    expect(header).toEqual({ reviewed_today: Math.min(CAP, old.reviewedToday), due: Math.min(CAP, old.due) });
    const oldDueCount = Math.min(old.due, Math.max(0, CAP - old.reviewedToday));
    expect(Math.min(header.due, Math.max(0, CAP - header.reviewed_today))).toBe(oldDueCount);
  });

  it('header: with fewer reviews than the cap, the formula matches too', async () => {
    for (let i = 0; i < 9; i++) await seedSchedule(OWNER.id, { card_id: 'k1' }, { next_review_at: at(-1) });
    for (let i = 0; i < 4; i++) await seedSchedule(OWNER.id, { card_id: 'k2' }, { next_review_at: at(1), last_reviewed_at: at(-0.1) });
    const old = await oldCounts();
    const header = await h.owner.query(api.review.headerCounts, counts);
    expect(Math.min(header.due, Math.max(0, CAP - header.reviewed_today))).toBe(Math.min(old.due, CAP - old.reviewedToday));
    expect(Math.min(header.due, Math.max(0, CAP - header.reviewed_today))).toBe(8);
  });

  it('session counts: reviewed today in full, due up to the cap, the stored total', async () => {
    await seedMany();
    const old = await oldCounts();
    expect(await h.owner.query(api.review.sessionCounts, counts)).toEqual({
      reviewed_today: old.reviewedToday,
      due: Math.min(CAP, old.due),
      total: old.total,
    });
  });

  it('stats: exact due, reviewed today, best streak, total; none of the guest\'s rows', async () => {
    await seedMany();
    const old = await oldCounts();
    expect(await h.owner.query(api.review.stats, { now: NOW, today_start: TODAY })).toEqual({
      total_due: old.due,
      completed_today: old.reviewedToday,
      current_streak: old.best,
      total_cards: old.total,
    });
  });

  it('a user with no rows has zeros', async () => {
    expect(await h.owner.query(api.review.stats, { now: NOW, today_start: TODAY })).toEqual({
      total_due: 0, completed_today: 0, current_streak: 0, total_cards: 0,
    });
  });
});

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

describe('due', () => {
  it('joins each due row to its item and concept name, in due order, and skips a missing item', async () => {
    await seedSchedule(OWNER.id, { question_id: 'q2' }, { next_review_at: at(-2) });
    await seedSchedule(OWNER.id, { card_id: 'k1' }, { next_review_at: at(-3) });
    await seedSchedule(OWNER.id, { question_id: 'gone' }, { next_review_at: at(-4) });
    await seedSchedule(OWNER.id, { question_id: 'q1' }, { next_review_at: at(-1) });
    await seedSchedule(OWNER.id, { question_id: 'q3' }, { next_review_at: at(1) });
    await seedSchedule(GUEST.id, { question_id: 'q3' }, { next_review_at: at(-1) });

    const due = await h.owner.query(api.review.due, counts);
    expect(due.reviewed_today).toBe(0);
    expect(due.questions.map((d) => d.question.id)).toEqual(['q2', 'q1']);
    expect(due.questions[0].question.concept_name).toBe('One');
    expect(due.questions[0].schedule.user_id).toBe(OWNER.id);
    expect(due.cards.map((d) => d.card.id)).toEqual(['k1']);
    expect(due.cards[0].card.concept_name).toBe('One');
  });

  it('reads (cap - reviewed today) × 3 of each kind, and nothing once the cap is reached', async () => {
    for (let i = 0; i < 10; i++) await seedSchedule(OWNER.id, { card_id: 'k1' }, { next_review_at: at(-1 - i) });
    for (let i = 0; i < 10; i++) await seedSchedule(OWNER.id, { card_id: 'k2' }, { next_review_at: at(1), last_reviewed_at: at(-0.1) });
    const small = await h.owner.query(api.review.due, { ...counts, cap: 12 });
    expect(small.reviewed_today).toBe(10);
    expect(small.cards).toHaveLength(6);
    // The six most overdue.
    expect(small.cards.map((c) => c.schedule.next_review_at)).toEqual([-10, -9, -8, -7, -6, -5].map(at));
    const full = await h.owner.query(api.review.due, { ...counts, cap: 10 });
    expect(full).toEqual({ reviewed_today: 10, questions: [], cards: [] });
  });
});

describe('quick', () => {
  it('the unlocked concepts and the first items of the whole schedule, due or not', async () => {
    await setLevel(OWNER.id, 'c-one', '1');
    await setLevel(OWNER.id, 'c-two', '0');
    await setLevel(OWNER.id, 'c-half', '2');
    await seedSchedule(OWNER.id, { question_id: 'q1' }, { next_review_at: at(5) });
    await seedSchedule(OWNER.id, { question_id: 'q-two' }, { next_review_at: at(-5) });
    await seedSchedule(OWNER.id, { question_id: 'q2' }, { next_review_at: at(1) });
    await seedSchedule(OWNER.id, { card_id: 'k1' }, { next_review_at: at(9) });

    const quick = await h.owner.query(api.review.quick, { question_limit: 2, card_limit: 5 });
    expect(quick.unlocked_concept_ids.sort()).toEqual(['c-half', 'c-one']);
    expect(quick.questions.map((q) => q.question.id)).toEqual(['q-two', 'q2']);
    expect(quick.cards.map((c) => c.card.id)).toEqual(['k1']);
    expect(quick.questions[0].schedule.fsrs_state).toBe(0);
  });
});

describe('deck', () => {
  it('concepts in the order of the study_phase enum, levels, and every enrolled item with its concept', async () => {
    await setLevel(OWNER.id, 'c-one', '1');
    await seedSchedule(OWNER.id, { card_id: 'k1' }, { next_review_at: at(-1) });
    await seedSchedule(OWNER.id, { question_id: 'q-two' }, { next_review_at: at(2) });
    await seedSchedule(OWNER.id, { question_id: 'gone' }, { next_review_at: at(2) });
    await seedSchedule(GUEST.id, { card_id: 'k2' }, { next_review_at: at(-1) });

    const deck = await h.owner.query(api.review.deck, {});
    // '1' < '1.5' < '2' < '10' < '0': enum order ('0' was added last), not text order.
    expect(deck.concepts.map((c) => c.phase)).toEqual(['1', '1.5', '2', '10', '0']);
    expect(deck.levels).toEqual([{ concept_id: 'c-one', level: '1' }]);
    expect(deck.items).toEqual([
      { concept_id: 'c-two', next_review_at: at(2) },
      { concept_id: 'c-one', next_review_at: at(-1) },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Questions outside the schedule
// ---------------------------------------------------------------------------

describe('random', () => {
  const args = { concept_ids: null as string[] | null, section_id: null as string | null, exclude_id: null as string | null, pick: 0 };

  it('no concepts studied and none given: no_concepts', async () => {
    expect(await h.owner.query(api.review.random, args)).toEqual({ kind: 'no_concepts' });
  });

  it('by default, the concepts the user has progress on; only active questions', async () => {
    await setLevel(OWNER.id, 'c-two', '0');
    const r = await h.owner.query(api.review.random, args);
    expect(r).toMatchObject({ kind: 'question', question: { id: 'q-two', concept_name: 'Two' } });
    // The guest has no progress: no concepts.
    expect(await h.guest.query(api.review.random, args)).toEqual({ kind: 'no_concepts' });
  });

  it('the section first, then the concepts; never the excluded one; pick chooses among them', async () => {
    const inSection = await h.owner.query(api.review.random, { ...args, concept_ids: ['c-one'], section_id: 's-one' });
    expect(inSection).toMatchObject({ kind: 'question', question: { id: 'q3' } });
    const fallback = await h.owner.query(api.review.random, { ...args, concept_ids: ['c-one'], section_id: 's-one', exclude_id: 'q3' });
    expect(fallback.kind).toBe('question');
    const ids = new Set<string>();
    for (const pick of [0, 0.4, 0.99]) {
      const r = await h.owner.query(api.review.random, { ...args, concept_ids: ['c-one'], exclude_id: 'q3', pick });
      if (r.kind === 'question') ids.add(r.question.id);
    }
    expect([...ids].sort()).toEqual(['q1', 'q2']);
  });

  it('concepts without active questions: no_question', async () => {
    expect(await h.owner.query(api.review.random, { ...args, concept_ids: ['c-ten'] })).toEqual({ kind: 'no_question' });
  });
});

describe('byResource', () => {
  it('the sections, and the active questions of their concepts by concept then difficulty', async () => {
    const r = await h.owner.query(api.review.byResource, { resource_id: 'r1' });
    expect(r.sections).toEqual([{ id: 's-two', concept_id: 'c-two' }, { id: 's-one', concept_id: 'c-one' }]);
    expect(r.questions.map((q) => [q.concept_id, q.id, q.difficulty])).toEqual([
      ['c-one', 'q2', 1], ['c-one', 'q1', 2], ['c-one', 'q3', 3], ['c-two', 'q-two', 1],
    ]);
    expect(r.questions[3].concept_name).toBe('Two');
    expect(await h.owner.query(api.review.byResource, { resource_id: 'none' })).toEqual({ sections: [], questions: [] });
  });
});

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

describe('enroll', () => {
  it('enrolls the active cards of unlocked concepts once; the second call enrolls nothing', async () => {
    await setLevel(OWNER.id, 'c-one', '1');
    await setLevel(OWNER.id, 'c-two', '0');
    expect(await h.owner.mutation(api.review.enroll, {})).toEqual({ unlocked_concepts: 1, active_cards: 2, enrolled: 2 });
    expect(await h.owner.mutation(api.review.enroll, {})).toEqual({ unlocked_concepts: 1, active_cards: 2, enrolled: 0 });
    const rows = await scheduleRows(OWNER.id);
    expect(rows.map((r) => r.card_id).sort()).toEqual(['k1', 'k2']);
    // The defaults the old insert wrote by hand.
    expect(rows[0]).toMatchObject({
      ease_factor: 2.5, interval_days: 0, repetition_count: 0, streak: 0, correct_count: 0, incorrect_count: 0,
      fsrs_state: 0, fsrs_reps: 0, fsrs_lapses: 0, fsrs_stability: null,
    });
    // Due at once (the mutation's clock: convex-test moves it a millisecond).
    expect(Date.parse(rows[0].next_review_at) - Date.parse(NOW)).toBeLessThan(1000);
    expect(await storedStats(OWNER.id)).toMatchObject({ total: 2, cards: 2, questions: 0 });
    expect(await scheduleRows(GUEST.id)).toEqual([]);
  });

  it('nothing unlocked: nothing enrolled', async () => {
    expect(await h.owner.mutation(api.review.enroll, {})).toEqual({ unlocked_concepts: 0, active_cards: 0, enrolled: 0 });
  });
});

describe('the item being answered', () => {
  it('the question with its concept, and only the caller\'s own schedule row', async () => {
    const own = await seedSchedule(OWNER.id, { question_id: 'q1' }, { streak: 4 });
    const owner = await h.owner.query(api.review.questionForSubmit, { question_id: 'q1' });
    expect(owner.question).toMatchObject({ id: 'q1', concept_name: 'One', concept_phase: '1', format: 'mc' });
    expect(owner.schedule?.id).toBe(own.id);
    const guest = await h.guest.query(api.review.questionForSubmit, { question_id: 'q1' });
    expect(guest.schedule).toBeNull();
    expect(await h.owner.query(api.review.questionForSubmit, { question_id: 'nope' })).toEqual({ question: null, schedule: null });
  });

  it('the card, and only the caller\'s own row; scheduleOf the same', async () => {
    await seedSchedule(OWNER.id, { card_id: 'k1' });
    expect((await h.owner.query(api.review.cardForSubmit, { card_id: 'k1' })).schedule?.user_id).toBe(OWNER.id);
    expect((await h.guest.query(api.review.cardForSubmit, { card_id: 'k1' })).schedule).toBeNull();
    expect((await h.owner.query(api.review.scheduleOf, { item_type: 'card', item_id: 'k1' }))?.card_id).toBe('k1');
    expect(await h.guest.query(api.review.scheduleOf, { item_type: 'card', item_id: 'k1' })).toBeNull();
  });
});

describe('applyResult', () => {
  const apply = (caller: H['owner'], args: Partial<Parameters<typeof h.owner.mutation<typeof api.review.applyResult>>[1]>) =>
    caller.mutation(api.review.applyResult, { item_type: 'card', item_id: 'k1', columns: noColumns, xp: null, mastery: null, ...args });

  it('stores a graded review as the Supabase upsert did: the fixture columns, end to end', async () => {
    const schedules = fixture.schedules as unknown as Record<string, StoredSchedule | null>;
    for (const c of fixture.cases.filter((c) => c.itemType === 'question' && c.confidenceLevel === 2).slice(0, 12)) {
      const stored = schedules[c.scheduleName];
      await t.run(async (ctx) => {
        for (const row of await ctx.db.query('review_schedule').collect()) await ctx.db.delete(row._id);
      });
      if (stored) await seedSchedule(OWNER.id, { question_id: 'q2' }, stored as never);
      const { schedule } = await h.owner.query(api.review.questionForSubmit, { question_id: 'q2' });
      const next = nextSchedule(schedule, {
        itemType: 'question', rating: c.rating as never, isCorrect: c.isCorrect, confidenceLevel: c.confidenceLevel,
      }, new Date(fixture.now));
      await apply(h.owner, { item_type: 'question', item_id: 'q2', columns: next.columns });
      const [row] = await scheduleRows(OWNER.id);
      expect(row).toMatchObject({ ...c.written, user_id: OWNER.id, question_id: 'q2', card_id: null });
    }
  });

  it('a new row moves review_stats; an existing row does not; the stats match the rows after a sequence', async () => {
    await t.run((ctx) => enrollCards(ctx, OWNER.id, ['k1']));
    await apply(h.owner, { item_id: 'k1' });
    expect(await storedStats(OWNER.id)).toMatchObject({ total: 1, cards: 1, questions: 0 });
    await apply(h.owner, { item_id: 'k2' });
    await apply(h.owner, { item_type: 'question', item_id: 'q1' });
    await apply(h.owner, { item_type: 'question', item_id: 'q1' });
    await t.run((ctx) => enrollQuestions(ctx, OWNER.id, ['q1', 'q2']));
    await h.owner.mutation(api.review.enroll, {});
    const rows = await scheduleRows(OWNER.id);
    const stats = await storedStats(OWNER.id);
    expect(stats).toMatchObject({
      total: rows.length,
      cards: rows.filter((r) => r.card_id !== null).length,
      questions: rows.filter((r) => r.question_id !== null).length,
    });
    expect(stats?.total).toBe(4);
  });

  it('someone else\'s row is out of reach: the guest\'s answer writes the guest\'s row, the owner\'s stays', async () => {
    const owners = await seedSchedule(OWNER.id, { card_id: 'k1' }, { streak: 7 });
    await apply(h.guest, { item_id: 'k1', columns: { ...noColumns, streak: 0 } });
    const [ownerRow] = await scheduleRows(OWNER.id);
    expect(ownerRow).toMatchObject({ id: owners.id, streak: 7 });
    const [guestRow] = await scheduleRows(GUEST.id);
    expect(guestRow).toMatchObject({ user_id: GUEST.id, card_id: 'k1', streak: 0 });
    expect((await storedStats(OWNER.id))?.total).toBe(1);
  });

  it('an item that does not exist is not_found; the micro-test step on a card is invalid', async () => {
    expect(await errorCode(apply(h.owner, { item_id: 'nope' }))).toBe('not_found');
    expect(await errorCode(apply(h.owner, { mastery: { threshold: 3, xp_amount: 20 } }))).toBe('invalid');
    expect(await scheduleRows(OWNER.id)).toEqual([]);
  });

  it('awards the XP of a right answer with the item as source', async () => {
    const r = await apply(h.owner, { xp: { amount: 10, source: 'review_correct' } });
    expect(r.xp).toMatchObject({ totalXp: 10, xpAwarded: 10 });
    const events = await t.run((ctx) => ctx.db.query('xp_events').collect());
    expect(events.map((e) => [e.user_id, e.xp_amount, e.source, e.source_id])).toEqual([[OWNER.id, 10, 'review_correct', 'k1']]);
  });

  describe('the micro-test step', () => {
    const right = { ...noColumns, correct_count: 1 };
    const step = { threshold: MICRO_TEST_THRESHOLD, xp_amount: 20 };
    const answer = (id: string, columns = right) =>
      apply(h.owner, { item_type: 'question', item_id: id, columns, mastery: step, xp: { amount: 10, source: 'review_correct' } });

    it('advances 0→1 on the answer that reaches the threshold, enrolls the active cards, pays the mastery XP', async () => {
      expect(MICRO_TEST_THRESHOLD).toBe(3);
      expect((await answer('q1')).mastery_advanced).toBe(false);
      expect((await answer('q2')).mastery_advanced).toBe(false);
      // q-off is a question of the concept too (the old count read every question of the concept).
      expect((await answer('q-off')).mastery_advanced).toBe(true);

      const progress = await t.run((ctx) => ctx.db.query('concept_progress').collect());
      expect(progress.map((p) => [p.user_id, p.concept_id, p.level])).toEqual([[OWNER.id, 'c-one', '1']]);
      const history = await t.run((ctx) => ctx.db.query('mastery_history').collect());
      expect(history.map((m) => [m.old_level, m.new_level, m.trigger_type, m.trigger_id])).toEqual([['0', '1', 'micro_test', 'q-off']]);
      const cards = (await scheduleRows(OWNER.id)).filter((r) => r.card_id !== null).map((r) => r.card_id).sort();
      expect(cards).toEqual(['k1', 'k2']);
      const xp = await t.run((ctx) => ctx.db.query('xp_events').collect());
      expect(xp.filter((e) => e.source === 'mastery_advance').map((e) => [e.xp_amount, e.source_id])).toEqual([[20, 'c-one']]);
      const rows = await scheduleRows(OWNER.id);
      expect((await storedStats(OWNER.id))?.total).toBe(rows.length);
      // A fourth right answer does not advance again.
      expect((await answer('q3')).mastery_advanced).toBe(false);
    });

    it('answers marked wrong do not count, and a concept already at level 1 does not move', async () => {
      await answer('q1');
      await answer('q2', { ...noColumns, correct_count: 0 });
      expect((await answer('q3', { ...noColumns, correct_count: 0 })).mastery_advanced).toBe(false);
      await setLevel(GUEST.id, 'c-one', '1');
      for (const id of ['q1', 'q2', 'q3']) {
        const r = await apply(h.guest, { item_type: 'question', item_id: id, columns: right, mastery: step });
        expect(r.mastery_advanced).toBe(false);
      }
    });

    it('decides as canAdvanceFromMicroTests (src/lib/mastery.ts) does', async () => {
      // Below level 1 with 3 right: advance; level 1 or more, or fewer right: not.
      expect(canAdvanceFromMicroTests(0, 3)).toBe(true);
      expect(canAdvanceFromMicroTests(0, 2)).toBe(false);
      expect(canAdvanceFromMicroTests(1, 3)).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// The adapter: port, adapter and functions fit
// ---------------------------------------------------------------------------

describe('data.review on Convex', () => {
  it('a route\'s calls go through the adapter to the functions and back in the port\'s shape', async () => {
    process.env.JARRE_SERVICE_KEY = SERVICE_KEY;
    const callers = { owner: h.owner, guest: h.guest } as const;
    const as = (token: string | null) => (token ? callers[token as keyof typeof callers] : h.anonymous);
    const transport: Transport = {
      query: (ref, args, token) => as(token).query(ref, args as never),
      mutation: (ref, args, token) => as(token).mutation(ref, args as never),
      action: (ref, args, token) => as(token).action(ref, args as never),
    };
    const data = dataForUser('owner', transport);
    await setLevel(OWNER.id, 'c-one', '1');
    expect(await data.review.enroll()).toEqual({ unlockedConcepts: 1, activeCards: 2, enrolled: 2 });
    const later = at(0.01);
    expect(await data.review.headerCounts({ now: later, todayStart: TODAY, cap: CAP })).toEqual({ reviewedToday: 0, due: 2 });
    const { card, schedule } = await data.review.cardForSubmit('k1');
    expect(card?.id).toBe('k1');
    const next = nextSchedule(schedule, { itemType: 'card', rating: 'easy', isCorrect: true }, new Date(NOW));
    const stored = await data.review.applyResult({
      itemType: 'card', itemId: 'k1', columns: next.columns, xp: { amount: 10, source: 'review_correct' }, mastery: null,
    });
    expect(stored).toMatchObject({ masteryAdvanced: false, xp: { xpAwarded: 10 } });
    expect(await data.review.sessionCounts({ now: later, todayStart: TODAY, cap: CAP })).toEqual({ reviewedToday: 1, due: 1, total: 2 });
    const deck = await data.review.deck();
    expect(deck.items).toHaveLength(2);
    expect(deck.items[0]).toHaveProperty('conceptId', 'c-one');
  });
});

/**
 * The "review" domain: spaced repetition (plan 5.3, front C). Every function
 * is built with a wrapper of lib/functions.ts and applies the access rule of
 * each table it touches (lib/access.ts):
 *
 *   review_schedule   A  read only through an index that starts with
 *                        `user_id` = ctx.user.id; inserted with the session's
 *                        user_id; changed only after finding it that way, so
 *                        no argument can name someone else's row.
 *   review_stats      A  read by `user_id` = ctx.user.id; written only by
 *                        model/review.ts (adjustReviewStats, enrollCards).
 *   concept_progress  A  read by `user_id` = ctx.user.id; written only by
 *                        model/mastery.ts.
 *   concepts, question_bank, concept_cards, resource_sections
 *                     C  read by any allowed user; never written here.
 *
 * The FSRS math stays in src/lib/review/apply-schedule.ts, computed in Next:
 * `applyResult` stores what it computed. (It cannot run here: that module
 * reaches src/lib/fsrs.ts, whose `@/` imports convex/tsconfig.json does not
 * resolve.) Times ("now", the start of today) come from the caller, as the
 * Supabase queries had them.
 *
 * What PostgREST joined (a schedule row with its question and the concept's
 * name) is joined here by domain key; an `!inner` join dropped rows whose item
 * was missing, and so do these.
 */

import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { assertOwner, canReadResource, ownInsert } from './lib/access';
import { fail } from './lib/errors';
import { userMutation, userQuery } from './lib/functions';
import { getRow, patchRow, requireRow, toRow, type Row } from './lib/rows';
import { conceptProgressOf, setConceptLevel } from './model/mastery';
import { visibleConcepts } from './model/concepts';
import { adjustReviewStats, enrollCards } from './model/review';
import { awardedSince, awardXp, startOfTodayUtc, type XpResult } from './model/xp';
import { MICRO_TEST_THRESHOLD, XP_REWARDS } from '../src/lib/constants';
import { reviewScheduleFields } from './tables/review';
import { nullable, studyPhaseValues } from './tables/validators';
import { assertFew, bounded } from './lib/limits';

type Ctx = Pick<QueryCtx, 'db'>;
type Schedule = Doc<'review_schedule'>;
type ItemType = 'question' | 'card';
type NamedQuestion = Row<'question_bank'> & { concept_name: string };
type NamedCard = Row<'concept_cards'> & { concept_name: string };

const itemType = v.union(v.literal('question'), v.literal('card'));
/** A concept has a few dozen questions; the micro-test count never reads more than this. */
const MAX_CONCEPT_QUESTIONS = 500;
const countsArgs = { now: v.string(), today_start: v.string(), cap: v.number() };

// ---------------------------------------------------------------------------
// The user's own schedule (family A)
// ---------------------------------------------------------------------------

function dueRange(ctx: Ctx, user_id: string, now: string) {
  return ctx.db
    .query('review_schedule')
    .withIndex('by_user_due', (q) => q.eq('user_id', user_id).lte('next_review_at', now));
}

function reviewedSince(ctx: Ctx, user_id: string, today_start: string) {
  return ctx.db
    .query('review_schedule')
    .withIndex('by_user_last_reviewed', (q) => q.eq('user_id', user_id).gte('last_reviewed_at', today_start));
}

async function ownSchedule(ctx: Ctx, user_id: string, kind: ItemType, item_id: string): Promise<Schedule | null> {
  return kind === 'question'
    ? await ctx.db
        .query('review_schedule')
        .withIndex('by_user_question', (q) => q.eq('user_id', user_id).eq('question_id', item_id))
        .first()
    : await ctx.db
        .query('review_schedule')
        .withIndex('by_user_card', (q) => q.eq('user_id', user_id).eq('card_id', item_id))
        .first();
}

/** The stored number of schedule rows (plan 3.6.6: was `count: 'exact'`). */
async function storedTotal(ctx: Ctx, user_id: string): Promise<number> {
  const stats = await ctx.db
    .query('review_stats')
    .withIndex('by_user', (q) => q.eq('user_id', user_id))
    .unique();
  return stats?.total ?? 0;
}

async function progressOf(ctx: Ctx, user_id: string): Promise<Doc<'concept_progress'>[]> {
  return await ctx.db
    .query('concept_progress')
    .withIndex('by_user_concept', (q) => q.eq('user_id', user_id))
    .collect();
}

// ---------------------------------------------------------------------------
// Content joins (family C)
// ---------------------------------------------------------------------------

/** The concept's name, read once per call; the concept id when the concept is missing. */
function conceptNames(ctx: Ctx) {
  const names = new Map<string, Promise<string>>();
  return (concept_id: string): Promise<string> => {
    let name = names.get(concept_id);
    if (!name) {
      name = getRow(ctx, 'concepts', concept_id).then((c) => c?.name || concept_id);
      names.set(concept_id, name);
    }
    return name;
  };
}

type NameOf = ReturnType<typeof conceptNames>;

async function questionWithName(doc: Doc<'question_bank'>, nameOf: NameOf): Promise<NamedQuestion> {
  return { ...toRow(doc), concept_name: await nameOf(doc.concept_id) };
}

async function cardWithName(doc: Doc<'concept_cards'>, nameOf: NameOf): Promise<NamedCard> {
  return { ...toRow(doc), concept_name: await nameOf(doc.concept_id) };
}

/**
 * Walk schedule rows in due order and join each to its question or card,
 * until each kind has its limit (rows whose item is gone are skipped, as the
 * `!inner` join did).
 */
async function joinedInDueOrder(ctx: Ctx, rows: AsyncIterable<Schedule>, questionLimit: number, cardLimit: number) {
  const nameOf = conceptNames(ctx);
  const questions: { schedule: Row<'review_schedule'>; question: NamedQuestion }[] = [];
  const cards: { schedule: Row<'review_schedule'>; card: NamedCard }[] = [];
  if (questionLimit <= 0 && cardLimit <= 0) return { questions, cards };
  for await (const row of rows) {
    if (row.question_id !== null && questions.length < questionLimit) {
      const question = await getRow(ctx, 'question_bank', row.question_id);
      if (question) questions.push({ schedule: toRow(row), question: await questionWithName(question, nameOf) });
    }
    if (row.card_id !== null && cards.length < cardLimit) {
      const card = await getRow(ctx, 'concept_cards', row.card_id);
      if (card) cards.push({ schedule: toRow(row), card: await cardWithName(card, nameOf) });
    }
    if (questions.length >= questionLimit && cards.length >= cardLimit) break;
  }
  return { questions, cards };
}

async function activeCardIds(ctx: Ctx, concept_id: string): Promise<string[]> {
  const cards = await ctx.db
    .query('concept_cards')
    .withIndex('by_concept_active', (q) => q.eq('concept_id', concept_id).eq('is_active', true))
    .collect();
  return cards.map((c) => c.id);
}

// ---------------------------------------------------------------------------
// Counts
// ---------------------------------------------------------------------------

/** The header: both counts read only up to the session cap (at most 2 × cap documents). */
export const headerCounts = userQuery({
  args: countsArgs,
  handler: async (ctx, { now, today_start, cap: asked }) => {
    const cap = bounded(asked);
    const [reviewed, due] = await Promise.all([
      reviewedSince(ctx, ctx.user.id, today_start).take(cap),
      dueRange(ctx, ctx.user.id, now).take(cap),
    ]);
    return { reviewed_today: reviewed.length, due: due.length };
  },
});

/** The /review page: reviewed today in full (it is shown), due up to the cap, the stored total. */
export const sessionCounts = userQuery({
  args: countsArgs,
  handler: async (ctx, { now, today_start, cap }) => {
    const [reviewed, due, total] = await Promise.all([
      reviewedSince(ctx, ctx.user.id, today_start).collect(),
      dueRange(ctx, ctx.user.id, now).take(bounded(cap)),
      storedTotal(ctx, ctx.user.id),
    ]);
    return { reviewed_today: reviewed.length, due: due.length, total };
  },
});

/** GET /api/review/stats: exact counts. No screen calls it; it reads the due and today ranges whole. */
export const stats = userQuery({
  args: { now: v.string(), today_start: v.string() },
  handler: async (ctx, { now, today_start }) => {
    const [due, reviewed, best, total] = await Promise.all([
      dueRange(ctx, ctx.user.id, now).collect(),
      reviewedSince(ctx, ctx.user.id, today_start).collect(),
      ctx.db
        .query('review_schedule')
        .withIndex('by_user_streak', (q) => q.eq('user_id', ctx.user.id))
        .order('desc')
        .first(),
      storedTotal(ctx, ctx.user.id),
    ]);
    return {
      total_due: due.length,
      completed_today: reviewed.length,
      current_streak: best?.streak ?? 0,
      total_cards: total,
    };
  },
});

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

/** GET /api/review/due. */
export const due = userQuery({
  args: countsArgs,
  handler: async (ctx, { now, today_start, cap: asked }) => {
    const cap = bounded(asked);
    const reviewed = (await reviewedSince(ctx, ctx.user.id, today_start).take(cap)).length;
    // The route keeps (cap - reviewed) * 3 of each kind: what it trimmed the lists to.
    const limit = Math.max(0, cap - reviewed) * 3;
    const joined = await joinedInDueOrder(ctx, dueRange(ctx, ctx.user.id, now), limit, limit);
    return { reviewed_today: reviewed, ...joined };
  },
});

/** GET /api/review/quick. */
export const quick = userQuery({
  args: { question_limit: v.number(), card_limit: v.number() },
  handler: async (ctx, { question_limit, card_limit }) => {
    const progress = await progressOf(ctx, ctx.user.id);
    // `.gte('level', '1')` on the mastery_level enum ('0' to '4').
    const unlocked = progress.filter((p) => p.level >= '1').map((p) => p.concept_id);
    const all = ctx.db.query('review_schedule').withIndex('by_user_due', (q) => q.eq('user_id', ctx.user.id));
    const joined = await joinedInDueOrder(ctx, all, bounded(question_limit), bounded(card_limit));
    return { unlocked_concept_ids: unlocked, ...joined };
  },
});

const PHASE_ORDER = new Map<string, number>(studyPhaseValues.map((phase, i) => [phase, i]));

/**
 * GET /api/review/deck: every concept the user may read (the curriculum's and
 * the user's own, model/concepts.ts), the user's levels, and the concept and
 * due date of every enrolled item.
 */
export const deck = userQuery({
  args: {},
  handler: async (ctx) => {
    const [concepts, progress, schedule] = await Promise.all([
      visibleConcepts(ctx, ctx.user.id, 'creation'),
      progressOf(ctx, ctx.user.id),
      ctx.db
        .query('review_schedule')
        .withIndex('by_user_due', (q) => q.eq('user_id', ctx.user.id))
        .collect(),
    ]);

    // `.order('phase')` was the order of the study_phase enum, not of the text.
    const ordered = concepts
      .map((c) => ({ id: c.id, name: c.name, phase: c.phase }))
      .sort((a, b) => (PHASE_ORDER.get(a.phase) ?? 0) - (PHASE_ORDER.get(b.phase) ?? 0));

    const conceptOf = new Map<string, Promise<string | null>>();
    const lookup = (table: 'question_bank' | 'concept_cards', id: string) => {
      const key = `${table}:${id}`;
      let found = conceptOf.get(key);
      if (!found) {
        found = getRow(ctx, table, id).then((doc) => doc?.concept_id ?? null);
        conceptOf.set(key, found);
      }
      return found;
    };

    // Questions first, then cards, as the two queries were read; a missing item drops its row (`!inner`).
    const items: { concept_id: string; next_review_at: string }[] = [];
    for (const kind of ['question', 'card'] as const) {
      for (const row of schedule) {
        const id = kind === 'question' ? row.question_id : row.card_id;
        if (id === null) continue;
        const concept_id = await lookup(kind === 'question' ? 'question_bank' : 'concept_cards', id);
        if (concept_id !== null) items.push({ concept_id, next_review_at: row.next_review_at });
      }
    }

    return {
      concepts: ordered,
      levels: progress.map((p) => ({ concept_id: p.concept_id, level: p.level })),
      items,
    };
  },
});

// ---------------------------------------------------------------------------
// Questions outside the schedule
// ---------------------------------------------------------------------------

/** GET /api/review/random. */
export const random = userQuery({
  args: {
    concept_ids: v.union(v.array(v.string()), v.null()),
    section_id: nullable(v.string()),
    exclude_id: nullable(v.string()),
    pick: v.number(),
  },
  handler: async (ctx, { concept_ids, section_id, exclude_id, pick }) => {
    if (concept_ids) assertFew(concept_ids, 'concept ids');
    const ids = new Set(concept_ids ?? (await progressOf(ctx, ctx.user.id)).map((p) => p.concept_id));
    if (ids.size === 0) return { kind: 'no_concepts' as const };

    const keep = (q: Doc<'question_bank'>) => q.is_active && ids.has(q.concept_id) && q.id !== exclude_id;

    // The section's questions first, then the concepts'.
    let candidates = section_id
      ? (
          await ctx.db
            .query('question_bank')
            .withIndex('by_section', (q) => q.eq('resource_section_id', section_id))
            .collect()
        ).filter(keep)
      : [];
    if (candidates.length === 0) {
      candidates = [];
      for (const concept_id of ids) {
        const active = await ctx.db
          .query('question_bank')
          .withIndex('by_concept_active', (q) => q.eq('concept_id', concept_id).eq('is_active', true))
          .collect();
        candidates.push(...active.filter(keep));
      }
    }
    if (candidates.length === 0) return { kind: 'no_question' as const };

    const index = Math.min(candidates.length - 1, Math.max(0, Math.floor(pick * candidates.length)));
    return { kind: 'question' as const, question: await questionWithName(candidates[index], conceptNames(ctx)) };
  },
});

/** GET /api/review/by-resource. */
export const byResource = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    // Someone else's private course reads as one with nothing in it, as RLS on resource_sections read it.
    const resource = await getRow(ctx, 'resources', resource_id);
    if (!resource || !canReadResource(resource, ctx.user)) return { sections: [], questions: [] };
    const sections = await ctx.db
      .query('resource_sections')
      .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
      .collect();
    // `.order('concept_id').order('difficulty')`
    const conceptIds = [...new Set(sections.map((s) => s.concept_id))].sort();
    const nameOf = conceptNames(ctx);
    const questions: NamedQuestion[] = [];
    for (const concept_id of conceptIds) {
      const active = await ctx.db
        .query('question_bank')
        .withIndex('by_concept_active', (q) => q.eq('concept_id', concept_id).eq('is_active', true))
        .collect();
      for (const question of active) questions.push(await questionWithName(question, nameOf));
    }
    return { sections: sections.map((s) => ({ id: s.id, concept_id: s.concept_id })), questions };
  },
});

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** POST /api/review/enroll: the active cards of every concept the user has at level 1 or more. */
export const enroll = userMutation({
  args: {},
  handler: async (ctx) => {
    const progress = await progressOf(ctx, ctx.user.id);
    const unlocked = progress.filter((p) => Number(p.level) >= 1).map((p) => p.concept_id);
    const cardIds: string[] = [];
    for (const concept_id of unlocked) cardIds.push(...(await activeCardIds(ctx, concept_id)));
    const enrolled = cardIds.length > 0 ? await enrollCards(ctx, ctx.user.id, cardIds) : 0;
    return { unlocked_concepts: unlocked.length, active_cards: cardIds.length, enrolled };
  },
});

/** The question being answered (active or not), its concept's name and phase, and the user's row for it. */
export const questionForSubmit = userQuery({
  args: { question_id: v.string() },
  handler: async (ctx, { question_id }) => {
    const [question, schedule] = await Promise.all([
      getRow(ctx, 'question_bank', question_id),
      ownSchedule(ctx, ctx.user.id, 'question', question_id),
    ]);
    const concept = question ? await getRow(ctx, 'concepts', question.concept_id) : null;
    return {
      question: question
        ? { ...toRow(question), concept_name: concept?.name || question.concept_id, concept_phase: concept?.phase ?? null }
        : null,
      schedule: schedule ? toRow(schedule) : null,
    };
  },
});

/** The concept card being answered and the user's row for it. */
export const cardForSubmit = userQuery({
  args: { card_id: v.string() },
  handler: async (ctx, { card_id }) => {
    const [card, schedule] = await Promise.all([
      getRow(ctx, 'concept_cards', card_id),
      ownSchedule(ctx, ctx.user.id, 'card', card_id),
    ]);
    return { card: card ? toRow(card) : null, schedule: schedule ? toRow(schedule) : null };
  },
});

/** The user's schedule row for one item. */
export const scheduleOf = userQuery({
  args: { item_type: itemType, item_id: v.string() },
  handler: async (ctx, { item_type, item_id }) => {
    const schedule = await ownSchedule(ctx, ctx.user.id, item_type, item_id);
    return schedule ? toRow(schedule) : null;
  },
});

const f = reviewScheduleFields;
/** The columns a review writes: what nextSchedule() computes (src/lib/review/apply-schedule.ts). */
const scheduleColumns = v.object({
  ease_factor: f.ease_factor,
  interval_days: f.interval_days,
  repetition_count: f.repetition_count,
  streak: f.streak,
  correct_count: f.correct_count,
  incorrect_count: f.incorrect_count,
  fsrs_stability: f.fsrs_stability,
  fsrs_difficulty: f.fsrs_difficulty,
  fsrs_state: f.fsrs_state,
  fsrs_reps: f.fsrs_reps,
  fsrs_lapses: f.fsrs_lapses,
  fsrs_last_review: f.fsrs_last_review,
  next_review_at: f.next_review_at,
  last_reviewed_at: f.last_reviewed_at,
  last_rating: f.last_rating,
  confidence_level: v.optional(f.confidence_level),
});

/**
 * Store a graded review, all or nothing: the user's schedule row for the item
 * (the upsert on (user_id, item) of the Supabase version; a new row moves
 * review_stats), the XP for a right answer, and the micro-test step of the
 * concept (src/lib/mastery.ts `canAdvanceFromMicroTests`: below level 1 and at
 * least MICRO_TEST_THRESHOLD of the concept's questions answered right, this
 * one included), which sets level 1, enrolls the concept's active cards and
 * awards the mastery XP.
 *
 * What the caller decides and what it does not. The FSRS columns come from
 * Next (see the file comment), but the counters may only move one review:
 * `repetition_count` up by one and exactly one of `correct_count` and
 * `incorrect_count` up by one; anything else is `invalid`. A right answer is
 * the one that moved `correct_count`. The server decides the rest:
 *
 *   - the XP amount and source come from the item (XP_REWARDS: an open
 *     question pays REVIEW_CORRECT_OPEN, any other item REVIEW_CORRECT), and
 *     an item pays at most once per UTC day;
 *   - the micro-test step runs on every right answer to a question, with the
 *     threshold and the mastery XP as constants.
 *
 * What it cannot check: whether the answer was right. The grade of an open
 * question comes from a model call in Next, a card's from the learner's own
 * rating, and an MC/TF question's correct answer is readable by its learner
 * (`questionForSubmit`). So a user calling this directly can claim right
 * answers; the cap is one paid review per item per day and one counter step
 * per call, so three distinct questions of a concept are still needed for
 * the micro-test level.
 */
export const applyResult = userMutation({
  args: {
    item_type: itemType,
    item_id: v.string(),
    columns: scheduleColumns,
  },
  handler: async (ctx, { item_type, item_id, columns }) => {
    const user_id = ctx.user.id;
    // The item must exist (the foreign key did this); the concept comes from it, never from the caller.
    const question = item_type === 'question' ? await requireRow(ctx, 'question_bank', item_id) : null;
    const item = question ?? (await requireRow(ctx, 'concept_cards', item_id));

    const existing = await ownSchedule(ctx, user_id, item_type, item_id);
    const before = {
      repetition_count: existing?.repetition_count ?? 0,
      correct_count: existing?.correct_count ?? 0,
      incorrect_count: existing?.incorrect_count ?? 0,
    };
    if (columns.repetition_count !== before.repetition_count + 1) fail('invalid', 'a review moves repetition_count by one');
    const right = columns.correct_count === before.correct_count + 1 && columns.incorrect_count === before.incorrect_count;
    const wrong = columns.correct_count === before.correct_count && columns.incorrect_count === before.incorrect_count + 1;
    if (!right && !wrong) fail('invalid', 'a review moves exactly one of correct_count and incorrect_count by one');

    if (existing) {
      // Found through the user's own index; assertOwner states the rule (UPDATE: auth.uid() = user_id).
      await patchRow(ctx, 'review_schedule', assertOwner(existing, ctx.user), columns);
    } else {
      // INSERT: CHECK auth.uid() = user_id. The user_id comes from the session.
      await ownInsert(ctx, 'review_schedule', ctx.user, {
        ...columns,
        ...(item_type === 'question' ? { question_id: item_id } : { card_id: item_id }),
      });
      await adjustReviewStats(ctx, user_id, item_type === 'question' ? { questions: 1 } : { cards: 1 });
    }

    let xpResult: XpResult | null = null;
    if (right) {
      // The route's rule: MC and TF questions and cards pay REVIEW_CORRECT, open questions REVIEW_CORRECT_OPEN.
      const format = question ? question.format || 'open' : null;
      const open = format !== null && format !== 'mc' && format !== 'tf';
      const source = open ? 'review_correct_open' : 'review_correct';
      if (!(await awardedSince(ctx, user_id, source, item_id, startOfTodayUtc()))) {
        xpResult = await awardXp(ctx, user_id, open ? XP_REWARDS.REVIEW_CORRECT_OPEN : XP_REWARDS.REVIEW_CORRECT, source, item_id);
      }
    }

    let masteryAdvanced = false;
    if (right && question) {
      const concept_id = item.concept_id;
      const conceptQuestions = await ctx.db
        .query('question_bank')
        .withIndex('by_concept_active', (q) => q.eq('concept_id', concept_id))
        .take(MAX_CONCEPT_QUESTIONS);
      let answeredRight = 0;
      for (const conceptQuestion of conceptQuestions) {
        const row = await ownSchedule(ctx, user_id, 'question', conceptQuestion.id);
        if (row && row.correct_count >= 1) answeredRight++;
        if (answeredRight >= MICRO_TEST_THRESHOLD) break;
      }
      const level = Number((await conceptProgressOf(ctx, user_id, concept_id))?.level ?? '0');
      if (level < 1 && answeredRight >= MICRO_TEST_THRESHOLD) {
        await setConceptLevel(ctx, user_id, concept_id, '1', { type: 'micro_test', id: item_id });
        await enrollCards(ctx, user_id, await activeCardIds(ctx, concept_id));
        await awardXp(ctx, user_id, XP_REWARDS.MASTERY_ADVANCE, 'mastery_advance', concept_id);
        masteryAdvanced = true;
      }
    }

    return { mastery_advanced: masteryAdvanced, xp: xpResult };
  },
});

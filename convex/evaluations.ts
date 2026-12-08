/**
 * The "evaluations" domain (plan 5.3, front D): an evaluation, its questions
 * and their responses, and the one mutation that saves a finished evaluation
 * with everything that follows from it (mastery, review enrollment, profile,
 * XP, consumption log).
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md):
 *   evaluations           family A: read only when `user_id` = ctx.user.id,
 *                         inserted with `ownInsert`; no update or delete
 *                         function (the app never needed one).
 *   evaluation_questions  family B: read only under an evaluation of ctx.user
 *   evaluation_responses  (`ownsParent`), inserted only under the evaluation
 *                         this same mutation created for ctx.user.
 *   resources             family D: the embedded resource is null when the user
 *                         may not read it (what PostgREST's embed did under RLS).
 *   concept_progress,     family A, written through convex/model/mastery.ts and
 *   mastery_history,      convex/model/review.ts with ctx.user.id only.
 *   review_schedule
 *
 * The rules that decide a level (src/lib/mastery.ts) stay in src/lib, where
 * every caller reads them (convex/ cannot import that file: its `@/` imports
 * do not resolve under convex/tsconfig.json). The server computes the changes
 * from the levels `saveContext` returned, and `save` applies each change only
 * if the stored level is still the one it started from and the change moves
 * one step up: the conditional update projects/update-status already did.
 */

import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { assertCanReadResource, canReadResource, ownInsert, ownRow, ownsParent, type SessionUser } from './lib/access';
import { fail } from './lib/errors';
import { userMutation, userQuery } from './lib/functions';
import { getRow, insertRow, nowIso, patchRow, toRow } from './lib/rows';
import { log as logConsumption } from './model/consumption';
import { conceptProgressOf, setConceptLevel, type MasteryLevel } from './model/mastery';
import { enrollQuestions } from './model/review';
import { awardXp, startOfTodayUtc, type XpResult } from './model/xp';
import { evaluationType, masteryLevel, masteryTriggerType } from './tables/validators';
import { LEVEL_1_SCORE, LEVEL_3_SCORE, XP_REWARDS } from '../src/lib/constants';
import { assertFew, bounded, MAX_ITEMS } from './lib/limits';

type ReadCtx = Pick<QueryCtx, 'db'>;
type WriteCtx = Pick<MutationCtx, 'db'>;

/** The score from which an evaluation earns the high-score XP. */
const HIGH_SCORE = 80;
/** The question types whose answers can move a concept to level 3 (src/lib/mastery.ts LEVEL_3_QUESTION_TYPES). */
const LEVEL_3_TYPES: ReadonlySet<string> = new Set(['tradeoff', 'error_detection']);

/** A score as the app reads it: a number from 0 to 100. */
function clampScore(score: number): number {
  return Number.isFinite(score) ? Math.min(100, Math.max(0, score)) : 0;
}

/**
 * Whether one of the saved answers backs this change, by the rules of
 * src/lib/mastery.ts `computeNewLevelFromEvaluation`: level 1 needs an answer
 * about the concept scoring LEVEL_1_SCORE or more, level 3 a tradeoff or
 * error-detection answer scoring LEVEL_3_SCORE or more, and the change's score
 * is that answer's. An evaluation never moves a concept to 2 (a project does)
 * or 4 (a teach session does).
 */
function backedByAnswer(
  change: { concept_id: string; to: MasteryLevel; score: number },
  questions: readonly QuestionInput[],
): boolean {
  return questions.some((q) => {
    if (q.concept_id !== change.concept_id || !q.response || q.response.score !== change.score) return false;
    if (change.to === '1') return q.response.score >= LEVEL_1_SCORE;
    if (change.to === '3') return LEVEL_3_TYPES.has(q.type) && q.response.score >= LEVEL_3_SCORE;
    return false;
  });
}

// ============================================================================
// Reads
// ============================================================================

/**
 * The user's stored level of a concept, '0' if they never touched it. A read
 * by the `user_id` index (family A); convex/model/mastery.ts has the same read
 * typed for mutations only.
 */
export async function storedLevel(ctx: ReadCtx, user_id: string, concept_id: string): Promise<MasteryLevel> {
  const progress = await ctx.db
    .query('concept_progress')
    .withIndex('by_user_concept', (q) => q.eq('user_id', user_id).eq('concept_id', concept_id))
    .unique();
  return progress?.level ?? '0';
}

/** The resource an evaluation embeds, or null when the user may not read it. */
async function embeddedResource(ctx: ReadCtx, resource_id: string, user: SessionUser) {
  const resource = await getRow(ctx, 'resources', resource_id);
  if (!resource || !canReadResource(resource, user)) return null;
  return { id: resource.id, title: resource.title, type: resource.type, author: resource.author };
}

/** An evaluation's questions, ordered by id as `.order('id')` read them. */
async function questionsOf(ctx: ReadCtx, evaluation_id: string): Promise<Doc<'evaluation_questions'>[]> {
  return await ctx.db
    .query('evaluation_questions')
    .withIndex('by_evaluation', (q) => q.eq('evaluation_id', evaluation_id))
    .collect();
}

/**
 * One evaluation of the user with its resource and its questions, each with
 * the concept name resolved and its last response. Null when it does not
 * exist or is someone else's (as with RLS, the two look the same).
 */
export const get = userQuery({
  args: { evaluation_id: v.string() },
  handler: async (ctx, { evaluation_id }) => {
    const found = await getRow(ctx, 'evaluations', evaluation_id);
    if (!found || found.user_id !== ctx.user.id) return null;
    // Family B: the children are read only under a parent of the user.
    const evaluation = await ownsParent(ctx, 'evaluations', found.id, ctx.user);

    const names = new Map<string, string | null>();
    const questions = [];
    for (const question of await questionsOf(ctx, evaluation.id)) {
      if (!names.has(question.concept_id)) {
        names.set(question.concept_id, (await getRow(ctx, 'concepts', question.concept_id))?.name ?? null);
      }
      const responses = await ctx.db
        .query('evaluation_responses')
        .withIndex('by_question', (q) => q.eq('question_id', question.id))
        .collect();
      const last = responses.at(-1);
      questions.push({
        id: question.id,
        type: question.type,
        question: question.question,
        concept_id: question.concept_id,
        concept_name: names.get(question.concept_id) ?? null,
        response: last ? toRow(last) : null,
      });
    }

    return {
      evaluation: toRow(evaluation),
      resource: await embeddedResource(ctx, evaluation.resource_id, ctx.user),
      questions,
    };
  },
});

/**
 * The user's completed evaluations, newest completion first, one page of
 * them, with the total for the pagination and each one's question count.
 */
export const history = userQuery({
  args: { resource_id: v.optional(v.string()), limit: v.number(), offset: v.number() },
  handler: async (ctx, { resource_id, limit, offset }) => {
    // A user has a handful of evaluations (13 rows in production on
    // 2026-12-07): the whole set is read to count it, as `count: 'exact'` did.
    const completed = resource_id
      ? (
          await ctx.db
            .query('evaluations')
            .withIndex('by_user_resource', (q) => q.eq('user_id', ctx.user.id).eq('resource_id', resource_id))
            .collect()
        ).filter((e) => e.status === 'completed')
      : await ctx.db
          .query('evaluations')
          .withIndex('by_user_status_completed', (q) => q.eq('user_id', ctx.user.id).eq('status', 'completed'))
          .collect();

    // completed_at descending; a descending order in Postgres puts nulls first.
    completed.sort((a, b) => {
      if (a.completed_at === b.completed_at) return 0;
      if (a.completed_at === null) return -1;
      if (b.completed_at === null) return 1;
      return a.completed_at < b.completed_at ? 1 : -1;
    });

    const start = Math.max(0, offset);
    const evaluations = [];
    for (const evaluation of completed.slice(start, start + bounded(limit))) {
      const resource = await embeddedResource(ctx, evaluation.resource_id, ctx.user);
      evaluations.push({
        evaluation: toRow(evaluation),
        resource: resource && { id: resource.id, title: resource.title, type: resource.type },
        question_count: (await questionsOf(ctx, evaluation.id)).length,
      });
    }
    return { evaluations, total: completed.length };
  },
});

/**
 * What saving an evaluation needs to know first: the resource's concepts by
 * name (to resolve a concept the model only named) and the user's current
 * level of those concepts and of any other concept the questions name.
 */
export const saveContext = userQuery({
  args: { resource_id: v.string(), concept_ids: v.array(v.string()) },
  handler: async (ctx, { resource_id, concept_ids }) => {
    assertFew(concept_ids, 'concept ids');
    // A resource the user may not read is not found (its concepts are its owner's).
    assertCanReadResource(await getRow(ctx, 'resources', resource_id), ctx.user);
    const links = await ctx.db
      .query('resource_concepts')
      .withIndex('by_resource', (q) => q.eq('resource_id', resource_id))
      .collect();

    const concepts: { id: string; name: string }[] = [];
    for (const link of links) {
      const concept = await getRow(ctx, 'concepts', link.concept_id);
      if (concept) concepts.push({ id: concept.id, name: concept.name });
    }

    const levels: Record<string, MasteryLevel> = {};
    for (const concept_id of new Set([...concepts.map((c) => c.id), ...concept_ids])) {
      levels[concept_id] = await storedLevel(ctx, ctx.user.id, concept_id);
    }
    return { concepts, levels };
  },
});

// ============================================================================
// Writes
// ============================================================================

const questionInput = v.object({
  concept_id: v.string(),
  type: evaluationType,
  question: v.string(),
  response: v.optional(
    v.object({
      user_answer: v.string(),
      is_correct: v.boolean(),
      score: v.number(),
      feedback: v.string(),
    }),
  ),
});

interface QuestionInput {
  concept_id: string;
  type: Doc<'evaluation_questions'>['type'];
  question: string;
  response?: { user_answer: string; is_correct: boolean; score: number; feedback: string };
}

interface EvaluationInput {
  resource_id: string;
  overall_score: number;
  predicted_score: number | null;
  prompt_version: string;
  eval_method?: string;
  voice_session_id?: string | null;
}

/** The evaluation row for ctx.user, then its questions and responses under it. */
async function insertEvaluation(
  ctx: WriteCtx,
  user: SessionUser,
  input: EvaluationInput,
  questions: readonly QuestionInput[],
): Promise<Doc<'evaluations'>> {
  const evaluation = await ownInsert(ctx, 'evaluations', user, {
    resource_id: input.resource_id,
    status: 'completed',
    overall_score: input.overall_score,
    predicted_score: input.predicted_score,
    prompt_version: input.prompt_version,
    completed_at: nowIso(),
    // Absent: the column default ('text', null), as the insert that omitted them.
    ...(input.eval_method !== undefined ? { eval_method: input.eval_method } : {}),
    ...(input.voice_session_id !== undefined ? { voice_session_id: input.voice_session_id } : {}),
  });

  for (const q of questions) {
    const question = await insertRow(ctx, 'evaluation_questions', {
      evaluation_id: evaluation.id,
      concept_id: q.concept_id,
      type: q.type,
      question: q.question,
    });
    if (q.response) {
      await insertRow(ctx, 'evaluation_responses', { question_id: question.id, ...q.response });
    }
  }
  return evaluation;
}

/** Whether a change starts at the level stored now and moves one step up (levels are progressive). */
function isNextStep(stored: MasteryLevel, from: MasteryLevel, to: MasteryLevel): boolean {
  return stored === from && Number(to) === Number(from) + 1;
}

/**
 * Save a finished evaluation, all or nothing: the evaluation, its questions
 * and responses, the mastery changes (with their history and, on reaching
 * level 1, the concept's question-bank questions enrolled in review), the
 * XP, the profile's evaluation count and the consumption log entry.
 *
 * `mastery` holds the changes in the order the questions produced them; one
 * whose starting level is no longer the stored one is skipped and left out of
 * `applied`. `touch` holds concepts evaluated without leaving level 0: their
 * progress row is created at level 0, or gets its evaluation time.
 *
 * What the server checks and what it cannot. The answers' scores come from a
 * model call in Next, so a user calling this directly can claim any score;
 * the server bounds what a claim can buy:
 *   - every score is clamped to 0..100, and the overall score cannot exceed
 *     the best answer's;
 *   - a mastery change must be backed by a saved answer that meets the rule
 *     (`backedByAnswer`), or the call is `invalid`; `touch` names only
 *     concepts of the saved questions;
 *   - the XP amounts are XP_REWARDS constants, and an evaluation pays them
 *     only if it is the user's first completed evaluation of that resource
 *     that UTC day. Later ones are stored and move mastery, but pay nothing.
 */
export const save = userMutation({
  args: {
    resource_id: v.string(),
    overall_score: v.number(),
    predicted_score: v.union(v.number(), v.null()),
    prompt_version: v.string(),
    eval_method: v.union(v.literal('text'), v.literal('voice')),
    voice_session_id: v.union(v.string(), v.null()),
    trigger_type: masteryTriggerType,
    questions: v.array(questionInput),
    mastery: v.array(v.object({ concept_id: v.string(), from: masteryLevel, to: masteryLevel, score: v.number() })),
    touch: v.array(v.string()),
  },
  handler: async (ctx, args): Promise<{ evaluation_id: string; applied: string[]; xp: XpResult | null }> => {
    const user = ctx.user;
    assertFew(args.questions, 'questions', MAX_ITEMS);
    assertFew(args.mastery, 'mastery changes', MAX_ITEMS);
    assertFew(args.touch, 'touched concepts', MAX_ITEMS);
    // An evaluation is of a resource the user may read (the foreign key, plus the read rule).
    assertCanReadResource(await getRow(ctx, 'resources', args.resource_id), user);
    // The voice session the evaluation came from must be the user's (family A): someone else's does not exist.
    if (args.voice_session_id !== null) await ownRow(ctx, 'voice_sessions', args.voice_session_id, user);

    const questions = args.questions.map((q) =>
      q.response ? { ...q, response: { ...q.response, score: clampScore(q.response.score) } } : q,
    );
    const mastery = args.mastery.map((change) => ({ ...change, score: clampScore(change.score) }));
    for (const change of mastery) {
      if (!backedByAnswer(change, questions)) fail('invalid', `no saved answer backs ${change.concept_id} ${change.from}→${change.to}`);
    }
    const evaluated = new Set(questions.map((q) => q.concept_id));
    if (args.touch.some((concept_id) => !evaluated.has(concept_id))) fail('invalid', 'touch names a concept no question evaluates');
    const best = Math.max(-1, ...questions.map((q) => q.response?.score ?? -1));
    const overall = Math.round(best < 0 ? clampScore(args.overall_score) : Math.min(clampScore(args.overall_score), best));

    // Pays only the first completed evaluation of this resource today (checked before this one is stored).
    const today = startOfTodayUtc();
    const earlierToday = await ctx.db
      .query('evaluations')
      .withIndex('by_user_resource', (q) =>
        q.eq('user_id', user.id).eq('resource_id', args.resource_id).gte('created_at', today),
      )
      .filter((q) => q.eq(q.field('status'), 'completed'))
      .first();

    const evaluation = await insertEvaluation(
      ctx,
      user,
      {
        resource_id: args.resource_id,
        overall_score: overall,
        predicted_score: args.predicted_score,
        prompt_version: args.prompt_version,
        eval_method: args.eval_method,
        voice_session_id: args.voice_session_id,
      },
      questions,
    );

    const now = nowIso();
    const applied: string[] = [];
    for (const change of mastery) {
      const stored = (await conceptProgressOf(ctx, user.id, change.concept_id))?.level ?? '0';
      if (!isNextStep(stored, change.from, change.to)) continue;
      await setConceptLevel(
        ctx,
        user.id,
        change.concept_id,
        change.to,
        { type: args.trigger_type, id: evaluation.id },
        {
          last_evaluated_at: now,
          ...(change.to === '1' ? { level_1_score: change.score } : {}),
          ...(change.to === '3' ? { level_3_score: change.score } : {}),
        },
      );
      applied.push(change.concept_id);

      // Reaching level 1 puts the concept's active question-bank questions in review.
      if (change.from === '0') {
        const bank = await ctx.db
          .query('question_bank')
          .withIndex('by_concept_active', (q) => q.eq('concept_id', change.concept_id).eq('is_active', true))
          .collect();
        await enrollQuestions(ctx, user.id, bank.map((question) => question.id));
      }
    }

    for (const concept_id of new Set(args.touch)) {
      const progress = await conceptProgressOf(ctx, user.id, concept_id);
      if (!progress) {
        await insertRow(ctx, 'concept_progress', { user_id: user.id, concept_id, level: '0', last_evaluated_at: now });
      } else if (progress.level === '0') {
        await patchRow(ctx, 'concept_progress', progress, { last_evaluated_at: now });
      }
    }

    // XP before the profile count: awardXp reads last_active_at for the streak, then sets it.
    let xp: XpResult | null = null;
    if (!earlierToday) {
      const reward = args.eval_method === 'voice' ? XP_REWARDS.VOICE_EVAL_COMPLETE : XP_REWARDS.EVALUATION_COMPLETE;
      xp = await awardXp(ctx, user.id, reward, 'evaluation_complete', evaluation.id);
      if (overall >= HIGH_SCORE) {
        await awardXp(ctx, user.id, XP_REWARDS.EVALUATION_HIGH_SCORE, 'evaluation_high_score', evaluation.id);
      }
    }

    // The count is every evaluation of the user, recounted: retry-save does not move it.
    const profile = await getRow(ctx, 'user_profiles', user.id);
    if (profile) {
      const all = await ctx.db
        .query('evaluations')
        .withIndex('by_user_resource', (q) => q.eq('user_id', user.id))
        .collect();
      await patchRow(ctx, 'user_profiles', profile, { total_evaluations: all.length });
    }

    await logConsumption(ctx, user.id, {
      resource_id: args.resource_id,
      event_type: 'evaluated',
      metadata: { score: overall, evalMethod: args.eval_method, evaluationId: evaluation.id },
    });

    return { evaluation_id: evaluation.id, applied, xp };
  },
});

/**
 * The emergency save of /api/evaluate/retry-save: the evaluation with the
 * questions and responses the client still holds, and nothing that follows
 * from it (no mastery, no XP, no count), as it was.
 */
export const record = userMutation({
  args: {
    resource_id: v.string(),
    overall_score: v.number(),
    predicted_score: v.union(v.number(), v.null()),
    prompt_version: v.string(),
    questions: v.array(questionInput),
  },
  handler: async (ctx, args) => {
    assertFew(args.questions, 'questions', MAX_ITEMS);
    assertCanReadResource(await getRow(ctx, 'resources', args.resource_id), ctx.user);
    const evaluation = await insertEvaluation(ctx, ctx.user, args, args.questions);
    return { evaluation_id: evaluation.id };
  },
});

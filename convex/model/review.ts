/**
 * Enrolling items in spaced repetition: `review_schedule` rows and the stored
 * totals of `review_stats` (plan 3.6.6), in the same mutation.
 *
 * Shared file: the signatures are fixed after phase 0 (plan 3.7).
 */

import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { insertRow, nowIso, patchRow } from '../lib/rows';

type Ctx = Pick<MutationCtx, 'db'>;

export async function reviewStatsOf(ctx: Ctx, user_id: string): Promise<Doc<'review_stats'> | null> {
  return await ctx.db
    .query('review_stats')
    .withIndex('by_user', (q) => q.eq('user_id', user_id))
    .unique();
}

/**
 * Move the stored totals by a difference. Every mutation that inserts or
 * deletes review_schedule rows calls this with what it did.
 */
export async function adjustReviewStats(
  ctx: Ctx,
  user_id: string,
  delta: { cards?: number; questions?: number },
): Promise<Doc<'review_stats'>> {
  const cards = delta.cards ?? 0;
  const questions = delta.questions ?? 0;
  const stats = await reviewStatsOf(ctx, user_id);
  if (!stats) {
    return await insertRow(ctx, 'review_stats', { user_id, cards, questions, total: cards + questions });
  }
  return await patchRow(ctx, 'review_stats', stats, {
    cards: stats.cards + cards,
    questions: stats.questions + questions,
    total: stats.total + cards + questions,
    updated_at: nowIso(),
  });
}

async function enroll(
  ctx: Ctx,
  user_id: string,
  ids: readonly string[],
  kind: 'card' | 'question',
): Promise<number> {
  let enrolled = 0;
  for (const id of new Set(ids)) {
    const existing =
      kind === 'card'
        ? await ctx.db
            .query('review_schedule')
            .withIndex('by_user_card', (q) => q.eq('user_id', user_id).eq('card_id', id))
            .first()
        : await ctx.db
            .query('review_schedule')
            .withIndex('by_user_question', (q) => q.eq('user_id', user_id).eq('question_id', id))
            .first();
    if (existing) continue;
    // A new item is due now and in FSRS state 0 (new): the column defaults.
    await insertRow(ctx, 'review_schedule', {
      user_id,
      ...(kind === 'card' ? { card_id: id } : { question_id: id }),
    });
    enrolled++;
  }
  if (enrolled > 0) {
    await adjustReviewStats(ctx, user_id, kind === 'card' ? { cards: enrolled } : { questions: enrolled });
  }
  return enrolled;
}

/**
 * Enroll concept cards for a user. A card already enrolled is left as it is
 * (its progress survives), so calling it twice enrolls nothing the second time.
 * Returns how many were enrolled.
 */
export async function enrollCards(ctx: Ctx, user_id: string, card_ids: readonly string[]): Promise<number> {
  return await enroll(ctx, user_id, card_ids, 'card');
}

/** The same for question_bank questions (src/lib/evaluate/save-results.ts). */
export async function enrollQuestions(
  ctx: Ctx,
  user_id: string,
  question_ids: readonly string[],
): Promise<number> {
  return await enroll(ctx, user_id, question_ids, 'question');
}

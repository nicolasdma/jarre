/**
 * The "review" adapter: the port of ../ports/review.ts on the functions of
 * convex/review.ts. Every method runs as the signed-in user. Field names of
 * the port are camelCase; the rows keep their stored names.
 */

import { api } from '../../../convex/_generated/api';
import type { ReviewPort } from '../ports/review';
import type { AdapterContext } from './client';

export function reviewAdapter({ user }: AdapterContext): ReviewPort {
  return {
    headerCounts: async ({ now, todayStart, cap }) => {
      const r = await user.query(api.review.headerCounts, { now, today_start: todayStart, cap });
      return { reviewedToday: r.reviewed_today, due: r.due };
    },
    sessionCounts: async ({ now, todayStart, cap }) => {
      const r = await user.query(api.review.sessionCounts, { now, today_start: todayStart, cap });
      return { reviewedToday: r.reviewed_today, due: r.due, total: r.total };
    },
    stats: async ({ now, todayStart }) => {
      const r = await user.query(api.review.stats, { now, today_start: todayStart });
      return {
        totalDue: r.total_due,
        completedToday: r.completed_today,
        currentStreak: r.current_streak,
        totalCards: r.total_cards,
      };
    },
    due: async ({ now, todayStart, cap }) => {
      const r = await user.query(api.review.due, { now, today_start: todayStart, cap });
      return { reviewedToday: r.reviewed_today, questions: r.questions, cards: r.cards };
    },
    quick: async ({ questionLimit, cardLimit }) => {
      const r = await user.query(api.review.quick, { question_limit: questionLimit, card_limit: cardLimit });
      return { unlockedConceptIds: r.unlocked_concept_ids, questions: r.questions, cards: r.cards };
    },
    deck: async () => {
      const r = await user.query(api.review.deck, {});
      return {
        concepts: r.concepts,
        levels: r.levels,
        items: r.items.map((i) => ({ conceptId: i.concept_id, nextReviewAt: i.next_review_at })),
      };
    },
    random: ({ conceptIds, sectionId, excludeId, pick }) =>
      user.query(api.review.random, {
        concept_ids: conceptIds,
        section_id: sectionId,
        exclude_id: excludeId,
        pick,
      }),
    byResource: (resourceId) => user.query(api.review.byResource, { resource_id: resourceId }),
    enroll: async () => {
      const r = await user.mutation(api.review.enroll, {});
      return { unlockedConcepts: r.unlocked_concepts, activeCards: r.active_cards, enrolled: r.enrolled };
    },
    questionForSubmit: (questionId) => user.query(api.review.questionForSubmit, { question_id: questionId }),
    cardForSubmit: (cardId) => user.query(api.review.cardForSubmit, { card_id: cardId }),
    scheduleOf: (itemType, itemId) => user.query(api.review.scheduleOf, { item_type: itemType, item_id: itemId }),
    applyResult: async ({ itemType, itemId, columns, xp, mastery }) => {
      const r = await user.mutation(api.review.applyResult, {
        item_type: itemType,
        item_id: itemId,
        columns,
        xp,
        mastery: mastery ? { threshold: mastery.threshold, xp_amount: mastery.xpAmount } : null,
      });
      return { masteryAdvanced: r.mastery_advanced, xp: r.xp };
    },
  };
}

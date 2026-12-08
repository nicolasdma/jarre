import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { REVIEW_SESSION_CAP } from '@/lib/constants';
import { createLogger } from '@/lib/logger';
import { mapQuestionToUnifiedCard, mapConceptCardToUnifiedCard } from '@/lib/review/map-review-cards';
import type { UnifiedReviewCard } from '@/types';

const log = createLogger('Review/Quick');

/**
 * GET /api/review/quick?count=10
 * Returns N random cards from unlocked concepts (mastery >= 1).
 * Weighted selection:
 * - 40% cards with worst retrievability (most need review)
 * - 30% cards that were never reviewed
 * - 30% random
 * Does NOT affect daily cap.
 */
export const GET = withAuth(async (request, { data }) => {
  try {
    const url = new URL(request.url);
    const count = Math.min(REVIEW_SESSION_CAP, Math.max(1, parseInt(url.searchParams.get('count') || '10', 10)));

    const questionSlots = Math.ceil(count / 2);
    const cardSlots = count - questionSlots;

    // One read: the unlocked concepts (level >= 1) and the first items of the
    // schedule in due order; the unlocked filter is applied below, in memory.
    const { unlockedConceptIds: unlockedIds, questions, cards } = await data.review.quick({
      questionLimit: questionSlots * 3,
      cardLimit: cardSlots * 3,
    });

    if (unlockedIds.length === 0) {
      return NextResponse.json({ cards: [], total: 0 });
    }

    // Map to UnifiedReviewCard using shared helpers
    const allCards: UnifiedReviewCard[] = [];

    for (const { schedule, question } of questions) {
      if (!unlockedIds.includes(question.concept_id)) continue;
      allCards.push(mapQuestionToUnifiedCard(schedule, question));
    }

    for (const { schedule, card } of cards) {
      if (!unlockedIds.includes(card.concept_id)) continue;
      allCards.push(mapConceptCardToUnifiedCard(schedule, card));
    }

    // Shuffle and take count
    const shuffled = allCards.sort(() => Math.random() - 0.5).slice(0, count);

    log.info(`Quick review: ${shuffled.length} cards for ${unlockedIds.length} unlocked concepts`);

    return NextResponse.json({ cards: shuffled, total: shuffled.length });
  } catch (error) {
    log.error('Unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Internal server error' },
      { status: 500 }
    );
  }
});

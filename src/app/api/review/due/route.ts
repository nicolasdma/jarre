import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { createLogger } from '@/lib/logger';
import { REVIEW_MAX_OPEN } from '@/lib/constants';
import { REVIEW_SESSION_CAP, todayStart } from '@/lib/review-scoring';
import { interleaveByConcept } from '@/lib/interleave';
import { mapQuestionToUnifiedCard, mapConceptCardToUnifiedCard } from '@/lib/review/map-review-cards';
import type { UnifiedReviewCard } from '@/types';

const log = createLogger('Review/Due');

/**
 * GET /api/review/due
 * Returns up to REVIEW_SESSION_CAP unified cards (question_bank + concept_cards) due for review.
 * Only includes cards for concepts with mastery_level >= 1.
 * Applies format mixing (max 3 open + rest deterministic) and concept interleaving.
 */
export const GET = withAuth(async (_request, { data }) => {
  try {
    // One read: the cards reviewed today (daily cap) and, for what the cap
    // leaves, the first (left × 3) due questions and cards in due order.
    let session;
    try {
      session = await data.review.due({ now: new Date().toISOString(), todayStart: todayStart(), cap: REVIEW_SESSION_CAP });
    } catch (error) {
      log.error('Error fetching due cards:', error);
      return NextResponse.json({ error: 'Failed to fetch due cards' }, { status: 500 });
    }
    const { reviewedToday, questions, cards: dueCards } = session;

    const dailyRemaining = Math.max(0, REVIEW_SESSION_CAP - reviewedToday);

    if (dailyRemaining === 0) {
      return NextResponse.json({ cards: [], total: 0 });
    }

    // This list never carried the FSRS state (the Supabase query did not
    // select it): fsrsState stays 0, as the client has always received it.
    const questionCards: UnifiedReviewCard[] = questions.map(({ schedule, question }) =>
      mapQuestionToUnifiedCard({ id: schedule.id, streak: schedule.streak, repetition_count: schedule.repetition_count }, question),
    );

    const conceptCardItems: UnifiedReviewCard[] = dueCards.map(({ schedule, card }) =>
      mapConceptCardToUnifiedCard({ id: schedule.id, streak: schedule.streak, repetition_count: schedule.repetition_count }, card),
    );

    const allCards = [...questionCards, ...conceptCardItems];

    // Apply format mixing: open questions are LLM-evaluated, rest are deterministic
    const openCards = allCards.filter(
      (c) => c.source === 'question' && c.format === 'open'
    );
    const closedCards = allCards.filter(
      (c) => c.source !== 'question' || c.format !== 'open'
    );

    const maxOpen = Math.min(REVIEW_MAX_OPEN, dailyRemaining);
    const selectedOpen = openCards.slice(0, maxOpen);
    const remainingSlots = dailyRemaining - selectedOpen.length;
    const selectedClosed = closedCards.slice(0, remainingSlots);

    // Backfill if not enough deterministic cards
    let mixed = [...selectedOpen, ...selectedClosed];
    if (mixed.length < dailyRemaining) {
      const additionalOpen = openCards.slice(maxOpen, maxOpen + (dailyRemaining - mixed.length));
      mixed = [...mixed, ...additionalOpen];
    }

    // Apply concept interleaving
    const cards = interleaveByConcept(mixed);

    return NextResponse.json({ cards, total: cards.length });
  } catch (error) {
    log.error('Unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Internal server error' },
      { status: 500 }
    );
  }
});

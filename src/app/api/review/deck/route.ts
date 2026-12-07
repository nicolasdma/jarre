import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { createLogger } from '@/lib/logger';
import { masteryLevelNumber } from '@/lib/review/map-review-cards';

const log = createLogger('Review/Deck');

interface DeckConcept {
  conceptId: string;
  conceptName: string;
  phase: string;
  masteryLevel: number;
  isUnlocked: boolean;
  totalCards: number;
  dueCards: number;
  nextDueAt: string | null;
}

/**
 * GET /api/review/deck
 * Returns deck overview: per-concept card counts, due status, and unlock state.
 */
export const GET = withAuth(async (_request, { data }) => {
  try {
    const now = new Date().toISOString();

    // One read: every concept (in phase order), the user's mastery levels,
    // and the concept and due date of every enrolled question and card.
    let deckData;
    try {
      deckData = await data.review.deck();
    } catch (error) {
      log.error('Error fetching concepts:', error);
      return NextResponse.json({ error: 'Failed to fetch concepts' }, { status: 500 });
    }
    const { concepts, levels, items } = deckData;

    const masteryMap = new Map<string, number>();
    for (const row of levels) {
      masteryMap.set(row.concept_id, masteryLevelNumber(row.level));
    }

    // Build per-concept counts
    const conceptStats = new Map<string, { total: number; due: number; nextDue: string | null }>();

    for (const { conceptId, nextReviewAt } of items) {
      const stats = conceptStats.get(conceptId) || { total: 0, due: 0, nextDue: null };
      stats.total++;
      if (nextReviewAt && nextReviewAt <= now) {
        stats.due++;
      }
      if (nextReviewAt && (!stats.nextDue || nextReviewAt < stats.nextDue)) {
        stats.nextDue = nextReviewAt;
      }
      conceptStats.set(conceptId, stats);
    }

    // Build response
    const deck: DeckConcept[] = concepts.map(c => {
      const mastery = masteryMap.get(c.id) ?? 0;
      const stats = conceptStats.get(c.id) || { total: 0, due: 0, nextDue: null };
      return {
        conceptId: c.id,
        conceptName: c.name,
        phase: c.phase,
        masteryLevel: mastery,
        isUnlocked: mastery >= 1,
        totalCards: stats.total,
        dueCards: stats.due,
        nextDueAt: stats.nextDue,
      };
    });

    // Global stats
    const totalUnlocked = deck.filter(d => d.isUnlocked).length;
    const totalDue = deck.reduce((sum, d) => sum + d.dueCards, 0);
    const totalCards = deck.reduce((sum, d) => sum + d.totalCards, 0);

    return NextResponse.json({
      deck,
      stats: { totalUnlocked, totalDue, totalCards, totalConcepts: deck.length },
    });
  } catch (error) {
    log.error('Unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Internal server error' },
      { status: 500 }
    );
  }
});

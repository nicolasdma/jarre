import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { createLogger } from '@/lib/logger';

const log = createLogger('Review/Enroll');

/**
 * POST /api/review/enroll
 * Retroactively enrolls concept_cards into review_schedule
 * for all concepts where the user has mastery >= 1.
 * Safe to call multiple times (skips already enrolled cards).
 */
export const POST = withAuth(async (_request, { data }) => {
  try {
    // One mutation: the active cards of every concept at level 1 or more,
    // skipping the ones already enrolled (review_stats moves with them).
    const { unlockedConcepts, activeCards, enrolled } = await data.review.enroll();

    if (unlockedConcepts === 0) {
      return NextResponse.json({ enrolled: 0, message: 'No unlocked concepts' });
    }

    if (activeCards === 0) {
      return NextResponse.json({ enrolled: 0, message: 'No concept cards to enroll' });
    }

    if (enrolled === 0) {
      return NextResponse.json({ enrolled: 0, message: 'All cards already enrolled' });
    }

    log.info(`Retroactively enrolled ${enrolled} concept cards for ${unlockedConcepts} concepts`);

    return NextResponse.json({
      enrolled,
      concepts: unlockedConcepts,
      message: `Enrolled ${enrolled} concept cards`,
    });
  } catch (error) {
    log.error('Unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Failed to enroll cards' },
      { status: 500 }
    );
  }
});

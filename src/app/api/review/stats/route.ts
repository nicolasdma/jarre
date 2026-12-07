import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { createLogger } from '@/lib/logger';

const log = createLogger('Review/Stats');

/**
 * GET /api/review/stats
 * Returns review statistics for the current user.
 */
export const GET = withAuth(async (_request, { data }) => {
  try {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    // One read: due now, reviewed today, the best current streak and the total.
    const stats = await data.review.stats({ now: new Date().toISOString(), todayStart: todayStart.toISOString() });

    return NextResponse.json({
      totalDue: stats.totalDue,
      completedToday: stats.completedToday,
      currentStreak: stats.currentStreak,
      totalCards: stats.totalCards,
    });
  } catch (error) {
    log.error('Unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Internal server error' },
      { status: 500 }
    );
  }
});

/**
 * How many cards are due in today's session: the due cards, capped by what
 * is left of the daily cap after the cards reviewed today (REVIEW_SESSION_CAP
 * and todayStart() in @/lib/review-scoring). The header and the /review page
 * show this number.
 */

import { REVIEW_SESSION_CAP, todayStart } from '@/lib/review-scoring';

export function dueInSession(counts: { reviewedToday: number; due: number }): number {
  const dailyRemaining = Math.max(0, REVIEW_SESSION_CAP - counts.reviewedToday);
  return Math.min(counts.due, dailyRemaining);
}

/** The arguments of the count reads, as of now. */
export function countsNow() {
  return { now: new Date().toISOString(), todayStart: todayStart(), cap: REVIEW_SESSION_CAP };
}

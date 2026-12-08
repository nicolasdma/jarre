/**
 * The number the header and /review show: due cards capped by what is left of
 * the day (the formula both screens had over the Supabase counts).
 */

import { describe, expect, it } from 'vitest';
import { REVIEW_SESSION_CAP } from '@/lib/review-scoring';
import { countsNow, dueInSession } from '../counts';

describe('dueInSession', () => {
  it.each([
    [{ reviewedToday: 0, due: 30 }, 12],
    [{ reviewedToday: 4, due: 30 }, 8],
    [{ reviewedToday: 4, due: 3 }, 3],
    [{ reviewedToday: 12, due: 5 }, 0],
    [{ reviewedToday: 20, due: 5 }, 0],
  ])('%j → %i', (counts, expected) => {
    expect(REVIEW_SESSION_CAP).toBe(12);
    expect(dueInSession(counts)).toBe(expected);
  });

  it('reads as of now, from local midnight, with the session cap', () => {
    const args = countsNow();
    expect(args.cap).toBe(REVIEW_SESSION_CAP);
    expect(Date.parse(args.todayStart)).toBeLessThanOrEqual(Date.parse(args.now));
  });
});

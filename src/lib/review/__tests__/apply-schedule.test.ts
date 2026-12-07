/**
 * The FSRS step behaves exactly as in the Supabase era: every column the old
 * applyScheduleAndMastery upserted, and the due date and interval it returned,
 * for 108 cases (8 stored states plus none, both item kinds, the four ratings,
 * with and without confidence). The fixture was recorded from that version
 * before it was replaced (its `producer` field says where).
 */

import { describe, expect, it } from 'vitest';
import fixture from '../../../../tests/fixtures/review/schedule-cases.json';
import { nextSchedule, type StoredSchedule } from '../apply-schedule';
import type { ReviewRating } from '@/types';

interface Case {
  scheduleName: string;
  itemType: 'question' | 'card';
  rating: ReviewRating;
  isCorrect: boolean;
  confidenceLevel: number | null;
  written: Record<string, unknown>;
  result: { nextReviewAt: string; intervalDays: number; masteryAdvanced: boolean };
}

const schedules = fixture.schedules as unknown as Record<string, StoredSchedule | null>;
const cases = fixture.cases as unknown as Case[];
const now = new Date(fixture.now);

describe('nextSchedule against the Supabase-era fixtures', () => {
  it('covers every recorded case', () => {
    expect(cases).toHaveLength(108);
  });

  it.each(cases.map((c) => [`${c.scheduleName} ${c.itemType} ${c.rating} conf=${c.confidenceLevel}`, c] as const))(
    '%s',
    (_name, c) => {
      const next = nextSchedule(
        schedules[c.scheduleName],
        { itemType: c.itemType, rating: c.rating, isCorrect: c.isCorrect, confidenceLevel: c.confidenceLevel },
        now,
      );
      expect(next.columns).toEqual(c.written);
      expect(next.nextReviewAt).toBe(c.result.nextReviewAt);
      expect(next.intervalDays).toBe(c.result.intervalDays);
    },
  );

  it('flags the SM-2 conversion only for questions with history and no FSRS state', () => {
    const sm2 = schedules.sm2;
    expect(nextSchedule(sm2, { itemType: 'question', rating: 'good', isCorrect: true }, now).migratedFromSm2).toBe(true);
    expect(nextSchedule(sm2, { itemType: 'card', rating: 'good', isCorrect: true }, now).migratedFromSm2).toBe(false);
    expect(nextSchedule(schedules.review, { itemType: 'question', rating: 'good', isCorrect: true }, now).migratedFromSm2).toBe(false);
  });

  it('a later review moves the due date further (a chain of good answers)', () => {
    let stored: StoredSchedule | null = null;
    let at = now;
    const intervals: number[] = [];
    for (let i = 0; i < 5; i++) {
      const next = nextSchedule(stored, { itemType: 'card', rating: 'good', isCorrect: true }, at);
      intervals.push(next.intervalDays);
      stored = { ...next.columns };
      at = new Date(next.nextReviewAt);
    }
    for (let i = 1; i < intervals.length; i++) expect(intervals[i]).toBeGreaterThanOrEqual(intervals[i - 1]);
    expect(intervals.at(-1)).toBeGreaterThan(1);
  });
});

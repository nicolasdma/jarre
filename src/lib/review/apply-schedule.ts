/**
 * The FSRS step of a review: from the learner's stored schedule row and a
 * graded answer to the columns the row gets next. Pure: no clock but `now`,
 * no backend. The route computes it here and `data.review.applyResult` stores
 * it, together with review_stats, XP and the 0→1 mastery step, in one mutation
 * (convex/review.ts).
 *
 * The math is the one of the Supabase era, unchanged: tests/fixtures/review/
 * schedule-cases.json holds what that version wrote for 108 cases, and
 * src/lib/review/__tests__/apply-schedule.test.ts compares against it.
 */

import type { Row } from '@/data/types';
import {
  createNewFSRSCard,
  extractFSRSCard,
  fsrsCardToDbColumns,
  intervalDaysFromDue,
  migrateFromSM2,
  reviewRatingToFSRSGrade,
  scheduleFSRS,
} from '@/lib/fsrs';
import type { ReviewRating } from '@/types';

type Schedule = Row<'review_schedule'>;

/** What the computation reads of the stored row. */
export type StoredSchedule = Pick<
  Schedule,
  | 'ease_factor'
  | 'interval_days'
  | 'repetition_count'
  | 'streak'
  | 'correct_count'
  | 'incorrect_count'
  | 'fsrs_stability'
  | 'fsrs_difficulty'
  | 'fsrs_state'
  | 'fsrs_reps'
  | 'fsrs_lapses'
  | 'fsrs_last_review'
  | 'next_review_at'
  | 'last_reviewed_at'
>;

/** The columns a review writes (an upsert of these, as the Supabase version did). */
export type ScheduleColumns = Pick<
  Schedule,
  | 'ease_factor'
  | 'interval_days'
  | 'repetition_count'
  | 'streak'
  | 'correct_count'
  | 'incorrect_count'
  | 'fsrs_stability'
  | 'fsrs_difficulty'
  | 'fsrs_state'
  | 'fsrs_reps'
  | 'fsrs_lapses'
  | 'fsrs_last_review'
  | 'next_review_at'
  | 'last_reviewed_at'
  | 'last_rating'
> &
  Partial<Pick<Schedule, 'confidence_level'>>;

export interface ScheduleInput {
  itemType: 'question' | 'card';
  rating: ReviewRating;
  isCorrect: boolean;
  /** Only questions record it, and only when given. */
  confidenceLevel?: number | null;
}

export interface NextSchedule {
  columns: ScheduleColumns;
  nextReviewAt: string;
  intervalDays: number;
  /** A question with SM-2 history and no FSRS state was converted on this review. */
  migratedFromSm2: boolean;
}

export function nextSchedule(schedule: StoredSchedule | null, input: ScheduleInput, now: Date = new Date()): NextSchedule {
  const isQuestion = input.itemType === 'question';

  let fsrsCard = schedule
    ? extractFSRSCard({ ...schedule, next_review_at: schedule.next_review_at ?? now.toISOString() })
    : null;

  // Lazy migration: only for questions with SM-2 state but no FSRS state.
  let migratedFromSm2 = false;
  if (!fsrsCard && isQuestion && schedule && schedule.repetition_count > 0) {
    fsrsCard = migrateFromSM2({
      ease_factor: schedule.ease_factor,
      interval_days: schedule.interval_days,
      repetition_count: schedule.repetition_count,
      streak: schedule.streak,
      correct_count: schedule.correct_count,
      incorrect_count: schedule.incorrect_count,
      last_reviewed_at: schedule.last_reviewed_at,
    });
    migratedFromSm2 = true;
  }

  // First review ever: a new card.
  if (!fsrsCard) fsrsCard = createNewFSRSCard(now);

  const newCard = scheduleFSRS(fsrsCard, reviewRatingToFSRSGrade(input.rating), now).card;
  const intervalDays = intervalDaysFromDue(newCard.due, now);

  const currentStreak = schedule?.streak ?? 0;
  const currentCorrect = schedule?.correct_count ?? 0;
  const currentIncorrect = schedule?.incorrect_count ?? 0;

  const columns: ScheduleColumns = {
    ease_factor: schedule?.ease_factor ?? 2.5,
    interval_days: intervalDays,
    repetition_count: (schedule?.repetition_count ?? 0) + 1,
    streak: input.rating === 'wrong' ? 0 : currentStreak + 1,
    correct_count: input.isCorrect ? currentCorrect + 1 : currentCorrect,
    incorrect_count: input.isCorrect ? currentIncorrect : currentIncorrect + 1,
    ...(fsrsCardToDbColumns(newCard) as Pick<
      Schedule,
      'fsrs_stability' | 'fsrs_difficulty' | 'fsrs_state' | 'fsrs_reps' | 'fsrs_lapses' | 'fsrs_last_review'
    >),
    next_review_at: newCard.due.toISOString(),
    last_reviewed_at: now.toISOString(),
    last_rating: input.rating,
  };
  if (isQuestion && input.confidenceLevel != null) columns.confidence_level = input.confidenceLevel;

  return { columns, nextReviewAt: columns.next_review_at, intervalDays, migratedFromSm2 };
}

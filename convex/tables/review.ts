/**
 * Tables of the "review" domain (plan 1.1). Field names, ids and ISO dates are the
 * ones the Postgres rows had (plan 3.1.2): a nullable column is `nullable(T)`.
 * Every index names who reads through it.
 *
 * Shared file: closed in phase 0. A front that needs a field or an index asks
 * the orchestrator (plan 5.1).
 */

import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { nullable, reviewRating } from './validators';

export const reviewScheduleFields = {
  id: v.string(),
  user_id: v.string(),
  question_id: nullable(v.string()),
  ease_factor: v.number(),
  interval_days: v.number(),
  repetition_count: v.number(),
  next_review_at: v.string(),
  last_reviewed_at: nullable(v.string()),
  last_rating: nullable(reviewRating),
  correct_count: v.number(),
  incorrect_count: v.number(),
  streak: v.number(),
  created_at: v.string(),
  updated_at: v.string(),
  confidence_level: nullable(v.number()),
  fsrs_stability: nullable(v.number()),
  fsrs_difficulty: nullable(v.number()),
  fsrs_state: nullable(v.number()),
  fsrs_reps: nullable(v.number()),
  fsrs_lapses: nullable(v.number()),
  fsrs_last_review: nullable(v.string()),
  card_id: nullable(v.string()),
};
/** 3.6.6: stored totals, one row per user, written in the same mutation as the schedule rows. */
export const reviewStatsFields = {
  user_id: v.string(),
  // Rows of review_schedule of this user.
  total: v.number(),
  // Of those, the ones with a card_id and the ones with a question_id.
  cards: v.number(),
  questions: v.number(),
  updated_at: v.string(),
};

export const reviewTables = {
  review_schedule: defineTable(reviewScheduleFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/app/api/review/due, quick, stats; src/components/header.tsx; src/app/review/page.tsx
    .index('by_user_due', ['user_id', 'next_review_at'])
    // unique; src/lib/evaluate/save-results.ts, src/lib/review/apply-schedule.ts
    .index('by_user_question', ['user_id', 'question_id'])
    // unique where card_id is set; src/app/api/review/enroll, deck; scripts/seed-lesson.ts
    .index('by_user_card', ['user_id', 'card_id'])
    // reviewed today: src/app/api/review/stats, due; src/components/header.tsx
    .index('by_user_last_reviewed', ['user_id', 'last_reviewed_at'])
    // src/app/api/review/stats (best streak)
    .index('by_user_streak', ['user_id', 'streak']),
  review_stats: defineTable(reviewStatsFields)
    // src/components/header.tsx, src/app/review/page.tsx, src/app/api/review/stats (was count: 'exact')
    .index('by_user', ['user_id']),
};

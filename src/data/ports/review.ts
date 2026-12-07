/**
 * The "review" port: spaced repetition (plan 3.2, 5.3 front C). Named use
 * cases, one backend call each. Rows are `Row<'table'>` from ../types; nothing
 * here names the backend.
 *
 * Times are ISO text the caller passes (`now`, `todayStart`): what "today"
 * means is the app's rule (todayStart() in src/lib/review-scoring.ts), not the
 * backend's.
 *
 * Every read and write is the signed-in user's own `review_schedule` rows
 * (RLS family A): no method takes a user id.
 */

import type { ScheduleColumns } from '@/lib/review/apply-schedule';
import type { XPResult } from '@/types';
import type { Row } from '../types';

export type ScheduleItem = Row<'review_schedule'>;
/** A question with its concept's name (the join PostgREST used to do). */
export type ReviewQuestion = Row<'question_bank'> & { concept_name: string };
/** A concept card with its concept's name. */
export type ReviewCard = Row<'concept_cards'> & { concept_name: string };
export type ItemType = 'question' | 'card';

export interface DueQuestion {
  schedule: ScheduleItem;
  question: ReviewQuestion;
}
export interface DueCard {
  schedule: ScheduleItem;
  card: ReviewCard;
}

export interface CountsArgs {
  now: string;
  todayStart: string;
  /** The daily session cap (REVIEW_SESSION_CAP): the counts are only read that far. */
  cap: number;
}

export interface ApplyResultArgs {
  itemType: ItemType;
  /** question_bank.id or concept_cards.id. */
  itemId: string;
  /** The columns nextSchedule() computed (src/lib/review/apply-schedule.ts). */
  columns: ScheduleColumns;
  /** XP for a right answer, awarded in the same mutation. */
  xp: { amount: number; source: string } | null;
  /**
   * The 0→1 micro-test step (questions answered right): if the concept's
   * questions answered right reach `threshold`, the level becomes 1, its cards
   * are enrolled and `xpAmount` is awarded as 'mastery_advance'.
   */
  mastery: { threshold: number; xpAmount: number } | null;
}

export interface ReviewPort {
  /**
   * The header: cards reviewed today and cards due now, each read only up to
   * `cap` (the header shows min(due, cap - reviewed)).
   */
  headerCounts(args: CountsArgs): Promise<{ reviewedToday: number; due: number }>;

  /** The /review page: reviewed today (exact), due now (up to `cap`) and the stored total of cards. */
  sessionCounts(args: CountsArgs): Promise<{ reviewedToday: number; due: number; total: number }>;

  /** GET /api/review/stats. */
  stats(args: { now: string; todayStart: string }): Promise<{
    totalDue: number;
    completedToday: number;
    currentStreak: number;
    totalCards: number;
  }>;

  /**
   * GET /api/review/due: today's session. `reviewedToday` is read up to `cap`;
   * each list is the first (cap - reviewedToday) * 3 due items of its kind, in
   * due order.
   */
  due(args: CountsArgs): Promise<{ reviewedToday: number; questions: DueQuestion[]; cards: DueCard[] }>;

  /**
   * GET /api/review/quick: the concepts at level 1 or more, and the first
   * `questionLimit` questions and `cardLimit` cards of the schedule in due
   * order (due or not).
   */
  quick(args: { questionLimit: number; cardLimit: number }): Promise<{
    unlockedConceptIds: string[];
    questions: DueQuestion[];
    cards: DueCard[];
  }>;

  /** GET /api/review/deck: every concept (in phase order), the user's levels and the due date of every enrolled item. */
  deck(): Promise<{
    concepts: Pick<Row<'concepts'>, 'id' | 'name' | 'phase'>[];
    levels: Pick<Row<'concept_progress'>, 'concept_id' | 'level'>[];
    items: { conceptId: string; nextReviewAt: string }[];
  }>;

  /**
   * GET /api/review/random: one active question, picked at `pick` (0 to 1)
   * among those of `conceptIds` (null: the concepts the user has progress
   * on), the ones of `sectionId` first, never `excludeId`.
   */
  random(args: {
    conceptIds: string[] | null;
    sectionId: string | null;
    excludeId: string | null;
    pick: number;
  }): Promise<{ kind: 'no_concepts' } | { kind: 'no_question' } | { kind: 'question'; question: ReviewQuestion }>;

  /** GET /api/review/by-resource: the lesson's sections and every active question of their concepts, by concept and difficulty. */
  byResource(resourceId: string): Promise<{
    sections: Pick<Row<'resource_sections'>, 'id' | 'concept_id'>[];
    questions: ReviewQuestion[];
  }>;

  /** POST /api/review/enroll: enroll the active cards of every concept at level 1 or more. */
  enroll(): Promise<{ unlockedConcepts: number; activeCards: number; enrolled: number }>;

  /** The question being answered, its concept's name and phase, and the user's schedule row for it. */
  questionForSubmit(questionId: string): Promise<{
    question: (ReviewQuestion & { concept_phase: Row<'concepts'>['phase'] | null }) | null;
    schedule: ScheduleItem | null;
  }>;

  /** The concept card being answered and the user's schedule row for it. */
  cardForSubmit(cardId: string): Promise<{ card: Row<'concept_cards'> | null; schedule: ScheduleItem | null }>;

  /** The user's schedule row for one item, or null. */
  scheduleOf(itemType: ItemType, itemId: string): Promise<ScheduleItem | null>;

  /**
   * Store a graded review in one mutation: the schedule row (inserted if new,
   * which moves review_stats), the XP, and the micro-test mastery step.
   */
  applyResult(args: ApplyResultArgs): Promise<{ masteryAdvanced: boolean; xp: XPResult | null }>;
}

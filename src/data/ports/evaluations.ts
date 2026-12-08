/**
 * The "evaluations" port (plan 5.3, front D): an evaluation with its questions
 * and responses, the user's history, and saving a finished one.
 * Rows are `Row<'table'>` from ../types; nothing here names the backend.
 */

import type { Row } from '../types';

export type EvaluationRecord = Row<'evaluations'>;
export type EvaluationType = Row<'evaluation_questions'>['type'];
export type MasteryLevel = Row<'concept_progress'>['level'];
export type MasteryTriggerType = Row<'mastery_history'>['trigger_type'];

/** The resource an evaluation embeds; null when the user may not read it. */
export interface EvaluationResource {
  id: string;
  title: string;
  type: Row<'resources'>['type'];
  author: string | null;
}

export interface EvaluationQuestionDetail {
  id: string;
  type: EvaluationType;
  question: string;
  concept_id: string;
  /** Resolved from `concepts` (null if the concept is gone). */
  concept_name: string | null;
  /** The question's last response, or null. */
  response: Row<'evaluation_responses'> | null;
}

export interface EvaluationDetail {
  evaluation: EvaluationRecord;
  resource: EvaluationResource | null;
  questions: EvaluationQuestionDetail[];
}

export interface EvaluationHistoryPage {
  evaluations: {
    evaluation: EvaluationRecord;
    resource: Omit<EvaluationResource, 'author'> | null;
    question_count: number;
  }[];
  /** All completed evaluations matching the filter, not only this page. */
  total: number;
}

export interface SaveContext {
  /** The resource's concepts, to resolve one the model only named. */
  concepts: { id: string; name: string }[];
  /** The user's level of each of those concepts and of the ids asked for ('0' if never touched). */
  levels: Record<string, MasteryLevel>;
}

export interface QuestionToSave {
  concept_id: string;
  type: EvaluationType;
  question: string;
  response?: { user_answer: string; is_correct: boolean; score: number; feedback: string };
}

export interface EvaluationToSave {
  resource_id: string;
  overall_score: number;
  predicted_score: number | null;
  prompt_version: string;
  eval_method: 'text' | 'voice';
  voice_session_id: string | null;
  trigger_type: MasteryTriggerType;
  questions: QuestionToSave[];
  /** Level changes in the order the questions produced them. */
  mastery: { concept_id: string; from: MasteryLevel; to: MasteryLevel; score: number }[];
  /** Concepts evaluated without leaving level 0. */
  touch: string[];
}

/** What the XP award returned (convex/model/xp.ts), or null without a profile. */
export interface XpAward {
  totalXp: number;
  xpLevel: number;
  dailyXp: number;
  dailyTarget: number;
  dailyGoalHit: boolean;
  streakDays: number;
  longestStreak: number;
  levelUp: boolean;
  streakMilestone: number;
  xpAwarded: number;
}

export interface SavedEvaluation {
  evaluation_id: string;
  /** The concepts whose level changed. */
  applied: string[];
  xp: XpAward | null;
}

export interface EvaluationsPort {
  /** One evaluation of the user, or null if it does not exist or is someone else's. */
  get(evaluation_id: string): Promise<EvaluationDetail | null>;
  /** The user's completed evaluations, newest first. */
  history(options: { resource_id?: string; limit: number; offset: number }): Promise<EvaluationHistoryPage>;
  /** What deciding the mastery changes of an evaluation needs. */
  saveContext(resource_id: string, concept_ids: string[]): Promise<SaveContext>;
  /** Save a finished evaluation and everything that follows from it, all or nothing. */
  save(evaluation: EvaluationToSave): Promise<SavedEvaluation>;
  /** Save only the evaluation, its questions and responses (the emergency retry). */
  record(evaluation: {
    resource_id: string;
    overall_score: number;
    predicted_score: number | null;
    prompt_version: string;
    questions: QuestionToSave[];
  }): Promise<{ evaluation_id: string }>;
}

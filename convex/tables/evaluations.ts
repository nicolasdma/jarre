/**
 * Tables of the "evaluations" domain (plan 1.1). Field names, ids and ISO dates are the
 * ones the Postgres rows had (plan 3.1.2): a nullable column is `nullable(T)`.
 * Every index names who reads through it.
 *
 * Shared file: closed in phase 0. A front that needs a field or an index asks
 * the orchestrator (plan 5.1).
 */

import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { nullable, evaluationStatus, evaluationType } from './validators';

export const evaluationsFields = {
  id: v.string(),
  user_id: v.string(),
  resource_id: v.string(),
  status: evaluationStatus,
  overall_score: nullable(v.number()),
  prompt_version: v.string(),
  created_at: v.string(),
  completed_at: nullable(v.string()),
  predicted_score: nullable(v.number()),
  voice_session_id: nullable(v.string()),
  eval_method: v.string(),
};

export const evaluationQuestionsFields = {
  id: v.string(),
  evaluation_id: v.string(),
  concept_id: v.string(),
  type: evaluationType,
  question: v.string(),
  incorrect_statement: nullable(v.string()),
  related_concept_id: nullable(v.string()),
  created_at: v.string(),
};

export const evaluationResponsesFields = {
  id: v.string(),
  question_id: v.string(),
  user_answer: v.string(),
  is_correct: nullable(v.boolean()),
  score: nullable(v.number()),
  feedback: nullable(v.string()),
  created_at: v.string(),
};
export const evaluationsTables = {
  evaluations: defineTable(evaluationsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/app/api/evaluate/history, src/app/library/page.tsx
    .index('by_user_status_completed', ['user_id', 'status', 'completed_at'])
    // family A; src/lib/evaluate/save-results.ts
    .index('by_user_resource', ['user_id', 'resource_id', 'created_at'])
    // migration idx evaluations(voice_session_id)
    .index('by_voice_session', ['voice_session_id']),
  evaluation_questions: defineTable(evaluationQuestionsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // family B; src/app/api/evaluate/[evaluationId], history; src/app/evaluation/[evaluationId]/page.tsx
    .index('by_evaluation', ['evaluation_id', 'id']),
  evaluation_responses: defineTable(evaluationResponsesFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // family B; src/app/api/evaluate/[evaluationId]
    .index('by_question', ['question_id']),
};

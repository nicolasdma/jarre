/**
 * Tables of the "progress" domain (plan 1.1). Field names, ids and ISO dates are the
 * ones the Postgres rows had (plan 3.1.2): a nullable column is `nullable(T)`.
 * Every index names who reads through it.
 *
 * Shared file: closed in phase 0. A front that needs a field or an index asks
 * the orchestrator (plan 5.1).
 */

import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { nullable, masteryLevel, masteryTriggerType, projectStatus } from './validators';

export const conceptProgressFields = {
  id: v.string(),
  user_id: v.string(),
  concept_id: v.string(),
  level: masteryLevel,
  last_evaluated_at: nullable(v.string()),
  created_at: v.string(),
  updated_at: v.string(),
  level_1_score: nullable(v.number()),
  level_2_project_id: nullable(v.string()),
  level_3_score: nullable(v.number()),
};

export const masteryHistoryFields = {
  id: v.string(),
  user_id: v.string(),
  concept_id: v.string(),
  old_level: masteryLevel,
  new_level: masteryLevel,
  trigger_type: masteryTriggerType,
  trigger_id: nullable(v.string()),
  created_at: v.string(),
};

export const learnProgressFields = {
  id: v.string(),
  user_id: v.string(),
  resource_id: v.string(),
  current_step: v.string(),
  active_section: v.number(),
  completed_sections: v.array(v.number()),
  section_state: v.any(),
  created_at: v.string(),
  updated_at: v.string(),
  review_state: nullable(v.any()),
};

export const projectProgressFields = {
  id: v.string(),
  user_id: v.string(),
  project_id: v.string(),
  status: projectStatus,
  notes: nullable(v.string()),
  started_at: nullable(v.string()),
  completed_at: nullable(v.string()),
  created_at: v.string(),
  updated_at: v.string(),
};

export const exerciseResultsFields = {
  id: v.string(),
  user_id: v.string(),
  exercise_id: v.string(),
  section_id: nullable(v.string()),
  concept_id: nullable(v.string()),
  exercise_type: v.string(),
  score: v.number(),
  is_correct: v.boolean(),
  details: v.any(),
  attempt_number: v.number(),
  time_spent_seconds: nullable(v.number()),
  created_at: nullable(v.string()),
};

export const xpEventsFields = {
  id: v.string(),
  user_id: v.string(),
  xp_amount: v.number(),
  source: v.string(),
  source_id: nullable(v.string()),
  created_at: v.string(),
};
export const progressTables = {
  concept_progress: defineTable(conceptProgressFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // unique; family A; 16 files
    .index('by_user_concept', ['user_id', 'concept_id'])
    // src/app/api/review/quick, src/lib/insights/generate-insights.ts (level >= n: the text 0..4 sorts like the number)
    .index('by_user_level', ['user_id', 'level']),
  mastery_history: defineTable(masteryHistoryFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // migration idx mastery_history(user_id, concept_id)
    .index('by_user_concept', ['user_id', 'concept_id', 'created_at'])
    // family A
    .index('by_user_created', ['user_id', 'created_at']),
  learn_progress: defineTable(learnProgressFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // unique; src/app/api/learn/progress, src/app/learn/[resourceId]/page.tsx, src/app/library/page.tsx
    .index('by_user_resource', ['user_id', 'resource_id']),
  project_progress: defineTable(projectProgressFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // unique; src/app/api/projects
    .index('by_user_project', ['user_id', 'project_id']),
  exercise_results: defineTable(exerciseResultsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/app/api/exercises/submit (attempt number)
    .index('by_user_exercise', ['user_id', 'exercise_id', 'created_at'])
    // family A
    .index('by_user_created', ['user_id', 'created_at'])
    // ON DELETE SET NULL from resource_sections; convex/model/content.ts
    .index('by_section', ['section_id']),
  xp_events: defineTable(xpEventsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // family A (written by convex/model/xp.ts)
    .index('by_user_created', ['user_id', 'created_at'])
    // what an action already earned: an award happens once per source and item (model/xp.ts `awardedSince`)
    .index('by_user_source', ['user_id', 'source', 'source_id', 'created_at']),
};

/**
 * Tables of the "userResources" domain (plan 1.1). Field names, ids and ISO dates are the
 * ones the Postgres rows had (plan 3.1.2): a nullable column is `nullable(T)`.
 * Every index names who reads through it.
 *
 * Shared file: closed in phase 0. A front that needs a field or an index asks
 * the orchestrator (plan 5.1).
 */

import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { nullable } from './validators';

export const userResourcesFields = {
  id: v.string(),
  user_id: v.string(),
  title: v.string(),
  url: nullable(v.string()),
  type: v.string(),
  user_notes: nullable(v.string()),
  summary: nullable(v.string()),
  extracted_concepts: nullable(v.any()),
  coverage_score: nullable(v.number()),
  status: v.string(),
  created_at: v.string(),
  updated_at: v.string(),
};

export const userResourceConceptsFields = {
  id: v.string(),
  user_resource_id: v.string(),
  concept_id: v.string(),
  relationship: v.string(),
  relevance_score: nullable(v.number()),
  extracted_concept_name: v.string(),
  explanation: nullable(v.string()),
  source: v.string(),
  created_at: v.string(),
};

export const consumptionLogFields = {
  id: v.string(),
  user_id: v.string(),
  resource_id: nullable(v.string()),
  user_resource_id: nullable(v.string()),
  event_type: v.string(),
  concepts_touched: nullable(v.array(v.string())),
  notes: nullable(v.string()),
  metadata: nullable(v.any()),
  created_at: v.string(),
};

export const insightSuggestionsFields = {
  id: v.string(),
  user_id: v.string(),
  type: v.string(),
  title: v.string(),
  description: v.string(),
  action_type: v.string(),
  action_data: nullable(v.any()),
  concept_ids: nullable(v.array(v.string())),
  priority: nullable(v.number()),
  status: v.string(),
  created_at: v.string(),
  expires_at: nullable(v.string()),
};

export const pipelineJobsFields = {
  id: v.string(),
  user_id: v.string(),
  url: v.string(),
  video_id: nullable(v.string()),
  title: nullable(v.string()),
  language: nullable(v.string()),
  status: v.string(),
  current_stage: nullable(v.string()),
  stages_completed: nullable(v.number()),
  total_stages: nullable(v.number()),
  resource_id: nullable(v.string()),
  error: nullable(v.string()),
  failed_stage: nullable(v.string()),
  tokens_used: nullable(v.number()),
  created_at: nullable(v.string()),
  updated_at: nullable(v.string()),
  curriculum_resource_id: nullable(v.string()),
};
/** 3.6.2: the raw text of a user resource, out of every list read. */
export const userResourceBodiesFields = {
  user_resource_id: v.string(),
  raw_content: nullable(v.string()),
};

/** 3.6.3: one stored JSON file per pipeline stage (a stage output reaches 4.1 MB). */
export const pipelineStageOutputsFields = {
  job_id: v.string(),
  stage: v.string(),
  storage_id: v.id('_storage'),
  bytes: v.number(),
  created_at: v.string(),
};

export const userResourcesTables = {
  user_resources: defineTable(userResourcesFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // family A; src/app/library/page.tsx, src/app/mi-sistema/page.tsx
    .index('by_user_created', ['user_id', 'created_at'])
    // src/lib/pipeline/sync-user-resource.ts
    .index('by_user_type', ['user_id', 'type', 'created_at']),
  user_resource_concepts: defineTable(userResourceConceptsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // family B; src/app/api/resources/*, src/lib/pipeline/sync-user-resource.ts
    .index('by_user_resource', ['user_resource_id', 'source'])
    // migration idx user_resource_concepts(concept_id); src/app/mi-sistema/page.tsx
    .index('by_concept', ['concept_id']),
  consumption_log: defineTable(consumptionLogFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/app/api/voice/freeform/context
    .index('by_user_created', ['user_id', 'created_at'])
    // src/lib/pipeline/sync-user-resource.ts
    .index('by_user_resource_event', ['user_id', 'user_resource_id', 'event_type']),
  insight_suggestions: defineTable(insightSuggestionsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/app/api/insights
    .index('by_user_status', ['user_id', 'status', 'priority'])
    // src/lib/insights/generate-insights.ts (dedupe)
    .index('by_user_type_title', ['user_id', 'type', 'title']),
  pipeline_jobs: defineTable(pipelineJobsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // family A (migration idx_pipeline_jobs_user)
    .index('by_user_created', ['user_id', 'created_at'])
    // src/lib/pipeline/orchestrator.ts (reuse a finished job of the same video)
    .index('by_status_video', ['status', 'video_id', 'created_at']),
  user_resource_bodies: defineTable(userResourceBodiesFields)
    // One body per user resource.
    .index('by_user_resource', ['user_resource_id']),
  pipeline_stage_outputs: defineTable(pipelineStageOutputsFields)
    // src/lib/pipeline/orchestrator.ts (resume a job from its last stage)
    .index('by_job_stage', ['job_id', 'stage']),
};

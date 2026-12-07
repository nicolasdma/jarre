/**
 * Tables of the "content" domain (plan 1.1). Field names, ids and ISO dates are the
 * ones the Postgres rows had (plan 3.1.2): a nullable column is `nullable(T)`.
 * Every index names who reads through it.
 *
 * Shared file: closed in phase 0. A front that needs a field or an index asks
 * the orchestrator (plan 5.1).
 */

import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { nullable, questionBankType, resourceType, studyPhase } from './validators';

export const conceptsFields = {
  id: v.string(),
  name: v.string(),
  slug: v.string(),
  canonical_definition: v.string(),
  phase: studyPhase,
  created_at: v.string(),
  updated_at: v.string(),
  track: v.string(),
  /**
   * Null for a curriculum concept, which every user reads; the user's id for
   * one a course of that user created (pipeline.ts `courseSections` and
   * `ensureConcepts`), whose name and definition come from that user's
   * content and only that user reads (model/concepts.ts). Not a Supabase
   * column: the import derives it (scripts/migrate/lib/transform.ts).
   */
  created_by: nullable(v.string()),
};

export const conceptPrerequisitesFields = {
  concept_id: v.string(),
  prerequisite_id: v.string(),
};

export const resourcesFields = {
  id: v.string(),
  title: v.string(),
  type: resourceType,
  url: nullable(v.string()),
  author: nullable(v.string()),
  phase: studyPhase,
  description: nullable(v.string()),
  estimated_hours: nullable(v.number()),
  created_at: v.string(),
  updated_at: v.string(),
  sort_order: v.number(),
  start_page: nullable(v.number()),
  end_page: nullable(v.number()),
  is_archived: v.boolean(),
  created_by: nullable(v.string()),
  language: nullable(v.string()),
  curriculum_source: v.string(),
  track: v.string(),
  // 3.6.5: bumped by convex/model/content.ts on every content write of this lesson.
  content_version: v.number(),
  // How many sections and drills the lesson has, kept by convex/model/content.ts
  // (countLessonParts) wherever one is inserted or deleted. The library reads
  // them instead of a whole section and a whole drill per resource (measured
  // 2026-12-07: half of the 1.1 MB of a library load).
  section_count: v.number(),
  drill_count: v.number(),
};

export const resourceConceptsFields = {
  resource_id: v.string(),
  concept_id: v.string(),
  is_prerequisite: v.boolean(),
};

export const resourceSectionsFields = {
  id: v.string(),
  resource_id: v.string(),
  concept_id: v.string(),
  section_title: v.string(),
  sort_order: v.number(),
  content_markdown: v.string(),
  content_original: nullable(v.string()),
  start_page: nullable(v.number()),
  end_page: nullable(v.number()),
  paragraph_range: nullable(v.array(v.number())),
  segmentation_confidence: nullable(v.number()),
  manually_reviewed: nullable(v.boolean()),
  created_at: nullable(v.string()),
};

export const inlineQuizzesFields = {
  id: v.string(),
  section_id: v.string(),
  position_after_heading: v.string(),
  sort_order: v.number(),
  format: v.string(),
  question_text: v.string(),
  options: nullable(v.any()),
  correct_answer: v.string(),
  explanation: v.string(),
  academic_reference: nullable(v.string()),
  is_active: nullable(v.boolean()),
  created_at: nullable(v.string()),
  justification_hint: nullable(v.string()),
  // 3.6.4: the lesson it belongs to (was a join through resource_sections).
  resource_id: v.string(),
};

export const videoSegmentsFields = {
  id: v.string(),
  section_id: v.string(),
  position_after_heading: v.string(),
  sort_order: v.number(),
  youtube_video_id: v.string(),
  start_seconds: v.number(),
  end_seconds: v.number(),
  label: nullable(v.string()),
  created_at: nullable(v.string()),
  // 3.6.4: the lesson it belongs to (was a join through resource_sections).
  resource_id: v.string(),
};

export const lessonDrillsFields = {
  id: v.string(),
  resource_id: v.string(),
  slug: v.string(),
  priority: v.number(),
  title: v.string(),
  text_en: v.string(),
  text_es: nullable(v.string()),
  audio_path: nullable(v.string()),
  created_at: v.string(),
  updated_at: v.string(),
  concept_id: nullable(v.string()),
  segments: nullable(v.any()),
};

export const questionBankFields = {
  id: v.string(),
  concept_id: v.string(),
  type: questionBankType,
  question_text: v.string(),
  expected_answer: nullable(v.string()),
  difficulty: v.number(),
  related_concept_id: nullable(v.string()),
  is_active: v.boolean(),
  created_at: v.string(),
  updated_at: v.string(),
  resource_section_id: nullable(v.string()),
  format: v.string(),
  options: nullable(v.any()),
  correct_answer: nullable(v.string()),
  explanation: nullable(v.string()),
};

export const conceptCardsFields = {
  id: v.string(),
  concept_id: v.string(),
  card_type: v.string(),
  front_content: v.any(),
  back_content: v.any(),
  difficulty: v.number(),
  related_concept_id: nullable(v.string()),
  is_active: v.boolean(),
  created_at: v.string(),
};

export const projectsFields = {
  id: v.string(),
  title: v.string(),
  phase: studyPhase,
  description: v.string(),
  deliverables: v.array(v.string()),
  created_at: v.string(),
  updated_at: v.string(),
  track: v.string(),
};

export const projectConceptsFields = {
  project_id: v.string(),
  concept_id: v.string(),
};

export const curriculumPhaseMetadataFields = {
  phase: studyPhase,
  sort_order: v.number(),
  is_primary: v.boolean(),
  title_es: v.string(),
  title_en: v.string(),
  objective_es: v.string(),
  objective_en: v.string(),
  outcomes_es: v.array(v.string()),
  outcomes_en: v.array(v.string()),
  created_at: v.string(),
  updated_at: v.string(),
  track: v.string(),
};
/** 3.6.1: the heavy columns of `resources`, out of every list read. */
export const resourceBodiesFields = {
  resource_id: v.string(),
  interview: nullable(v.any()),
  activate_data: nullable(v.any()),
};

export const contentTables = {
  concepts: defineTable(conceptsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/lib/pipeline/stages/link-concepts.ts, write-to-db.ts
    .index('by_slug', ['slug'])
    // src/app/library/page.tsx, src/lib/curriculum/template.ts (migration idx concepts(track, phase))
    .index('by_track_phase', ['track', 'phase'])
    // src/app/api/resources/exploration-summary, src/lib/ingest/link-to-curriculum.ts (order by name)
    .index('by_name', ['name'])
    // the concepts a user may read, by name: the curriculum's (null) and the user's own (model/concepts.ts)
    .index('by_owner_name', ['created_by', 'name'])
    // the same by track and phase (content.ts core curriculum)
    .index('by_owner_track_phase', ['created_by', 'track', 'phase']),
  concept_prerequisites: defineTable(conceptPrerequisitesFields)
    // primary key; src/lib/curriculum/template.ts, src/app/mi-sistema/page.tsx
    .index('by_concept', ['concept_id', 'prerequisite_id'])
    // reverse edge of the graph (mi-sistema)
    .index('by_prerequisite', ['prerequisite_id']),
  resources: defineTable(resourcesFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // family D, two ranges (base: created_by null, own: created_by user): src/app/library/page.tsx, src/lib/curriculum/template.ts, src/app/api/curriculum/copilot, scripts/seed-lesson.ts
    .index('by_owner_track_phase', ['created_by', 'track', 'phase', 'sort_order'])
    // src/lib/pipeline/stages/write-to-db.ts (next sort_order in a phase)
    .index('by_phase_sort', ['phase', 'sort_order']),
  resource_concepts: defineTable(resourceConceptsFields)
    // primary key; src/lib/lessons/lesson-content.ts, src/app/api/evaluate/*, src/lib/evaluate/save-results.ts
    .index('by_resource', ['resource_id', 'concept_id'])
    // src/app/learn/[resourceId]/feed/page.tsx, src/app/api/review/by-resource (concept to lessons)
    .index('by_concept', ['concept_id', 'resource_id']),
  resource_sections: defineTable(resourceSectionsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/lib/lessons/lesson-content.ts and 12 more (migration idx_resource_sections_resource)
    .index('by_resource_sort', ['resource_id', 'sort_order'])
    // migration idx_resource_sections_concept; src/app/api/review/by-resource
    .index('by_concept', ['concept_id']),
  inline_quizzes: defineTable(inlineQuizzesFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/lib/lessons/lesson-content.ts, src/app/learn/[resourceId]/feed/page.tsx
    .index('by_resource_sort', ['resource_id', 'sort_order'])
    // src/lib/pipeline/stages/write-to-db.ts (delete by section), scripts/seed-lesson.ts
    .index('by_section_sort', ['section_id', 'sort_order']),
  video_segments: defineTable(videoSegmentsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/lib/lessons/lesson-content.ts
    .index('by_resource_sort', ['resource_id', 'sort_order'])
    // src/lib/pipeline/stages/write-to-db.ts (delete by section)
    .index('by_section_sort', ['section_id', 'sort_order']),
  lesson_drills: defineTable(lessonDrillsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // unique (resource_id, slug); scripts/seed-lesson.ts upsert, src/app/api/feed/sign-audio, src/app/api/practice/recall-eval
    .index('by_resource_slug', ['resource_id', 'slug'])
    // src/lib/lessons/drills.ts, src/app/api/interview/*, src/app/api/voice/session/context
    .index('by_resource_priority', ['resource_id', 'priority', 'slug']),
  question_bank: defineTable(questionBankFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/app/api/review/by-resource, random; src/lib/evaluate/save-results.ts, src/lib/review/apply-schedule.ts
    .index('by_concept_active', ['concept_id', 'is_active', 'difficulty'])
    // scripts/seed-lesson.ts (deactivate by section)
    .index('by_section', ['resource_section_id']),
  concept_cards: defineTable(conceptCardsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/app/api/review/enroll, src/lib/review/apply-schedule.ts, src/app/learn/[resourceId]/feed/page.tsx, scripts/seed-unlocked-concepts.ts
    .index('by_concept_active', ['concept_id', 'is_active']),
  projects: defineTable(projectsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/app/library/page.tsx, src/app/api/projects
    .index('by_track_phase', ['track', 'phase']),
  project_concepts: defineTable(projectConceptsFields)
    // primary key; src/app/api/projects/[projectId]/update-status
    .index('by_project', ['project_id', 'concept_id'])
    // reverse edge
    .index('by_concept', ['concept_id']),
  curriculum_phase_metadata: defineTable(curriculumPhaseMetadataFields)
    // primary key (phase, track)
    .index('by_track_phase', ['track', 'phase'])
    // unique (track, sort_order); src/lib/curriculum/template.ts
    .index('by_track_sort', ['track', 'sort_order']),
  resource_bodies: defineTable(resourceBodiesFields)
    // One body per resource; read only when a port asks for the whole lesson.
    .index('by_resource', ['resource_id']),
};

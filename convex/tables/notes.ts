/**
 * Tables of the "notes" domain (plan 1.1). Field names, ids and ISO dates are the
 * ones the Postgres rows had (plan 3.1.2): a nullable column is `nullable(T)`.
 * Every index names who reads through it.
 *
 * Shared file: closed in phase 0. A front that needs a field or an index asks
 * the orchestrator (plan 5.1).
 */

import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { nullable } from './validators';

export const sectionAnnotationsFields = {
  id: v.string(),
  user_id: v.string(),
  section_id: v.string(),
  selected_text: v.string(),
  prefix: v.string(),
  suffix: v.string(),
  segment_index: v.number(),
  note: nullable(v.string()),
  created_at: v.string(),
  updated_at: v.string(),
};

export const resourceNotesFields = {
  id: v.string(),
  user_id: v.string(),
  resource_id: v.string(),
  sections: v.any(),
  created_at: v.string(),
  updated_at: v.string(),
  canvas_data: nullable(v.any()),
  split_position: nullable(v.number()),
};
export const notesTables = {
  section_annotations: defineTable(sectionAnnotationsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // family A; src/app/api/annotations/[sectionId]
    .index('by_user_section', ['user_id', 'section_id', 'created_at'])
    // ON DELETE CASCADE from resource_sections; convex/model/content.ts
    .index('by_section', ['section_id']),
  resource_notes: defineTable(resourceNotesFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // unique; src/app/api/notes/*, src/app/resource/[resourceId]/page.tsx
    .index('by_user_resource', ['user_id', 'resource_id']),
};

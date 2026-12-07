/**
 * Tables of the "translations" domain (plan 1.1). Field names, ids and ISO dates are the
 * ones the Postgres rows had (plan 3.1.2): a nullable column is `nullable(T)`.
 * Every index names who reads through it.
 *
 * Shared file: closed in phase 0. A front that needs a field or an index asks
 * the orchestrator (plan 5.1).
 */

import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { nullable } from './validators';

export const sectionTranslationsFields = {
  id: v.string(),
  section_id: v.string(),
  language: v.string(),
  section_title: v.string(),
  content_markdown: v.string(),
  content_hash: v.string(),
  translated_at: nullable(v.string()),
};

export const resourceTranslationsFields = {
  id: v.string(),
  resource_id: v.string(),
  language: v.string(),
  activate_data: v.any(),
  content_hash: v.string(),
  translated_at: nullable(v.string()),
};

export const quizTranslationsFields = {
  id: v.string(),
  quiz_id: v.string(),
  language: v.string(),
  question_text: v.string(),
  options: nullable(v.any()),
  explanation: v.string(),
  justification_hint: nullable(v.string()),
  content_hash: v.string(),
  translated_at: nullable(v.string()),
};
export const translationsTables = {
  section_translations: defineTable(sectionTranslationsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // unique; src/lib/translation/translate-service.ts
    .index('by_section_language', ['section_id', 'language']),
  resource_translations: defineTable(resourceTranslationsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // unique; src/lib/translation/translate-service.ts
    .index('by_resource_language', ['resource_id', 'language']),
  quiz_translations: defineTable(quizTranslationsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // unique; src/lib/translation/translate-service.ts
    .index('by_quiz_language', ['quiz_id', 'language']),
};

/**
 * The "translations" domain: the cache of on-demand translations of a lesson
 * (src/lib/translation/translate-service.ts) for sections, a resource's
 * activate data and inline quizzes, keyed by what they translate and the
 * target language (plan 5.3, front A).
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md): the three tables are family C,
 * and only the server reads or writes them, so every function is a service
 * one. A write
 *   - is an upsert by (what it translates, language), as the Postgres unique
 *     constraints made it;
 *   - bumps the lesson's content version (convex/model/content.ts, plan 3.7);
 *   - records the tokens it cost in the same mutation, when told
 *     (convex/model/usage.ts).
 */

import { v } from 'convex/values';
import { bumpVersion } from './model/content';
import { recordTokens } from './model/usage';
import { fail } from './lib/errors';
import { serviceMutation, serviceQuery } from './lib/functions';
import { insertRow, nowIso, patchRow, requireRow } from './lib/rows';

/** The most quizzes one read may name: a lesson has a few dozen. */
const MAX_QUIZZES = 500;

/** What a translation cost, recorded with it (`token_usage`, `usage_daily`). */
const spent = v.optional(v.object({ user_id: v.string(), category: v.string(), tokens: v.number() }));

/** A lesson's sections by sort_order, and the cached translation of each one into `language`. */
export const getSections = serviceQuery({
  args: { resource_id: v.string(), language: v.string() },
  handler: async (ctx, { resource_id, language }) => {
    const sections = await ctx.db
      .query('resource_sections')
      .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
      .collect();
    const translations = await Promise.all(
      sections.map((s) =>
        ctx.db
          .query('section_translations')
          .withIndex('by_section_language', (q) => q.eq('section_id', s.id).eq('language', language))
          .unique(),
      ),
    );
    return {
      sections: sections.map((s) => ({
        id: s.id,
        concept_id: s.concept_id,
        section_title: s.section_title,
        content_markdown: s.content_markdown,
        sort_order: s.sort_order,
      })),
      translations: translations
        .filter((t) => t !== null)
        .map((t) => ({
          section_id: t.section_id,
          section_title: t.section_title,
          content_markdown: t.content_markdown,
          content_hash: t.content_hash,
        })),
    };
  },
});

/** Store a section's translation into `language`, replacing the one there was. */
export const putSection = serviceMutation({
  args: {
    section_id: v.string(),
    language: v.string(),
    section_title: v.string(),
    content_markdown: v.string(),
    content_hash: v.string(),
    spent,
  },
  handler: async (ctx, { section_id, language, section_title, content_markdown, content_hash, spent }) => {
    const section = await requireRow(ctx, 'resource_sections', section_id);
    const existing = await ctx.db
      .query('section_translations')
      .withIndex('by_section_language', (q) => q.eq('section_id', section_id).eq('language', language))
      .unique();
    const values = { section_title, content_markdown, content_hash, translated_at: nowIso() };
    if (existing) await patchRow(ctx, 'section_translations', existing, values);
    else await insertRow(ctx, 'section_translations', { section_id, language, ...values });
    await bumpVersion(ctx, section.resource_id);
    if (spent) await recordTokens(ctx, spent.user_id, spent.category, spent.tokens);
    return null;
  },
});

/** The cached translation of a resource's activate data into `language`, or null. */
export const getResource = serviceQuery({
  args: { resource_id: v.string(), language: v.string() },
  handler: async (ctx, { resource_id, language }) => {
    const cached = await ctx.db
      .query('resource_translations')
      .withIndex('by_resource_language', (q) => q.eq('resource_id', resource_id).eq('language', language))
      .unique();
    return cached ? { activate_data: cached.activate_data, content_hash: cached.content_hash } : null;
  },
});

/** Store the translation of a resource's activate data into `language`, replacing the one there was. */
export const putResource = serviceMutation({
  args: {
    resource_id: v.string(),
    language: v.string(),
    activate_data: v.any(),
    content_hash: v.string(),
    spent,
  },
  handler: async (ctx, { resource_id, language, activate_data, content_hash, spent }) => {
    await requireRow(ctx, 'resources', resource_id);
    const existing = await ctx.db
      .query('resource_translations')
      .withIndex('by_resource_language', (q) => q.eq('resource_id', resource_id).eq('language', language))
      .unique();
    const values = { activate_data, content_hash, translated_at: nowIso() };
    if (existing) await patchRow(ctx, 'resource_translations', existing, values);
    else await insertRow(ctx, 'resource_translations', { resource_id, language, ...values });
    await bumpVersion(ctx, resource_id);
    if (spent) await recordTokens(ctx, spent.user_id, spent.category, spent.tokens);
    return null;
  },
});

/** The cached translations into `language` of the quizzes among these ids that have one. */
export const getQuizzes = serviceQuery({
  args: { quiz_ids: v.array(v.string()), language: v.string() },
  handler: async (ctx, { quiz_ids, language }) => {
    if (quiz_ids.length > MAX_QUIZZES) fail('invalid', `at most ${MAX_QUIZZES} quizzes`);
    const cached = await Promise.all(
      [...new Set(quiz_ids)].map((quiz_id) =>
        ctx.db
          .query('quiz_translations')
          .withIndex('by_quiz_language', (q) => q.eq('quiz_id', quiz_id).eq('language', language))
          .unique(),
      ),
    );
    return cached
      .filter((t) => t !== null)
      .map((t) => ({
        quiz_id: t.quiz_id,
        question_text: t.question_text,
        options: t.options,
        explanation: t.explanation,
        justification_hint: t.justification_hint,
        content_hash: t.content_hash,
      }));
  },
});

/** Store a quiz's translation into `language`, replacing the one there was. */
export const putQuiz = serviceMutation({
  args: {
    quiz_id: v.string(),
    language: v.string(),
    question_text: v.string(),
    options: v.union(v.array(v.object({ label: v.string(), text: v.string() })), v.null()),
    explanation: v.string(),
    justification_hint: v.union(v.string(), v.null()),
    content_hash: v.string(),
    spent,
  },
  handler: async (ctx, { quiz_id, language, spent, ...fields }) => {
    const quiz = await requireRow(ctx, 'inline_quizzes', quiz_id);
    const existing = await ctx.db
      .query('quiz_translations')
      .withIndex('by_quiz_language', (q) => q.eq('quiz_id', quiz_id).eq('language', language))
      .unique();
    const values = { ...fields, translated_at: nowIso() };
    if (existing) await patchRow(ctx, 'quiz_translations', existing, values);
    else await insertRow(ctx, 'quiz_translations', { quiz_id, language, ...values });
    await bumpVersion(ctx, quiz.resource_id);
    if (spent) await recordTokens(ctx, spent.user_id, spent.category, spent.tokens);
    return null;
  },
});

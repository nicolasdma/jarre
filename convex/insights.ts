/**
 * The "insights" domain: proactive suggestions (src/lib/insights/generate-insights.ts
 * decides them; this keeps and reads them, and gives the engine what it reads).
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md):
 *   insight_suggestions  family A: read by `by_user_*` with ctx.user.id, insert
 *                        with `ownInsert`, change only an own row. There is no
 *                        DELETE policy, so there is no delete.
 *   what the engine reads  only ctx.user's rows (user_resources and their
 *                        links through the parent, concept_progress,
 *                        learner_concept_memory) and content (concepts).
 */

import { v } from 'convex/values';
import type { QueryCtx } from './_generated/server';
import { ownInsert } from './lib/access';
import { userMutation, userQuery } from './lib/functions';
import { getRow, patchRow, toRow } from './lib/rows';
import { assertFew, MAX_ITEMS } from './lib/limits';

/** How many pending suggestions GET /api/insights answers. */
const PENDING_LIMIT = 10;

async function conceptNames(ctx: Pick<QueryCtx, 'db'>, ids: Iterable<string>): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  for (const id of new Set(ids)) {
    const concept = await getRow(ctx, 'concepts', id);
    if (concept) names[id] = concept.name;
  }
  return names;
}

/** The user's pending suggestions, highest priority first, then newest. */
export const pending = userQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query('insight_suggestions')
      .withIndex('by_user_status', (q) => q.eq('user_id', ctx.user.id).eq('status', 'pending'))
      .collect();
    // ORDER BY priority DESC put NULL first, as Postgres does.
    rows.sort((a, b) => {
      const pa = a.priority ?? Infinity;
      const pb = b.priority ?? Infinity;
      if (pa !== pb) return pb - pa;
      return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0;
    });
    return rows.slice(0, PENDING_LIMIT).map(toRow);
  },
});

/** Accept or dismiss a suggestion. One that is gone or not the user's is left alone (the UPDATE matched nothing). */
export const setStatus = userMutation({
  args: { id: v.string(), status: v.union(v.literal('accepted'), v.literal('dismissed')) },
  handler: async (ctx, { id, status }) => {
    const doc = await getRow(ctx, 'insight_suggestions', id);
    if (!doc || doc.user_id !== ctx.user.id) return false;
    await patchRow(ctx, 'insight_suggestions', doc, { status });
    return true;
  },
});

/**
 * Save suggestions, skipping one whose type and title is already pending.
 * Returns how many were saved.
 */
export const save = userMutation({
  args: {
    suggestions: v.array(
      v.object({
        type: v.string(),
        title: v.string(),
        description: v.string(),
        action_type: v.string(),
        action_data: v.any(),
        concept_ids: v.array(v.string()),
        priority: v.number(),
        expires_at: v.string(),
      }),
    ),
  },
  handler: async (ctx, { suggestions }) => {
    assertFew(suggestions, 'suggestions', MAX_ITEMS);
    for (const suggestion of suggestions) assertFew(suggestion.concept_ids, 'concept ids');
    let saved = 0;
    for (const s of suggestions) {
      const duplicate = await ctx.db
        .query('insight_suggestions')
        .withIndex('by_user_type_title', (q) => q.eq('user_id', ctx.user.id).eq('type', s.type).eq('title', s.title))
        .filter((q) => q.eq(q.field('status'), 'pending'))
        .first();
      if (duplicate) continue;
      await ownInsert(ctx, 'insight_suggestions', ctx.user, { ...s, status: 'pending' });
      saved++;
    }
    return saved;
  },
});

/**
 * Mastery catalyst: a user resource's title and type, and each of its links
 * with the user's level and the concept's name. Null if the resource is not
 * the user's.
 */
export const resourceLinks = userQuery({
  args: { user_resource_id: v.string() },
  handler: async (ctx, { user_resource_id }) => {
    const resource = await getRow(ctx, 'user_resources', user_resource_id);
    if (!resource || resource.user_id !== ctx.user.id) return null;
    const links = await ctx.db
      .query('user_resource_concepts')
      .withIndex('by_user_resource', (q) => q.eq('user_resource_id', user_resource_id))
      .collect();
    const names = await conceptNames(ctx, links.map((l) => l.concept_id));
    const out = [];
    for (const link of links) {
      const progress = await ctx.db
        .query('concept_progress')
        .withIndex('by_user_concept', (q) => q.eq('user_id', ctx.user.id).eq('concept_id', link.concept_id))
        .first();
      out.push({
        concept_id: link.concept_id,
        relationship: link.relationship,
        extracted_concept_name: link.extracted_concept_name,
        level: progress?.level ?? null,
        concept_name: names[link.concept_id] ?? null,
      });
    }
    return { title: resource.title, type: resource.type, links: out };
  },
});

/**
 * Gap detection: concepts with level above 0 last evaluated before `before`,
 * the tutor's memory of each concept (open questions, misconceptions), and the
 * names of every concept those name.
 */
export const gaps = userQuery({
  args: { before: v.string() },
  handler: async (ctx, { before }) => {
    const progress = await ctx.db
      .query('concept_progress')
      .withIndex('by_user_level', (q) => q.eq('user_id', ctx.user.id).gt('level', '0'))
      .collect();
    const stale = progress
      .filter((p) => p.last_evaluated_at !== null && p.last_evaluated_at < before)
      .map(({ concept_id, level, last_evaluated_at }) => ({ concept_id, level, last_evaluated_at }));
    const memory = (
      await ctx.db
        .query('learner_concept_memory')
        .withIndex('by_user_concept', (q) => q.eq('user_id', ctx.user.id))
        .collect()
    ).map(({ concept_id, open_questions, misconceptions }) => ({ concept_id, open_questions, misconceptions }));
    const names = await conceptNames(ctx, [...stale.map((s) => s.concept_id), ...memory.map((m) => m.concept_id)]);
    return { stale, memory, names };
  },
});

/** Debate topics: the concepts the user has at level 2 or more, with their definitions. */
export const advancedConcepts = userQuery({
  args: {},
  handler: async (ctx) => {
    const progress = await ctx.db
      .query('concept_progress')
      .withIndex('by_user_level', (q) => q.eq('user_id', ctx.user.id).gte('level', '2'))
      .collect();
    const out: { id: string; name: string; canonical_definition: string }[] = [];
    for (const id of new Set(progress.map((p) => p.concept_id))) {
      const concept = await getRow(ctx, 'concepts', id);
      if (concept) out.push({ id: concept.id, name: concept.name, canonical_definition: concept.canonical_definition });
    }
    return { levels: progress.length, concepts: out };
  },
});

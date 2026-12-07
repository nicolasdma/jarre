/**
 * The "userResources" domain: the external resources a user adds (an article,
 * a video, notes), their links to curriculum concepts, and the mirror a
 * generated course leaves in that list.
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md):
 *   user_resources           family A: read by domain key and kept only if it is
 *                            ctx.user's, insert with `ownInsert`, change or
 *                            delete after `ownRow`.
 *   user_resource_concepts   family B: the parent user resource must be ctx.user's.
 *   user_resource_bodies     family B: the same.
 *   consumption_log          written through model/consumption.ts, always for ctx.user.
 *   voice_sessions, voice_transcripts  read (and the cached summary written)
 *                            only for a session that is ctx.user's.
 *   syncFromCourse           service: the server mirrors a course for a user.
 *
 * Postgres cascades are explicit here: deleting a user resource deletes its
 * concept links and its body (ON DELETE CASCADE) and clears the
 * `consumption_log.user_resource_id` that pointed at it (ON DELETE SET NULL).
 * A voice session that names it still blocks the delete, as its foreign key
 * without ON DELETE did.
 */

import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { ownInsert, ownRow, type SessionUser } from './lib/access';
import { fail } from './lib/errors';
import { serviceMutation, userMutation, userQuery } from './lib/functions';
import { deleteRow, getRow, insertRow, nowIso, patchRow, toRow } from './lib/rows';
import { log as logConsumption } from './model/consumption';
import { visibleConcepts } from './model/concepts';
import { assertFew, assertSmallState, MAX_ITEMS } from './lib/limits';

type ReadCtx = Pick<QueryCtx, 'db'>;
type WriteCtx = Pick<MutationCtx, 'db'>;

/** A user resource the user owns, or null (someone else's looks the same as none, as with RLS). */
async function ownResourceOrNull(ctx: ReadCtx, id: string, user: SessionUser): Promise<Doc<'user_resources'> | null> {
  const doc = await getRow(ctx, 'user_resources', id);
  return doc && doc.user_id === user.id ? doc : null;
}

async function linksOf(ctx: ReadCtx, user_resource_id: string): Promise<Doc<'user_resource_concepts'>[]> {
  return await ctx.db
    .query('user_resource_concepts')
    .withIndex('by_user_resource', (q) => q.eq('user_resource_id', user_resource_id))
    .collect();
}

async function bodyOf(ctx: ReadCtx, user_resource_id: string): Promise<Doc<'user_resource_bodies'> | null> {
  return await ctx.db
    .query('user_resource_bodies')
    .withIndex('by_user_resource', (q) => q.eq('user_resource_id', user_resource_id))
    .unique();
}

async function setBody(ctx: WriteCtx, user_resource_id: string, raw_content: string | null): Promise<void> {
  const existing = await bodyOf(ctx, user_resource_id);
  if (existing) await patchRow(ctx, 'user_resource_bodies', existing, { raw_content });
  else await insertRow(ctx, 'user_resource_bodies', { user_resource_id, raw_content });
}

/** The user's mastery level of a concept, as the text '0'..'4', or null without a row. */
async function levelOf(ctx: ReadCtx, user_id: string, concept_id: string): Promise<string | null> {
  const row = await ctx.db
    .query('concept_progress')
    .withIndex('by_user_concept', (q) => q.eq('user_id', user_id).eq('concept_id', concept_id))
    .first();
  return row ? row.level : null;
}

const linkInput = v.object({
  concept_id: v.string(),
  relationship: v.string(),
  relevance_score: v.union(v.number(), v.null()),
  extracted_concept_name: v.string(),
  explanation: v.union(v.string(), v.null()),
});

type LinkInput = typeof linkInput.type;

/**
 * Insert concept links of a user resource the caller already checked. A link
 * to a concept that does not exist is skipped (the foreign key refused it).
 */
async function insertLinks(ctx: WriteCtx, user_resource_id: string, source: string, links: LinkInput[]): Promise<number> {
  let inserted = 0;
  for (const link of links) {
    if (!(await getRow(ctx, 'concepts', link.concept_id))) continue;
    await insertRow(ctx, 'user_resource_concepts', { ...link, user_resource_id, source });
    inserted++;
  }
  return inserted;
}

/**
 * A user resource with its concept links, each with the concept's name and
 * definition and the user's level. Null if the user does not own it.
 * `with_body` adds `raw_content` (GET /api/resources/[id] answers the whole row).
 */
export const detail = userQuery({
  args: { id: v.string(), with_body: v.boolean() },
  handler: async (ctx, { id, with_body }) => {
    const resource = await ownResourceOrNull(ctx, id, ctx.user);
    if (!resource) return null;
    const links = [];
    for (const link of await linksOf(ctx, id)) {
      const concept = await getRow(ctx, 'concepts', link.concept_id);
      links.push({
        link: toRow(link),
        concept: concept ? { id: concept.id, name: concept.name, canonical_definition: concept.canonical_definition } : null,
        level: await levelOf(ctx, ctx.user.id, link.concept_id),
      });
    }
    const raw_content = with_body ? ((await bodyOf(ctx, id))?.raw_content ?? null) : null;
    return { resource: toRow(resource), raw_content, links };
  },
});

/** Start ingesting a resource: its row, with status 'processing'. Returns its id. */
export const startIngest = userMutation({
  args: {
    title: v.string(),
    url: v.union(v.string(), v.null()),
    type: v.string(),
    user_notes: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const row = await ownInsert(ctx, 'user_resources', ctx.user, { ...args, status: 'processing' });
    return row.id;
  },
});

/** Keep the resolved text of a resource being ingested. */
export const saveRawContent = userMutation({
  args: { id: v.string(), raw_content: v.string() },
  handler: async (ctx, { id, raw_content }) => {
    await ownRow(ctx, 'user_resources', id, ctx.user);
    await setBody(ctx, id, raw_content);
    return null;
  },
});

/** An ingestion that could not finish. A resource that is gone or not the user's is left alone. */
export const failIngest = userMutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const doc = await ownResourceOrNull(ctx, id, ctx.user);
    if (doc) await patchRow(ctx, 'user_resources', doc, { status: 'failed' });
    return null;
  },
});

/**
 * Finish an ingestion in one write: the summary and the extracted concepts,
 * the links to the curriculum (source 'ingestion') and the 'added' entry of
 * the consumption log.
 */
export const finishIngest = userMutation({
  args: {
    id: v.string(),
    summary: v.string(),
    extracted_concepts: v.any(),
    coverage_score: v.number(),
    links: v.array(linkInput),
    log_metadata: v.any(),
  },
  handler: async (ctx, { id, summary, extracted_concepts, coverage_score, links, log_metadata }) => {
    assertFew(links, 'links', MAX_ITEMS);
    assertSmallState(extracted_concepts, 'extracted_concepts');
    const doc = await ownRow(ctx, 'user_resources', id, ctx.user);
    await patchRow(ctx, 'user_resources', doc, {
      summary,
      extracted_concepts,
      coverage_score,
      status: 'completed',
      updated_at: nowIso(),
    });
    await insertLinks(ctx, id, 'ingestion', links);
    await logConsumption(ctx, ctx.user.id, {
      user_resource_id: id,
      event_type: 'added',
      concepts_touched: links.map((link) => link.concept_id),
      metadata: log_metadata,
    });
    return null;
  },
});

/**
 * Delete a user resource and what Postgres cascaded from it. False if it is
 * gone or not the user's (the DELETE matched nothing).
 */
export const remove = userMutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const doc = await ownResourceOrNull(ctx, id, ctx.user);
    if (!doc) return false;
    // voice_sessions.user_resource_id has no ON DELETE: a session that names it blocks the delete.
    const session = await ctx.db
      .query('voice_sessions')
      .withIndex('by_user_resource', (q) => q.eq('user_resource_id', id))
      .first();
    if (session) fail('invalid', 'a voice session refers to this resource');
    for (const link of await linksOf(ctx, id)) await deleteRow(ctx, link);
    const body = await bodyOf(ctx, id);
    if (body) await deleteRow(ctx, body);
    const logs = await ctx.db
      .query('consumption_log')
      .withIndex('by_user_resource_event', (q) => q.eq('user_id', ctx.user.id).eq('user_resource_id', id))
      .collect();
    for (const entry of logs) await patchRow(ctx, 'consumption_log', entry, { user_resource_id: null });
    await deleteRow(ctx, doc);
    return true;
  },
});

/**
 * What the summary of a voice exploration needs, in one read: the session's
 * transcript, the resource it discussed with its links, and the curriculum.
 * Null if the session is not the user's. A resource that is not the user's
 * reads as none (no title, no links), as RLS read it.
 */
export const explorationContext = userQuery({
  args: { session_id: v.string(), user_resource_id: v.string() },
  handler: async (ctx, { session_id, user_resource_id }) => {
    const session = await getRow(ctx, 'voice_sessions', session_id);
    if (!session || session.user_id !== ctx.user.id) return null;
    const transcripts = (
      await ctx.db
        .query('voice_transcripts')
        .withIndex('by_session_time', (q) => q.eq('session_id', session_id))
        .collect()
    ).map(({ role, text, timestamp }) => ({ role, text, timestamp }));
    const resource = await ownResourceOrNull(ctx, user_resource_id, ctx.user);
    const links = resource
      ? (await linksOf(ctx, user_resource_id)).map(({ extracted_concept_name, concept_id }) => ({ extracted_concept_name, concept_id }))
      : [];
    const concepts = (await visibleConcepts(ctx, ctx.user.id, 'name')).map(
      ({ id, name, canonical_definition }) => ({ id, name, canonical_definition }),
    );
    return {
      transcripts,
      resource: resource ? { title: resource.title, type: resource.type, summary: resource.summary } : null,
      links,
      concepts,
    };
  },
});

/**
 * Keep what a voice exploration produced: new links (source
 * 'voice_discovery'; skipped if the same concept and name is already linked,
 * or if the resource is not the user's), the 'discussed' entry of the
 * consumption log, and the session's cached summary.
 */
export const saveExploration = userMutation({
  args: {
    session_id: v.string(),
    user_resource_id: v.string(),
    summary: v.string(),
    connections: v.array(linkInput),
    log_metadata: v.any(),
  },
  handler: async (ctx, { session_id, user_resource_id, summary, connections, log_metadata }) => {
    assertFew(connections, 'connections', MAX_ITEMS);
    const session = await ownRow(ctx, 'voice_sessions', session_id, ctx.user);
    if (await ownResourceOrNull(ctx, user_resource_id, ctx.user)) {
      const existing = await linksOf(ctx, user_resource_id);
      const fresh = connections.filter(
        (c) => !existing.some((l) => l.concept_id === c.concept_id && l.extracted_concept_name === c.extracted_concept_name),
      );
      await insertLinks(ctx, user_resource_id, 'voice_discovery', fresh);
    }
    await logConsumption(ctx, ctx.user.id, { user_resource_id, event_type: 'discussed', metadata: log_metadata });
    await patchRow(ctx, 'voice_sessions', session, { cached_summary: summary });
    return null;
  },
});

/** The user-resource type a curriculum resource type maps to. */
function userTypeFor(resourceType: string): string {
  const normalized = resourceType.toLowerCase();
  if (['paper', 'article', 'book', 'podcast'].includes(normalized)) return normalized;
  if (['video', 'course', 'lecture'].includes(normalized)) return 'youtube';
  return 'other';
}

/**
 * Mirror a generated course in the user's resources ("Mi Sistema"), the way
 * "Agregar recurso" would: reuse the newest entry of the same type with the
 * same URL (or title) unless the user wrote notes on it, link it to the
 * course's concepts (source 'ingestion', replacing the previous ones), and
 * log 'added' once. The server runs it for the user (the pipeline, or the
 * route that finds the course already built).
 */
export const syncFromCourse = serviceMutation({
  args: { user_id: v.string(), resource_id: v.string() },
  handler: async (ctx, { user_id, resource_id }) => {
    const resource = await getRow(ctx, 'resources', resource_id);
    if (!resource) return { userResourceId: null, linksCount: 0 };
    const body = await ctx.db
      .query('resource_bodies')
      .withIndex('by_resource', (q) => q.eq('resource_id', resource_id))
      .unique();
    const summary = (body?.activate_data as { summary?: string } | null | undefined)?.summary ?? null;
    const type = userTypeFor(resource.type || 'other');

    let existing: Doc<'user_resources'> | null = null;
    const candidates = ctx.db
      .query('user_resources')
      .withIndex('by_user_type', (q) => q.eq('user_id', user_id).eq('type', type))
      .order('desc');
    for await (const candidate of candidates) {
      if (resource.url ? candidate.url === resource.url : candidate.title === resource.title) {
        existing = candidate;
        break;
      }
    }

    const fields = { title: resource.title, url: resource.url, type, summary, status: 'completed' };
    const mirror =
      existing && !existing.user_notes
        ? await patchRow(ctx, 'user_resources', existing, { ...fields, updated_at: nowIso() })
        : await insertRow(ctx, 'user_resources', { ...fields, user_id });

    const conceptLinks = await ctx.db
      .query('resource_concepts')
      .withIndex('by_resource', (q) => q.eq('resource_id', resource_id))
      .collect();
    if (conceptLinks.length > 0) {
      const previous = await ctx.db
        .query('user_resource_concepts')
        .withIndex('by_user_resource', (q) => q.eq('user_resource_id', mirror.id).eq('source', 'ingestion'))
        .collect();
      for (const old of previous) await deleteRow(ctx, old);
      for (const link of conceptLinks) {
        const concept = await getRow(ctx, 'concepts', link.concept_id);
        await insertRow(ctx, 'user_resource_concepts', {
          user_resource_id: mirror.id,
          concept_id: link.concept_id,
          relationship: 'relates',
          relevance_score: 0.8,
          extracted_concept_name: concept?.name || link.concept_id,
          explanation: 'Linked automatically from a generated course in Jarre.',
          source: 'ingestion',
        });
      }
    }

    const logged = await ctx.db
      .query('consumption_log')
      .withIndex('by_user_resource_event', (q) =>
        q.eq('user_id', user_id).eq('user_resource_id', mirror.id).eq('event_type', 'added'),
      )
      .first();
    if (!logged) {
      const conceptIds = conceptLinks.map((link) => link.concept_id);
      await logConsumption(ctx, user_id, {
        user_resource_id: mirror.id,
        event_type: 'added',
        concepts_touched: conceptIds,
        metadata: { source: 'pipeline', resourceId: resource_id, linksCount: conceptIds.length },
      });
    }
    return { userResourceId: mirror.id, linksCount: conceptLinks.length };
  },
});

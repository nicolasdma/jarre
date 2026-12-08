/**
 * The "notes" domain (plan 5.3, front G): the highlights and free notes a user
 * leaves on a lesson section (`section_annotations`) and the notes, canvas and
 * split position a user keeps per resource (`resource_notes`).
 *
 * Both tables are family A (own row, lib/access.ts). Each RLS policy maps to
 * one rule here (docs/plan/2026-12-07-mapa-rls.md):
 *
 *   SELECT  read by an index that starts with `user_id` = ctx.user.id
 *   INSERT  `ownInsert`: user_id comes from the session, never from the args
 *   UPDATE  `ownRow` (someone else's row is `not_found`) before `patchRow`
 *   DELETE  `ownRow` before `deleteRow`
 *
 * What the foreign keys did is explicit: an annotation needs its section, and
 * notes need a resource the user may read (family D).
 *
 * The three saves of `resource_notes` each write only their own column, as the
 * Postgres `upsert ... on conflict (user_id, resource_id)` did: saving the
 * canvas never clears the sections or the split position, and the other way
 * around. A missing row is created with the column defaults.
 */

import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { assertCanReadResource, canReadResource, ownInsert, ownRow, type SessionUser } from './lib/access';
import { fail } from './lib/errors';
import { userMutation, userQuery } from './lib/functions';
import { deleteRow, getRow, nowIso, patchRow, requireRow, toRow } from './lib/rows';

/**
 * The most a `resource_notes` document may hold, in bytes of JSON. Convex caps
 * a document at 1 MiB (docs.convex.dev/production/state/limits, plan 2.1); the
 * margin is for the other fields and the encoding. Postgres took up to 10 MB of
 * canvas (MAX_CANVAS_SIZE in src/lib/constants.ts): a save over this cap fails
 * `invalid` here instead of failing inside the database.
 */
const RESOURCE_NOTES_MAX_BYTES = 1_000_000;

function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value ?? null)).length;
}

/** The user's `resource_notes` row for this resource, or null. */
async function ownNotes(ctx: Pick<QueryCtx, 'db'>, user: SessionUser, resource_id: string) {
  return await ctx.db
    .query('resource_notes')
    .withIndex('by_user_resource', (q) => q.eq('user_id', user.id).eq('resource_id', resource_id))
    .unique();
}

type NotesColumns = Partial<Pick<Doc<'resource_notes'>, 'sections' | 'canvas_data' | 'split_position'>>;

/** Upsert one column group of the user's notes for a resource the user may read. */
async function saveNotes(ctx: MutationCtx, user: SessionUser, resource_id: string, columns: NotesColumns) {
  assertCanReadResource(await getRow(ctx, 'resources', resource_id), user);
  const existing = await ownNotes(ctx, user, resource_id);
  const next = { sections: existing?.sections ?? [], canvas_data: existing?.canvas_data ?? null, ...columns };
  if (jsonBytes(next.sections) + jsonBytes(next.canvas_data) > RESOURCE_NOTES_MAX_BYTES) {
    fail('invalid', 'notes too large');
  }
  if (existing) await patchRow(ctx, 'resource_notes', existing, columns);
  else await ownInsert(ctx, 'resource_notes', user, { resource_id, ...columns });
  return null;
}

// ---------------------------------------------------------------------------
// section_annotations
// ---------------------------------------------------------------------------

/** The user's annotations on a section, oldest first. */
export const annotations = userQuery({
  args: { section_id: v.string() },
  handler: async (ctx, { section_id }) => {
    const docs = await ctx.db
      .query('section_annotations')
      .withIndex('by_user_section', (q) => q.eq('user_id', ctx.user.id).eq('section_id', section_id))
      .order('asc')
      .collect();
    return docs.map(toRow);
  },
});

/** A highlight or a free note on an existing section, for the signed-in user. */
export const createAnnotation = userMutation({
  args: {
    section_id: v.string(),
    selected_text: v.string(),
    prefix: v.string(),
    suffix: v.string(),
    segment_index: v.number(),
    note: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { section_id, ...values }) => {
    await requireRow(ctx, 'resource_sections', section_id);
    return toRow(await ownInsert(ctx, 'section_annotations', ctx.user, { section_id, ...values }));
  },
});

/** Change the note of one of the user's annotations. */
export const updateAnnotation = userMutation({
  args: { annotation_id: v.string(), note: v.union(v.string(), v.null()) },
  handler: async (ctx, { annotation_id, note }) => {
    const doc = await ownRow(ctx, 'section_annotations', annotation_id, ctx.user);
    // section_annotations had no updated_at trigger: the route set it, so this does.
    return toRow(await patchRow(ctx, 'section_annotations', doc, { note, updated_at: nowIso() }));
  },
});

/** Delete one of the user's annotations. Someone else's, or a missing one, is `not_found`. */
export const removeAnnotation = userMutation({
  args: { annotation_id: v.string() },
  handler: async (ctx, { annotation_id }) => {
    await deleteRow(ctx, await ownRow(ctx, 'section_annotations', annotation_id, ctx.user));
    return null;
  },
});

// ---------------------------------------------------------------------------
// resource_notes
// ---------------------------------------------------------------------------

/** The structured note sections the user keeps for a resource (empty without a row). */
export const sections = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const doc = await ownNotes(ctx, ctx.user, resource_id);
    return (doc?.sections ?? []) as unknown[];
  },
});

export const saveSections = userMutation({
  args: { resource_id: v.string(), sections: v.array(v.any()) },
  handler: async (ctx, { resource_id, sections }) => saveNotes(ctx, ctx.user, resource_id, { sections }),
});

export const saveCanvas = userMutation({
  args: { resource_id: v.string(), canvas_data: v.any() },
  handler: async (ctx, { resource_id, canvas_data }) =>
    saveNotes(ctx, ctx.user, resource_id, { canvas_data: canvas_data ?? null }),
});

export const saveLayout = userMutation({
  args: { resource_id: v.string(), split_position: v.number() },
  handler: async (ctx, { resource_id, split_position }) => {
    if (!Number.isInteger(split_position) || split_position < 20 || split_position > 80) fail('invalid');
    return saveNotes(ctx, ctx.user, resource_id, { split_position });
  },
});

/**
 * Everything the study page (src/app/resource/[resourceId]/page.tsx) reads, in
 * one call (plan 3.1.4): the resource, if the user may read it (family D); the
 * user's canvas and split position; and whether the lesson has practice drills
 * (lesson_drills is content, family C). Null when the resource is not readable.
 */
export const studyPage = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const resource = await getRow(ctx, 'resources', resource_id);
    if (!resource || !canReadResource(resource, ctx.user)) return null;
    const [notes, drill] = await Promise.all([
      ownNotes(ctx, ctx.user, resource_id),
      ctx.db
        .query('lesson_drills')
        .withIndex('by_resource_priority', (q) => q.eq('resource_id', resource_id))
        .first(),
    ]);
    return {
      resource: {
        title: resource.title,
        url: resource.url,
        start_page: resource.start_page,
        end_page: resource.end_page,
      },
      canvas_data: (notes?.canvas_data ?? null) as unknown,
      split_position: notes?.split_position ?? 50,
      has_drills: drill !== null,
    };
  },
});

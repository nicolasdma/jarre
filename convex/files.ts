/**
 * The "files" domain: lesson audio in Convex file storage (plan 3.5).
 *
 * `lesson_audio` is family C: any signed-in, allow-listed user gets the URL of
 * a drill's audio (it replaces `lesson_audio_authenticated_read` on
 * `storage.objects`), and only the service writes it (scripts/seed-lesson.ts).
 *
 * Uploading is three steps, because the bytes never pass through a function's
 * arguments:
 *
 *   1. `beginAudioUpload(path, sha256)`: nothing to do if this path already
 *      holds these bytes; the path pointed at a blob already stored with
 *      these bytes under another path; otherwise an upload URL.
 *   2. The caller POSTs the bytes to that URL and gets a storage id
 *      (src/data/convex/files.ts).
 *   3. `registerAudio(...)`: checks the blob is the one announced and points
 *      the path at it. The blob the path held before is deleted when no other
 *      path uses it.
 *
 * The URL Convex hands out does not expire (plan 3.5): the signed-URL cache of
 * the Supabase version is gone.
 */

import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { fail } from './lib/errors';
import { serviceMutation, userQuery } from './lib/functions';
import { insertRow, patchRow } from './lib/rows';

/** The most paths one call resolves: a lesson has a few dozen drills; this is a guard, not a page size. */
export const MAX_AUDIO_PATHS = 500;
/** The feed asks for at most this many drills at once (src/app/api/feed/sign-audio). */
export const MAX_DRILL_SLUGS = 40;

const SHA256_HEX = /^[0-9a-f]{64}$/;

async function audioByPath(ctx: Pick<QueryCtx, 'db'>, path: string): Promise<Doc<'lesson_audio'> | null> {
  return await ctx.db
    .query('lesson_audio')
    .withIndex('by_path', (q) => q.eq('path', path))
    .unique();
}

/** Convex's `_storage.sha256` is base64; ours is the hex every tool prints. */
function hexToBase64(hex: string): string {
  let binary = '';
  for (let i = 0; i < hex.length; i += 2) binary += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  return btoa(binary);
}

function assertUpload(path: string, sha256: string): void {
  if (!path) fail('invalid', 'path is required');
  if (!SHA256_HEX.test(sha256)) fail('invalid', 'sha256 must be 64 lowercase hex characters');
}

interface StoredBlob {
  storage_id: Id<'_storage'>;
  sha256: string;
  bytes: number;
  content_type: string;
}

/** Point `path` at a stored blob, and drop the blob it held before if nothing else uses it. */
async function pointPathAt(ctx: MutationCtx, path: string, blob: StoredBlob): Promise<void> {
  const existing = await audioByPath(ctx, path);
  if (!existing) {
    await insertRow(ctx, 'lesson_audio', { path, ...blob });
    return;
  }
  const previous = existing.storage_id;
  await patchRow(ctx, 'lesson_audio', existing, blob);
  if (previous === blob.storage_id) return;
  const stillUsed = await ctx.db
    .query('lesson_audio')
    .withIndex('by_sha256', (q) => q.eq('sha256', existing.sha256))
    .filter((q) => q.eq(q.field('storage_id'), previous))
    .first();
  if (!stillUsed) await ctx.storage.delete(previous);
}

/**
 * URLs of stored audio, by path. A path with no stored audio is left out, as
 * `createSignedUrls` left out a missing object.
 */
export const audioUrls = userQuery({
  args: { paths: v.array(v.string()) },
  handler: async (ctx, { paths }) => {
    const unique = [...new Set(paths)];
    if (unique.length > MAX_AUDIO_PATHS) fail('invalid', `at most ${MAX_AUDIO_PATHS} paths`);
    const out: { path: string; url: string }[] = [];
    for (const path of unique) {
      const row = await audioByPath(ctx, path);
      if (!row) continue;
      const url = await ctx.storage.getUrl(row.storage_id);
      if (url) out.push({ path, url });
    }
    return out;
  },
});

/**
 * The audio URL of each drill of a lesson, by slug, in the order asked: null
 * for a slug the lesson does not have, or a drill without audio. One read for
 * the feed's refresh (src/app/api/feed/sign-audio). `lesson_drills` is family
 * C, like the audio.
 */
export const drillAudio = userQuery({
  args: { resource_id: v.string(), slugs: v.array(v.string()) },
  handler: async (ctx, { resource_id, slugs }) => {
    if (slugs.length > MAX_DRILL_SLUGS) fail('invalid', `at most ${MAX_DRILL_SLUGS} slugs`);
    const out: { slug: string; url: string | null }[] = [];
    for (const slug of slugs) {
      const drill = await ctx.db
        .query('lesson_drills')
        .withIndex('by_resource_slug', (q) => q.eq('resource_id', resource_id).eq('slug', slug))
        .unique();
      const audio = drill?.audio_path ? await audioByPath(ctx, drill.audio_path) : null;
      out.push({ slug, url: audio ? await ctx.storage.getUrl(audio.storage_id) : null });
    }
    return out;
  },
});

/**
 * Step 1 of an upload. `unchanged`: the path already holds these bytes.
 * `reused`: the bytes were stored under another path, and this one now points
 * at them. `upload`: POST the bytes to `upload_url`, then call registerAudio.
 */
export const beginAudioUpload = serviceMutation({
  args: { path: v.string(), sha256: v.string(), bytes: v.number(), content_type: v.string() },
  handler: async (ctx, { path, sha256, bytes, content_type }) => {
    assertUpload(path, sha256);
    const current = await audioByPath(ctx, path);
    if (current && current.sha256 === sha256) return { kind: 'unchanged' as const, upload_url: null };
    const same = await ctx.db
      .query('lesson_audio')
      .withIndex('by_sha256', (q) => q.eq('sha256', sha256))
      .first();
    if (same) {
      await pointPathAt(ctx, path, { storage_id: same.storage_id, sha256, bytes, content_type });
      return { kind: 'reused' as const, upload_url: null };
    }
    return { kind: 'upload' as const, upload_url: await ctx.storage.generateUploadUrl() };
  },
});

/**
 * Step 3 of an upload: the blob must be the one announced, byte for byte.
 * A failed check rolls the whole mutation back, so the mismatched blob stays
 * unreferenced; the next upload of the right bytes stores a new one.
 */
export const registerAudio = serviceMutation({
  args: {
    path: v.string(),
    storage_id: v.id('_storage'),
    sha256: v.string(),
    bytes: v.number(),
    content_type: v.string(),
  },
  handler: async (ctx, { path, storage_id, sha256, bytes, content_type }) => {
    assertUpload(path, sha256);
    const stored = await ctx.db.system.get(storage_id);
    if (!stored) fail('not_found', `storage ${storage_id}`);
    if (stored.sha256 !== hexToBase64(sha256) || stored.size !== bytes) {
      fail('invalid', `${path}: the uploaded bytes are not the ones announced`);
    }
    await pointPathAt(ctx, path, { storage_id, sha256, bytes, content_type });
    return null;
  },
});

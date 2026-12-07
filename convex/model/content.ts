/**
 * The version of a lesson's shared content (plan 3.6.5): a counter on the
 * resource that every service mutation writing content of that lesson bumps
 * (sections, quizzes, drills, segments, concepts, translations). It replaces
 * the SQL function `lesson_content_version`, an md5 over all of it; the cache
 * of src/lib/lessons/lesson-content.ts keys on it.
 *
 * Shared file: the signature is fixed after phase 0 (plan 3.7).
 */

import type { MutationCtx } from '../_generated/server';
import { getRow, patchRow } from '../lib/rows';

/** Bump the version. Returns the new one, or null if the resource does not exist. */
export async function bumpVersion(ctx: Pick<MutationCtx, 'db'>, resource_id: string): Promise<number | null> {
  const resource = await getRow(ctx, 'resources', resource_id);
  if (!resource) return null;
  const content_version = resource.content_version + 1;
  await patchRow(ctx, 'resources', resource, { content_version });
  return content_version;
}

/**
 * What the Postgres trigger `set_resource_curriculum_source` derived: a
 * resource with a creator is user generated, one without is core. Every
 * insert or update of `resources` passes its row through here.
 */
export function curriculumSourceFor(created_by: string | null): 'core' | 'user_generated' {
  return created_by === null ? 'core' : 'user_generated';
}

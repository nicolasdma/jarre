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
import { deleteRow, getRow, patchRow } from '../lib/rows';

/** Bump the version. Returns the new one, or null if the resource does not exist. */
export async function bumpVersion(ctx: Pick<MutationCtx, 'db'>, resource_id: string): Promise<number | null> {
  const resource = await getRow(ctx, 'resources', resource_id);
  if (!resource) return null;
  const content_version = resource.content_version + 1;
  await patchRow(ctx, 'resources', resource, { content_version });
  return content_version;
}

/**
 * Keep `resources.section_count` and `drill_count` in step with the rows:
 * call it with how many sections or drills of the lesson were just inserted
 * (positive) or deleted (negative). A resource that does not exist is left alone.
 */
export async function countLessonParts(
  ctx: Pick<MutationCtx, 'db'>,
  resource_id: string,
  delta: { sections?: number; drills?: number },
): Promise<void> {
  const sections = delta.sections ?? 0;
  const drills = delta.drills ?? 0;
  if (sections === 0 && drills === 0) return;
  const resource = await getRow(ctx, 'resources', resource_id);
  if (!resource) return;
  await patchRow(ctx, 'resources', resource, {
    section_count: Math.max(0, resource.section_count + sections),
    drill_count: Math.max(0, resource.drill_count + drills),
  });
}

/**
 * What the Postgres trigger `set_resource_curriculum_source` derived: a
 * resource with a creator is user generated, one without is core. Every
 * insert or update of `resources` passes its row through here.
 */
export function curriculumSourceFor(created_by: string | null): 'core' | 'user_generated' {
  return created_by === null ? 'core' : 'user_generated';
}

/**
 * Whether Postgres refused to delete this section because of what learners
 * did in it: its voice sessions went with it (ON DELETE CASCADE), and an
 * evaluation that refers to one of them has a foreign key without ON DELETE,
 * so that DELETE failed.
 */
export async function sectionHeldByEvaluation(ctx: Pick<MutationCtx, 'db'>, section_id: string): Promise<boolean> {
  const sessions = ctx.db.query('voice_sessions').withIndex('by_section', (q) => q.eq('section_id', section_id));
  for await (const session of sessions) {
    const evaluation = await ctx.db
      .query('evaluations')
      .withIndex('by_voice_session', (q) => q.eq('voice_session_id', session.id))
      .first();
    if (evaluation) return true;
  }
  return false;
}

/**
 * What Postgres did to the learners' rows of a section when the section was
 * deleted. ON DELETE CASCADE: its annotations and its voice sessions, with
 * their transcripts and the evidence digested from them. ON DELETE SET NULL:
 * `section_id` of exercise results and of the remaining evidence. Call it
 * before deleting the section, after `sectionHeldByEvaluation` said no.
 */
export async function releaseSectionLearnerRows(ctx: Pick<MutationCtx, 'db'>, section_id: string): Promise<void> {
  const annotations = await ctx.db
    .query('section_annotations')
    .withIndex('by_section', (q) => q.eq('section_id', section_id))
    .collect();
  for (const annotation of annotations) await deleteRow(ctx, annotation);

  const sessions = await ctx.db
    .query('voice_sessions')
    .withIndex('by_section', (q) => q.eq('section_id', section_id))
    .collect();
  for (const session of sessions) {
    const transcripts = await ctx.db
      .query('voice_transcripts')
      .withIndex('by_session_time', (q) => q.eq('session_id', session.id))
      .collect();
    for (const line of transcripts) await deleteRow(ctx, line);
    const digested = await ctx.db
      .query('learner_evidence')
      .withIndex('by_session', (q) => q.eq('session_id', session.id))
      .collect();
    for (const evidence of digested) await deleteRow(ctx, evidence);
    await deleteRow(ctx, session);
  }

  const results = await ctx.db
    .query('exercise_results')
    .withIndex('by_section', (q) => q.eq('section_id', section_id))
    .collect();
  for (const result of results) await patchRow(ctx, 'exercise_results', result, { section_id: null });

  const evidence = await ctx.db
    .query('learner_evidence')
    .withIndex('by_section', (q) => q.eq('section_id', section_id))
    .collect();
  for (const row of evidence) await patchRow(ctx, 'learner_evidence', row, { section_id: null });
}

/**
 * Setting a concept's mastery level: `concept_progress` (one row per user and
 * concept) and its `mastery_history` entry, together. Today these are two
 * separate writes in four places (save-results.ts, apply-schedule.ts,
 * voice-teach-score, projects/update-status).
 *
 * Shared file: the signature is fixed after phase 0 (plan 3.7).
 */

import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { insertRow, patchRow, type Row } from '../lib/rows';

export type MasteryLevel = Row<'concept_progress'>['level'];

export interface MasteryTrigger {
  type: Row<'mastery_history'>['trigger_type'];
  /** What caused it: an evaluation id, a card id, a project id. */
  id?: string | null;
}

/** Columns of concept_progress a level change may set along with the level. */
export type MasteryExtras = Partial<
  Pick<Row<'concept_progress'>, 'last_evaluated_at' | 'level_1_score' | 'level_2_project_id' | 'level_3_score'>
>;

export interface SetConceptLevelResult {
  old_level: MasteryLevel;
  new_level: MasteryLevel;
  progress: Doc<'concept_progress'>;
}

export async function conceptProgressOf(
  ctx: Pick<MutationCtx, 'db'>,
  user_id: string,
  concept_id: string,
): Promise<Doc<'concept_progress'> | null> {
  return await ctx.db
    .query('concept_progress')
    .withIndex('by_user_concept', (q) => q.eq('user_id', user_id).eq('concept_id', concept_id))
    .unique();
}

/**
 * Write the level (creating the progress row if the user never touched the
 * concept) and one history entry from the old level to the new one. The
 * history entry is written on every call, as the four call sites do today:
 * the caller decides whether a level that does not change is worth recording.
 */
export async function setConceptLevel(
  ctx: Pick<MutationCtx, 'db'>,
  user_id: string,
  concept_id: string,
  level: MasteryLevel,
  trigger: MasteryTrigger,
  extras: MasteryExtras = {},
): Promise<SetConceptLevelResult> {
  const existing = await conceptProgressOf(ctx, user_id, concept_id);
  const old_level: MasteryLevel = existing?.level ?? '0';

  const progress = existing
    ? await patchRow(ctx, 'concept_progress', existing, { level, ...extras })
    : await insertRow(ctx, 'concept_progress', { user_id, concept_id, level, ...extras });

  await insertRow(ctx, 'mastery_history', {
    user_id,
    concept_id,
    old_level,
    new_level: level,
    trigger_type: trigger.type,
    trigger_id: trigger.id ?? null,
  });

  return { old_level, new_level: level, progress };
}

/**
 * Access rules: what the 126 RLS policies did, as six families (plan 1.4, 3.4).
 * Every public function applies the rule of each table it touches; the map
 * policy by policy is docs/plan/2026-12-07-mapa-rls.md.
 *
 *   A  own row            read by an index that starts with `user_id` = ctx.user.id;
 *                         insert with `ownInsert` (user_id from the session, never
 *                         from the arguments); change or delete after `ownRow`.
 *   B  own through parent `ownsParent` on the parent before touching the child.
 *   C  content            any userQuery reads; writes exist only as serviceMutation.
 *   D  base or own        `canReadResource`; lists read two index ranges
 *                         (created_by null, created_by = ctx.user.id).
 *   E  service only       the function exists only as serviceQuery/serviceMutation.
 *   F  own read           userQuery by `user_id`; writes are serviceMutation
 *                         (learner_evidence: the user may also delete an own row).
 *
 * The names of plan 3.4, where they live: `ownRows` is a read by a `user_id`
 * index plus `ownRow`/`ownInsert`/`assertOwner`; `ownsParent` and
 * `canReadResource` are below; `contentRead` and `serviceOnly` are not
 * functions but the choice of wrapper (userQuery to read content, no
 * userMutation that writes it; service wrappers only).
 *
 * Shared file: closed in phase 0 (plan 5.1).
 */

import type { Doc, TableNames } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { parseAllowedUserIds } from '../../src/lib/api/allow-list';
import { fail } from './errors';
import { getRow, insertRow, type InsertValues, type KeyedTable } from './rows';

/** The signed-in, allow-listed user a userQuery or userMutation runs for. */
export interface SessionUser {
  /** The user's id of always (the UUID every `user_id` holds). */
  id: string;
  email: string | null;
}

export type AccessFamily = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

/**
 * The family of every table. A new table does not compile until it is listed:
 * no table exists without a rule.
 */
export const ACCESS_FAMILY = {
  // A: own row
  concept_progress: 'A',
  consumption_log: 'A',
  evaluations: 'A',
  exercise_results: 'A',
  insight_suggestions: 'A',
  learn_progress: 'A',
  learner_concept_memory: 'A',
  mastery_history: 'A',
  pipeline_jobs: 'A',
  project_progress: 'A',
  resource_notes: 'A',
  review_schedule: 'A',
  review_stats: 'A',
  section_annotations: 'A',
  user_profiles: 'A',
  user_resources: 'A',
  voice_sessions: 'A',
  interview_reports: 'A',
  xp_events: 'A',
  // B: own through the parent
  evaluation_questions: 'B',
  evaluation_responses: 'B',
  user_resource_concepts: 'B',
  user_resource_bodies: 'B',
  voice_transcripts: 'B',
  pipeline_stage_outputs: 'B',
  // C: content
  concepts: 'C',
  concept_cards: 'C',
  concept_prerequisites: 'C',
  curriculum_phase_metadata: 'C',
  inline_quizzes: 'C',
  lesson_audio: 'C',
  lesson_drills: 'C',
  project_concepts: 'C',
  projects: 'C',
  question_bank: 'C',
  quiz_translations: 'C',
  resource_concepts: 'C',
  resource_sections: 'C',
  resource_translations: 'C',
  section_translations: 'C',
  video_segments: 'C',
  // D: base or own
  resources: 'D',
  resource_bodies: 'D',
  // E: service only
  processed_lemonsqueezy_events: 'E',
  processed_stripe_events: 'E',
  voice_session_traces: 'E',
  // F: own read, service write
  learner_evidence: 'F',
  token_usage: 'F',
  usage_daily: 'F',
  voice_daily: 'F',
} as const satisfies Record<TableNames, AccessFamily>;

/** Tables whose rows carry `user_id`. */
export type OwnedTable = {
  [T in TableNames]: Doc<T> extends { user_id: string } ? T : never;
}[TableNames];

/** Whether this id is on the account allow-list (src/lib/api/allow-list.ts is the one owner of the rule). */
export function isAllowedUserId(userId: string, raw: string | undefined): boolean {
  const allowed = parseAllowedUserIds(raw);
  return allowed === 'any' || allowed.has(userId.toLowerCase());
}

/** Family A: the row is the user's, or `not_found` (as with RLS, someone else's row does not exist). */
export function assertOwner<R extends { user_id: string }>(row: R | null, user: SessionUser): R {
  if (!row || row.user_id !== user.id) fail('not_found');
  return row;
}

/** Family A: the user's row with this id, before changing or deleting it. */
export async function ownRow<T extends KeyedTable & OwnedTable>(
  ctx: Pick<QueryCtx, 'db'>,
  table: T,
  id: string,
  user: SessionUser,
): Promise<Doc<T>> {
  const doc = (await getRow(ctx, table, id)) as unknown as { user_id: string } | null;
  return assertOwner(doc, user) as unknown as Doc<T>;
}

/** Family A: insert a row for the user. `user_id` comes from the session, never from the caller. */
export async function ownInsert<T extends OwnedTable>(
  ctx: Pick<MutationCtx, 'db'>,
  table: T,
  user: SessionUser,
  values: Omit<InsertValues<T>, 'user_id'>,
): Promise<Doc<T>> {
  return insertRow(ctx, table, { ...values, user_id: user.id } as unknown as InsertValues<T>);
}

/** Family B: the parent row, which must be the user's, before reading or writing its children. */
export async function ownsParent<T extends KeyedTable & OwnedTable>(
  ctx: Pick<QueryCtx, 'db'>,
  parentTable: T,
  parentId: string,
  user: SessionUser,
): Promise<Doc<T>> {
  return ownRow(ctx, parentTable, parentId, user);
}

/** Family D: a base resource (no creator) or one the user created. */
export function canReadResource(
  resource: Pick<Doc<'resources'>, 'created_by'>,
  user: SessionUser,
): boolean {
  return resource.created_by === null || resource.created_by === user.id;
}

/** Family D: the resource if the user may read it, or `not_found`. */
export function assertCanReadResource<R extends Pick<Doc<'resources'>, 'created_by'>>(
  resource: R | null,
  user: SessionUser,
): R {
  if (!resource || !canReadResource(resource, user)) fail('not_found');
  return resource;
}

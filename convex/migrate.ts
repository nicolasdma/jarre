/**
 * The one-shot import of the data that lives in Supabase (plan 4.2), driven by
 * scripts/migrate/import.ts and checked by scripts/migrate/verify.ts. Internal
 * functions only: nothing outside the deployment can call them, not even with
 * the service key. The scripts call them with the deployment's admin key
 * (CONVEX_DEPLOY_KEY in the cloud, the local backend's admin key in a
 * rehearsal), the way `npx convex run` does (scripts/migrate/lib/target.ts).
 * A leaked JARRE_SERVICE_KEY therefore cannot read every table or overwrite
 * any row. The module is deleted in the cleanup, a week after the cut
 * (plan 5.4.5).
 *
 * Rows are written exactly as the script hands them over: no column defaults,
 * no `updated_at` touch, no domain rules. That is why this file does not go
 * through `insertRow` / `patchRow` (convex/lib/rows.ts): an import has to keep
 * `updated_at` and every default-looking value as Supabase had them, so that
 * verify can compare row against row. Convex still validates every document
 * against the schema on insert and replace.
 *
 * Every write is an upsert by the table's key (MIGRATION_KEYS): running the
 * same import twice leaves the same documents, with the same `_id`s, so the
 * login accounts that point at `user_profiles` survive a second pass.
 */

import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from './_generated/server';
import { fail } from './lib/errors';
import { toRow } from './lib/rows';

/**
 * How each imported table finds the stored copy of a row: an index whose
 * leading fields are the row's key. The key is the Postgres primary key (the
 * domain `id`, or the columns of a composite key) and, for the tables the
 * import derives, the fields they are grouped by.
 */
export const MIGRATION_KEYS = {
  // account
  user_profiles: { index: 'by_id_key', fields: ['id'] },
  token_usage: { index: 'by_id_key', fields: ['id'] },
  processed_stripe_events: { index: 'by_event', fields: ['event_id'] },
  processed_lemonsqueezy_events: { index: 'by_event', fields: ['event_id'] },
  usage_daily: { index: 'by_user_day', fields: ['user_id', 'day', 'category'] },
  // content
  concepts: { index: 'by_id_key', fields: ['id'] },
  concept_prerequisites: { index: 'by_concept', fields: ['concept_id', 'prerequisite_id'] },
  resources: { index: 'by_id_key', fields: ['id'] },
  resource_bodies: { index: 'by_resource', fields: ['resource_id'] },
  resource_concepts: { index: 'by_resource', fields: ['resource_id', 'concept_id'] },
  resource_sections: { index: 'by_id_key', fields: ['id'] },
  inline_quizzes: { index: 'by_id_key', fields: ['id'] },
  video_segments: { index: 'by_id_key', fields: ['id'] },
  lesson_drills: { index: 'by_id_key', fields: ['id'] },
  question_bank: { index: 'by_id_key', fields: ['id'] },
  concept_cards: { index: 'by_id_key', fields: ['id'] },
  projects: { index: 'by_id_key', fields: ['id'] },
  project_concepts: { index: 'by_project', fields: ['project_id', 'concept_id'] },
  curriculum_phase_metadata: { index: 'by_track_phase', fields: ['track', 'phase'] },
  // translations
  section_translations: { index: 'by_id_key', fields: ['id'] },
  resource_translations: { index: 'by_id_key', fields: ['id'] },
  quiz_translations: { index: 'by_id_key', fields: ['id'] },
  // progress
  concept_progress: { index: 'by_id_key', fields: ['id'] },
  mastery_history: { index: 'by_id_key', fields: ['id'] },
  learn_progress: { index: 'by_id_key', fields: ['id'] },
  project_progress: { index: 'by_id_key', fields: ['id'] },
  exercise_results: { index: 'by_id_key', fields: ['id'] },
  xp_events: { index: 'by_id_key', fields: ['id'] },
  // review
  review_schedule: { index: 'by_id_key', fields: ['id'] },
  review_stats: { index: 'by_user', fields: ['user_id'] },
  // evaluations
  evaluations: { index: 'by_id_key', fields: ['id'] },
  evaluation_questions: { index: 'by_id_key', fields: ['id'] },
  evaluation_responses: { index: 'by_id_key', fields: ['id'] },
  // voice
  voice_sessions: { index: 'by_id_key', fields: ['id'] },
  voice_transcripts: { index: 'by_id_key', fields: ['id'] },
  learner_concept_memory: { index: 'by_id_key', fields: ['id'] },
  learner_evidence: { index: 'by_id_key', fields: ['id'] },
  voice_daily: { index: 'by_user_day', fields: ['user_id', 'day'] },
  // notes
  section_annotations: { index: 'by_id_key', fields: ['id'] },
  resource_notes: { index: 'by_id_key', fields: ['id'] },
  // own resources
  user_resources: { index: 'by_id_key', fields: ['id'] },
  user_resource_bodies: { index: 'by_user_resource', fields: ['user_resource_id'] },
  user_resource_concepts: { index: 'by_id_key', fields: ['id'] },
  consumption_log: { index: 'by_id_key', fields: ['id'] },
  insight_suggestions: { index: 'by_id_key', fields: ['id'] },
  pipeline_jobs: { index: 'by_id_key', fields: ['id'] },
  // files (written by recordAudio, keyed by the bucket path)
  lesson_audio: { index: 'by_path', fields: ['path'] },
} as const satisfies Partial<Record<TableNames, { index: string; fields: readonly string[] }>>;

export type MigratedTable = keyof typeof MIGRATION_KEYS;
export type RowTable = Exclude<MigratedTable, 'lesson_audio'>;

const MIGRATED_TABLES = Object.keys(MIGRATION_KEYS) as MigratedTable[];
/** The tables upsertBatch writes: every migrated table but lesson_audio, which recordAudio owns. */
const ROW_TABLES = MIGRATED_TABLES.filter((t): t is RowTable => t !== 'lesson_audio');

const tableArg = v.union(...MIGRATED_TABLES.map((t) => v.literal(t)));
const rowTableArg = v.union(...ROW_TABLES.map((t) => v.literal(t)));

type AnyDoc = Doc<TableNames> & Record<string, unknown>;

/** The stored document with this key, or null. Two documents with one key is a broken import. */
async function findByKey(ctx: Pick<QueryCtx, 'db'>, table: MigratedTable, row: Record<string, unknown>): Promise<AnyDoc | null> {
  const { index, fields } = MIGRATION_KEYS[table];
  for (const field of fields) {
    if (row[field] === undefined) fail('invalid', `${table}: row without key field ${field}`);
  }
  /* eslint-disable @typescript-eslint/no-explicit-any -- generic table and index: MIGRATION_KEYS is the contract */
  const query = (ctx.db.query(table) as any).withIndex(index, (q: any) =>
    (fields as readonly string[]).reduce((acc: any, f: string) => acc.eq(f, row[f]), q),
  );
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const found = (await query.take(2)) as AnyDoc[];
  if (found.length > 1) fail('invalid', `${table}: two documents with key ${fields.map((f) => String(row[f])).join('/')}`);
  return found[0] ?? null;
}

/** Deep equality of two stored values, ignoring object key order. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => sameValue(x, bb[i]));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined);
  const kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameValue(ra[k], rb[k]));
}

type WriteResult = 'inserted' | 'replaced' | 'unchanged';

async function writeRow(ctx: Pick<MutationCtx, 'db'>, table: RowTable, row: Record<string, unknown>): Promise<WriteResult> {
  const existing = await findByKey(ctx, table, row);
  if (!existing) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- generic table; the schema validates the document
    await ctx.db.insert(table, row as any);
    return 'inserted';
  }
  if (sameValue(toRow(existing), row)) return 'unchanged';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- generic table; the schema validates the document
  await ctx.db.replace(existing._id, row as any);
  return 'replaced';
}

/**
 * Upsert a batch of rows of one table, each by its key. The script keeps a
 * batch under 200 rows and 4 MiB (plan 4.2), well inside a mutation's limits.
 */
export const upsertBatch = internalMutation({
  args: { table: rowTableArg, rows: v.array(v.any()) },
  handler: async (ctx, { table, rows }) => {
    const counts = { inserted: 0, replaced: 0, unchanged: 0 };
    for (const row of rows as unknown[]) {
      if (row === null || typeof row !== 'object' || Array.isArray(row)) fail('invalid', `${table}: a row is not an object`);
      counts[await writeRow(ctx, table, row as Record<string, unknown>)]++;
    }
    return counts;
  },
});

/**
 * Delete the documents with these keys: the rows that the export no longer
 * has (deleted in Supabase after a rehearsal). The script calls it only with
 * `--prune`. Deleting a lesson_audio entry also deletes its stored file.
 */
export const deleteKeys = internalMutation({
  args: { table: tableArg, keys: v.array(v.any()) },
  handler: async (ctx, { table, keys }) => {
    let deleted = 0;
    for (const key of keys as Record<string, unknown>[]) {
      const doc = await findByKey(ctx, table, key);
      if (!doc) continue;
      if (table === 'lesson_audio') await ctx.storage.delete((doc as unknown as Doc<'lesson_audio'>).storage_id);
      await ctx.db.delete(doc._id);
      deleted++;
    }
    return deleted;
  },
});

/**
 * One page of a table, as rows (no `_id`, no `_creationTime`), for verify and
 * for the import's skip and prune decisions. A lesson_audio row also carries
 * what file storage says about the stored file (`stored_sha256` in hex and
 * `stored_bytes`), so verify checks the bytes that really landed.
 */
export const dump = internalQuery({
  args: { table: tableArg, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { table, paginationOpts }) => {
    const result = await ctx.db.query(table).paginate(paginationOpts);
    const page: Record<string, unknown>[] = [];
    for (const doc of result.page as AnyDoc[]) {
      const row: Record<string, unknown> = toRow(doc);
      if (table === 'lesson_audio') {
        const file = await ctx.db.system.get(doc.storage_id as Id<'_storage'>);
        row.stored_sha256 = file ? toHex(file.sha256) : null;
        row.stored_bytes = file ? file.size : null;
      }
      page.push(row);
    }
    return { page, isDone: result.isDone, continueCursor: result.continueCursor };
  },
});

/** A URL the script POSTs one audio file to; the answer carries its storage id. */
export const generateUploadUrl = internalMutation({
  args: {},
  handler: async (ctx) => await ctx.storage.generateUploadUrl(),
});

/**
 * Register an uploaded audio file under its bucket path (plan 3.5). The same
 * path with the same bytes is left alone; a path whose bytes changed points to
 * the new file and the old one is deleted. Bytes that do not match the sha256
 * the export measured are refused.
 */
export const recordAudio = internalMutation({
  args: {
    path: v.string(),
    storage_id: v.id('_storage'),
    sha256: v.string(),
    bytes: v.number(),
    content_type: v.string(),
    created_at: v.string(),
  },
  handler: async (ctx, entry): Promise<WriteResult> => {
    const stored = await ctx.db.system.get(entry.storage_id);
    if (!stored) fail('not_found', `storage ${entry.storage_id}`);
    if (toHex(stored.sha256) !== entry.sha256) fail('invalid', `${entry.path}: stored bytes do not match sha256`);
    const existing = (await findByKey(ctx, 'lesson_audio', entry)) as Doc<'lesson_audio'> | null;
    if (!existing) {
      await ctx.db.insert('lesson_audio', entry);
      return 'inserted';
    }
    if (sameValue(toRow(existing), entry)) return 'unchanged';
    if (existing.storage_id !== entry.storage_id) await ctx.storage.delete(existing.storage_id);
    await ctx.db.replace(existing._id, entry);
    return 'replaced';
  },
});

/** A sha256 as hex. File storage reports it in base64; Jarre keeps hex, the way the seed computes it. */
function toHex(digest: string): string {
  if (/^[0-9a-f]{64}$/i.test(digest)) return digest.toLowerCase();
  const bin = atob(digest);
  let hex = '';
  for (let i = 0; i < bin.length; i++) hex += bin.charCodeAt(i).toString(16).padStart(2, '0');
  return hex;
}

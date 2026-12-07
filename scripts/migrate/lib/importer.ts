/**
 * The import (plan 4.2): the transformed rows, table by table in IMPORT_ORDER,
 * upserted in batches; then the audio files. Idempotent: a second run against
 * the same export writes nothing and uploads nothing. Resumable: a run that
 * stops halfway is finished by running it again.
 *
 * With `prune`, rows that Convex has and the export does not (deleted in
 * Supabase after a rehearsal) are deleted, so a second pass converges on the
 * export instead of only adding to it.
 */

import type { RowTable } from '../../../convex/migrate';
import { batches, dumpAll, type MigrationTarget, type WriteCounts } from './target';
import { IMPORT_ORDER, type TargetTable } from './tables';
import { keyFields, keyOf, type Doc, type FileEntry, type Transformed } from './transform';

export type TableResult = WriteCounts & { table: string; batches: number; deleted: number; ms: number };
export type FilesResult = { uploaded: number; replaced: number; unchanged: number; deleted: number; bytesUploaded: number; ms: number };
export type ImportResult = { tables: TableResult[]; files: FilesResult | null };

export type ImportOptions = {
  target: MigrationTarget;
  transformed: Transformed;
  files: FileEntry[];
  /** The bytes of one file of the export. */
  readFile: (path: string) => Promise<Uint8Array>;
  /** Only these tables (and 'lesson_audio' for the files); all when absent. */
  only?: ReadonlySet<string>;
  prune?: boolean;
  log?: (line: string) => void;
};

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function runImport(options: ImportOptions): Promise<ImportResult> {
  const { target, transformed, only, prune = false } = options;
  const log = options.log ?? (() => {});
  if (transformed.problems.some((p) => p.level === 'error')) {
    throw new Error('the export has rows that do not fit Convex: run the dry-run and fix them first');
  }
  const tables: TableResult[] = [];
  for (const table of IMPORT_ORDER) {
    if (only && !only.has(table)) continue;
    tables.push(await importTable(target, table, transformed.rows[table], prune, log));
  }
  const files = !only || only.has('lesson_audio') ? await importFiles(options, prune, log) : null;
  return { tables, files };
}

async function importTable(
  target: MigrationTarget,
  table: TargetTable,
  rows: Doc[],
  prune: boolean,
  log: (line: string) => void,
): Promise<TableResult> {
  const started = Date.now();
  const result: TableResult = { table, batches: 0, inserted: 0, replaced: 0, unchanged: 0, deleted: 0, ms: 0 };
  for (const batch of batches(rows)) {
    const counts = await target.upsertBatch(table as RowTable, batch);
    result.batches++;
    result.inserted += counts.inserted;
    result.replaced += counts.replaced;
    result.unchanged += counts.unchanged;
  }
  if (prune) {
    const wanted = new Set(rows.map((r) => keyOf(table, r)));
    const extra = (await dumpAll(target, table)).filter((r) => !wanted.has(keyOf(table, r)));
    for (const batch of batches(extra.map((r) => keyFields(table, r)))) {
      result.deleted += await target.deleteKeys(table, batch);
    }
  }
  result.ms = Date.now() - started;
  log(`${table}: ${rows.length} rows, ${result.inserted} new, ${result.replaced} changed, ${result.unchanged} same, ${result.deleted} deleted (${result.ms} ms)`);
  return result;
}

async function importFiles(options: ImportOptions, prune: boolean, log: (line: string) => void): Promise<FilesResult> {
  const { target, files, readFile } = options;
  const started = Date.now();
  const result: FilesResult = { uploaded: 0, replaced: 0, unchanged: 0, deleted: 0, bytesUploaded: 0, ms: 0 };
  const stored = new Map((await dumpAll(target, 'lesson_audio')).map((r) => [r.path as string, r]));
  for (const file of files) {
    const have = stored.get(file.path);
    if (
      have &&
      have.sha256 === file.sha256 &&
      have.stored_sha256 === file.sha256 &&
      have.bytes === file.bytes &&
      have.content_type === file.content_type &&
      have.created_at === file.created_at
    ) {
      result.unchanged++;
      continue;
    }
    const bytes = await readFile(file.path);
    const actual = await sha256Hex(bytes);
    if (actual !== file.sha256) throw new Error(`${file.path}: the exported file does not match its manifest sha256`);
    const storage_id = await target.storeFile(bytes, file.content_type);
    const outcome = await target.recordAudio({ ...file, storage_id });
    if (outcome === 'inserted') result.uploaded++;
    else result.replaced++;
    result.bytesUploaded += bytes.length;
  }
  if (prune) {
    const wanted = new Set(files.map((f) => f.path));
    const extra = [...stored.keys()].filter((p) => !wanted.has(p)).map((path) => ({ path }));
    for (const batch of batches(extra)) result.deleted += await target.deleteKeys('lesson_audio', batch);
  }
  result.ms = Date.now() - started;
  log(`lesson_audio: ${files.length} files, ${result.uploaded} uploaded, ${result.replaced} replaced, ${result.unchanged} same, ${result.deleted} deleted (${result.ms} ms)`);
  return result;
}

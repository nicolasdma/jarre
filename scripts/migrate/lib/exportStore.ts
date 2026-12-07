/**
 * The export folder (plan 4.2): what export.ts writes and import.ts and
 * verify.ts read. It holds real user data, so it always lives outside the
 * repository.
 *
 *   manifest.json                 counts, bytes and sha256 of everything below
 *   tables/<table>.jsonl          the Postgres rows as PostgREST returned them
 *   auth_users.jsonl              id, email, providers, dates (no hashes, no tokens)
 *   files/lesson-audio/<path>     the bucket's objects, byte for byte
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { SOURCE_TABLE_NAMES, type SourceTable } from './tables';
import type { AuthUser, ExportSnapshot, FileEntry, SourceRecord } from './transform';

export const MANIFEST_FORMAT = 'jarre-export/1';

export type TableManifest = { rows: number; bytes: number; sha256: string; maxRowBytes: number };
export type Manifest = {
  format: typeof MANIFEST_FORMAT;
  exportedAt: string;
  /** The Supabase host it was read from, without any key. */
  source: string;
  tables: Record<SourceTable, TableManifest>;
  authUsers: { count: number; sha256: string };
  files: FileEntry[];
  ms: Record<string, number>;
};

export const tableFile = (dir: string, table: string) => join(dir, 'tables', `${table}.jsonl`);
export const authFile = (dir: string) => join(dir, 'auth_users.jsonl');
export const audioFile = (dir: string, path: string) => join(dir, 'files', 'lesson-audio', ...path.split('/'));

export function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Refuse a folder inside any git working tree (this repository, the main
 * checkout, any other): the export is real user data and stays out of
 * version control (plan 4.2).
 */
export function assertOutsideRepo(dir: string): void {
  let current = resolve(dir);
  while (!existsSync(current)) current = dirname(current);
  current = realpathSync(current);
  for (;;) {
    if (existsSync(join(current, '.git'))) {
      throw new Error(`${dir} is inside the git working tree ${current}; the export holds user data and goes outside any repository`);
    }
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

function readJsonl<T>(path: string): T[] {
  const text = readFileSync(path, 'utf8');
  return text.split('\n').filter((line) => line.length > 0).map((line) => JSON.parse(line) as T);
}

/** Read an export, checking every table file against the manifest. */
export function readExport(dir: string): { manifest: Manifest; snapshot: ExportSnapshot; readFile: (path: string) => Promise<Uint8Array> } {
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
  if (manifest.format !== MANIFEST_FORMAT) throw new Error(`${dir}: not a ${MANIFEST_FORMAT} export`);
  const tables = {} as Record<SourceTable, SourceRecord[]>;
  for (const table of SOURCE_TABLE_NAMES) {
    const path = tableFile(dir, table);
    const text = readFileSync(path);
    if (sha256(text) !== manifest.tables[table]?.sha256) throw new Error(`${path}: does not match the manifest`);
    tables[table] = readJsonl<SourceRecord>(path);
    if (tables[table].length !== manifest.tables[table].rows) throw new Error(`${path}: row count does not match the manifest`);
  }
  const authText = readFileSync(authFile(dir));
  if (sha256(authText) !== manifest.authUsers.sha256) throw new Error('auth_users.jsonl: does not match the manifest');
  const authUsers = readJsonl<AuthUser>(authFile(dir));
  return {
    manifest,
    snapshot: { exportedAt: manifest.exportedAt, tables, authUsers, files: manifest.files },
    readFile: async (path: string) => new Uint8Array(await readFile(audioFile(dir, path))),
  };
}

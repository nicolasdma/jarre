#!/usr/bin/env tsx
/**
 * Export Jarre's live data from Supabase (plan 4.2). Read-only, always: the
 * only calls are SELECTs through PostgREST, a list and a download of the
 * lesson-audio bucket and the admin list of auth users. Nothing here can write.
 *
 *   node --env-file=<.env.local> node_modules/.bin/tsx scripts/migrate/export.ts --out <folder outside any repo>
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in the environment
 * (never printed). Writes the folder described in lib/exportStore.ts; the
 * folder must not exist yet or be empty, unless --overwrite.
 *
 * Reads only the 41 live tables (lib/tables.ts), never the 35 dead ones,
 * never `pipeline_jobs.stage_outputs`, never the source-documents bucket.
 */

import { createClient } from '@supabase/supabase-js';
import { createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { once } from 'node:events';
import {
  assertOutsideRepo,
  audioFile,
  authFile,
  MANIFEST_FORMAT,
  sha256,
  tableFile,
  type Manifest,
  type TableManifest,
} from './lib/exportStore';
import { SOURCE_TABLE_NAMES, SOURCE_TABLES, type SourceTable } from './lib/tables';
import type { AuthUser, FileEntry } from './lib/transform';

const PAGE = 1000;
const BUCKET = 'lesson-audio';
const DOWNLOADS_AT_ONCE = 4;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const out = arg('--out');
if (!out) {
  console.error('usage: export.ts --out <folder outside any repository> [--overwrite]');
  process.exit(2);
}
assertOutsideRepo(out);
if (existsSync(out) && readdirSync(out).length > 0) {
  if (!process.argv.includes('--overwrite')) {
    console.error(`${out} is not empty (use --overwrite to replace it)`);
    process.exit(2);
  }
  rmSync(out, { recursive: true });
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set (node --env-file=...)');
  process.exit(2);
}

const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

/**
 * The only Supabase operations this script has. Each is a read; keeping them
 * in one object makes "read-only" checkable by reading eleven lines.
 */
const read = {
  count: (table: SourceTable) => supabase.from(table).select('*', { count: 'exact', head: true }),
  page: (table: SourceTable, select: string, order: readonly string[], from: number) => {
    let q = supabase.from(table).select(select);
    for (const column of order) q = q.order(column, { ascending: true });
    return q.range(from, from + PAGE - 1);
  },
  users: (page: number) => supabase.auth.admin.listUsers({ page, perPage: 100 }),
  list: (prefix: string, offset: number) =>
    supabase.storage.from(BUCKET).list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } }),
  download: (path: string) => supabase.storage.from(BUCKET).download(path),
};

const ms: Record<string, number> = {};
async function timed<T>(name: string, step: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const result = await step();
  ms[name] = Date.now() - started;
  return result;
}

async function writeLines(path: string, rows: unknown[]): Promise<{ bytes: number; sha256: string; maxRowBytes: number }> {
  mkdirSync(dirname(path), { recursive: true });
  const lines = rows.map((r) => JSON.stringify(r));
  const text = lines.length ? `${lines.join('\n')}\n` : '';
  writeFileSync(path, text);
  return {
    bytes: Buffer.byteLength(text),
    sha256: sha256(text),
    maxRowBytes: lines.reduce((m, l) => Math.max(m, Buffer.byteLength(l)), 0),
  };
}

async function exportTable(table: SourceTable): Promise<TableManifest> {
  const spec = SOURCE_TABLES[table] as { pk: readonly string[]; select?: readonly string[] };
  const { count, error } = await read.count(table);
  if (error) throw new Error(`${table}: count failed: ${error.message}`);
  const rows: unknown[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error: pageError } = await read.page(table, spec.select ? spec.select.join(',') : '*', spec.pk, from);
    if (pageError) throw new Error(`${table}: read failed: ${pageError.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  if (rows.length !== count) throw new Error(`${table}: read ${rows.length} rows, count said ${count} (is Jarre in use?)`);
  const written = await writeLines(tableFile(out!, table), rows);
  console.log(`${table}: ${rows.length} rows, ${(written.bytes / 1024).toFixed(0)} kB`);
  return { rows: rows.length, ...written };
}

async function exportUsers(): Promise<AuthUser[]> {
  const users: AuthUser[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await read.users(page);
    if (error) throw new Error(`auth users: ${error.message}`);
    for (const u of data.users) {
      const providers = (u.app_metadata?.providers as string[] | undefined) ?? (u.identities ?? []).map((i) => i.provider);
      users.push({
        id: u.id,
        email: u.email ?? null,
        email_confirmed_at: u.email_confirmed_at ?? null,
        created_at: u.created_at,
        providers,
        display_name: (u.user_metadata?.display_name as string | undefined) ?? null,
      });
    }
    if (data.users.length < 100) return users;
  }
}

type Listed = { path: string; bytes: number; content_type: string; created_at: string };

async function listBucket(prefix = ''): Promise<Listed[]> {
  const found: Listed[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await read.list(prefix, offset);
    if (error) throw new Error(`list ${prefix || '/'}: ${error.message}`);
    for (const item of data ?? []) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) found.push(...(await listBucket(path)));
      else {
        const meta = (item.metadata ?? {}) as { size?: number; mimetype?: string };
        found.push({ path, bytes: meta.size ?? -1, content_type: meta.mimetype ?? 'application/octet-stream', created_at: item.created_at });
      }
    }
    if (!data || data.length < PAGE) return found;
  }
}

async function downloadAll(listed: Listed[]): Promise<FileEntry[]> {
  const entries: FileEntry[] = new Array(listed.length);
  let next = 0;
  let done = 0;
  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= listed.length) return;
      const item = listed[i];
      const { data, error } = await read.download(item.path);
      if (error || !data) throw new Error(`download ${item.path}: ${error?.message ?? 'no data'}`);
      const bytes = new Uint8Array(await data.arrayBuffer());
      const path = audioFile(out!, item.path);
      mkdirSync(dirname(path), { recursive: true });
      const stream = createWriteStream(path);
      stream.end(bytes);
      await once(stream, 'finish');
      if (item.bytes >= 0 && item.bytes !== bytes.length) throw new Error(`${item.path}: listed ${item.bytes} bytes, downloaded ${bytes.length}`);
      const created = new Date(item.created_at).toISOString();
      entries[i] = { path: item.path, bytes: bytes.length, sha256: sha256(bytes), content_type: item.content_type, created_at: created };
      if (++done % 50 === 0) console.log(`  ${done}/${listed.length} files`);
    }
  }
  await Promise.all(Array.from({ length: DOWNLOADS_AT_ONCE }, worker));
  return entries;
}

async function main() {
  const exportedAt = new Date().toISOString();
  mkdirSync(out!, { recursive: true });
  const tables = {} as Record<SourceTable, TableManifest>;
  await timed('tables', async () => {
    for (const table of SOURCE_TABLE_NAMES) tables[table] = await exportTable(table);
  });
  const users = await timed('auth users', exportUsers);
  const authWritten = await writeLines(authFile(out!), users);
  console.log(`auth users: ${users.length}`);
  const files = await timed('files', async () => {
    const listed = await listBucket();
    console.log(`${BUCKET}: ${listed.length} objects, downloading`);
    return await downloadAll(listed);
  });
  const manifest: Manifest = {
    format: MANIFEST_FORMAT,
    exportedAt,
    source: new URL(url!).host,
    tables,
    authUsers: { count: users.length, sha256: authWritten.sha256 },
    files,
    ms,
  };
  writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
  const total = Object.values(tables).reduce((s, t) => s + t.bytes, 0);
  const fileBytes = files.reduce((s, f) => s + f.bytes, 0);
  console.log(
    `done: ${SOURCE_TABLE_NAMES.length} tables, ${(total / 1024 / 1024).toFixed(1)} MB of rows, ` +
      `${files.length} files, ${(fileBytes / 1024 / 1024).toFixed(1)} MB (${JSON.stringify(ms)})`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

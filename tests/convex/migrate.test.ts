/**
 * The migration's write path on convex-test (plan 5.3, front M): the real
 * importer and verifier of scripts/migrate/ against convex/migrate.ts, with a
 * synthetic export. No backend, no network.
 *
 * convex-test does not apply Convex's size limits (plan 6.1); the dry-run
 * checks those, and the rehearsal against the local backend repeats them.
 */

import { describe, expect, it } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import type { MigratedTable, RowTable } from '../../convex/migrate';
import { runImport } from '../../scripts/migrate/lib/importer';
import type { AudioEntry, MigrationTarget, Page, WriteCounts } from '../../scripts/migrate/lib/target';
import { IMPORT_ORDER } from '../../scripts/migrate/lib/tables';
import { transformAll, type Doc } from '../../scripts/migrate/lib/transform';
import { runVerify } from '../../scripts/migrate/lib/verifier';
import { AUDIO_PATH, ID, OWNER_ID, syntheticExport } from '../migrate/fixture';
import { bareConvex, errorCode, service, wrongService, type TestConvex } from './harness';

class ConvexTestTarget implements MigrationTarget {
  uploads = 0;
  constructor(private readonly t: TestConvex) {}
  upsertBatch(table: RowTable, rows: Doc[]): Promise<WriteCounts> {
    return this.t.mutation(api.migrate.upsertBatch, { ...service, table, rows });
  }
  deleteKeys(table: MigratedTable, keys: Doc[]): Promise<number> {
    return this.t.mutation(api.migrate.deleteKeys, { ...service, table, keys });
  }
  async dumpPage(table: MigratedTable, cursor: string | null, numItems: number): Promise<Page> {
    return (await this.t.query(api.migrate.dump, { ...service, table, paginationOpts: { cursor, numItems } })) as Page;
  }
  async storeFile(bytes: Uint8Array, contentType: string): Promise<string> {
    this.uploads++;
    return await this.t.run(async (ctx) => await ctx.storage.store(new Blob([bytes as unknown as ArrayBuffer], { type: contentType })));
  }
  recordAudio(entry: AudioEntry) {
    return this.t.mutation(api.migrate.recordAudio, { ...service, ...entry, storage_id: entry.storage_id as Id<'_storage'> });
  }
}

async function imported() {
  const t = bareConvex();
  const target = new ConvexTestTarget(t);
  const { snapshot, files } = await syntheticExport();
  const transformed = transformAll(snapshot);
  const readFile = async (path: string) => files.get(path)!;
  const first = await runImport({ target, transformed, files: snapshot.files, readFile });
  return { t, target, snapshot, files, transformed, readFile, first };
}

async function everything(t: TestConvex) {
  return await t.run(async (ctx) => {
    const all: Record<string, unknown[]> = {};
    for (const table of [...IMPORT_ORDER, 'lesson_audio'] as const) all[table] = await ctx.db.query(table).collect();
    return all;
  });
}

describe('migrate functions', () => {
  it('refuse a caller without the service key', async () => {
    const t = bareConvex();
    expect(await errorCode(t.mutation(api.migrate.upsertBatch, { ...wrongService, table: 'concepts', rows: [] }))).toBe('forbidden');
    expect(await errorCode(t.query(api.migrate.dump, { ...wrongService, table: 'concepts', paginationOpts: { cursor: null, numItems: 10 } }))).toBe('forbidden');
    expect(await errorCode(t.mutation(api.migrate.deleteKeys, { ...wrongService, table: 'concepts', keys: [] }))).toBe('forbidden');
    expect(await errorCode(t.mutation(api.migrate.generateUploadUrl, wrongService))).toBe('forbidden');
  });

  it('refuse a row the schema does not accept', async () => {
    const t = bareConvex();
    await expect(t.mutation(api.migrate.upsertBatch, { ...service, table: 'concepts', rows: [{ id: 'x' }] })).rejects.toThrow();
  });

  it('refuse a recorded file whose bytes do not match its sha256', async () => {
    const t = bareConvex();
    const target = new ConvexTestTarget(t);
    const storage_id = await target.storeFile(new Uint8Array([1, 2, 3]), 'audio/mp4');
    const entry = { path: 'a.m4a', storage_id, sha256: '0'.repeat(64), bytes: 3, content_type: 'audio/mp4', created_at: '2026-11-03T10:00:00.000Z' };
    expect(await errorCode(target.recordAudio(entry))).toBe('invalid');
  });
});

describe('import', () => {
  it('writes every row and file of the export, and verify passes', async () => {
    const { t, target, snapshot, transformed, first } = await imported();
    expect(first.tables.reduce((s, r) => s + r.inserted, 0)).toBe(IMPORT_ORDER.reduce((s, table) => s + transformed.rows[table].length, 0));
    expect(first.files).toMatchObject({ uploaded: 2, unchanged: 0 });
    const result = await runVerify({ target, transformed, files: snapshot.files, now: '2026-12-07T00:00:00.000Z' });
    expect(result.checks.filter((c) => !c.ok)).toEqual([]);
    expect(result.samples.find((s) => s.field === 'due_now' && s.user === OWNER_ID.slice(0, 8))).toMatchObject({ expected: 1, stored: 1 });
    // The latest session (day 4) has no lines yet.
    expect(result.samples.find((s) => s.field === 'last_voice_session_started')).toMatchObject({ stored: '2026-11-04T10:00:00.123Z' });
    expect(result.samples.every((s) => JSON.stringify(s.expected) === JSON.stringify(s.stored))).toBe(true);
    expect(await t.run(async (ctx) => (await ctx.db.query('voice_transcripts').collect()).length)).toBe(2);
  });

  it('keeps updated_at and every value as the export had it (no trigger, no default)', async () => {
    const { t, transformed } = await imported();
    const stored = await t.run(async (ctx) =>
      ctx.db.query('concept_progress').withIndex('by_id_key', (q) => q.eq('id', 'cccccccc-0000-4000-8000-000000000001')).unique(),
    );
    expect(stored!.updated_at).toBe('2026-11-02T10:00:00.123Z');
    expect(stored!.updated_at).toBe(transformed.rows.concept_progress[0].updated_at);
  });

  it('run twice leaves the same documents with the same _ids, and uploads nothing again', async () => {
    const { t, target, snapshot, transformed, readFile } = await imported();
    const before = await everything(t);
    const second = await runImport({ target, transformed, files: snapshot.files, readFile });
    expect(second.tables.every((r) => r.inserted === 0 && r.replaced === 0)).toBe(true);
    expect(second.files).toMatchObject({ uploaded: 0, replaced: 0, unchanged: 2 });
    expect(target.uploads).toBe(2);
    expect(await everything(t)).toEqual(before);
  });

  it('a second pass writes only what changed in Supabase since, and prune removes what was deleted', async () => {
    const { t, target, snapshot, readFile } = await imported();
    snapshot.tables.concepts[0].name = 'renamed';
    snapshot.tables.concept_prerequisites = [];
    const result = await runImport({ target, transformed: transformAll(snapshot), files: snapshot.files, readFile, prune: true });
    const concepts = result.tables.find((r) => r.table === 'concepts')!;
    expect(concepts).toMatchObject({ replaced: 1, unchanged: 1, inserted: 0 });
    expect(result.tables.find((r) => r.table === 'concept_prerequisites')!.deleted).toBe(1);
    expect(await t.run(async (ctx) => (await ctx.db.query('concept_prerequisites').collect()).length)).toBe(0);
  });

  it('--only writes just the named tables', async () => {
    const t = bareConvex();
    const target = new ConvexTestTarget(t);
    const { snapshot, files } = await syntheticExport();
    const result = await runImport({
      target,
      transformed: transformAll(snapshot),
      files: snapshot.files,
      readFile: async (p) => files.get(p)!,
      only: new Set(['concepts']),
    });
    expect(result.tables.map((r) => r.table)).toEqual(['concepts']);
    expect(result.files).toBeNull();
    expect(await t.run(async (ctx) => (await ctx.db.query('resources').collect()).length)).toBe(0);
  });

  it('keeps the order of two transcript lines of one millisecond', async () => {
    const { t } = await imported();
    const lines = await t.run(async (ctx) =>
      ctx.db.query('voice_transcripts').withIndex('by_session_time', (q) => q.eq('session_id', ID.session)).collect(),
    );
    expect(lines.map((l) => l.id)).toEqual([ID.lineEarlier, ID.lineLater]);
  });

  it('leaves the profiles ready for the first Google sign-in: createUser adopts them by email', async () => {
    const { t } = await imported();
    const owner = await t.run(async (ctx) => ctx.db.query('user_profiles').withIndex('by_id_key', (q) => q.eq('id', OWNER_ID)).unique());
    const adopted = await t.mutation(internal.users.createUser, {
      method: { name: 'google', profile: { id: 'google-owner', email: 'OWNER@example.com', emailVerified: true, name: 'Owner' } },
    });
    expect(adopted).toBe(owner!._id);
    const guest = await t.mutation(internal.users.createUser, {
      method: { name: 'google', profile: { id: 'google-guest', email: 'guest@example.com', emailVerified: true, name: 'Guest' } },
    });
    expect(guest).toBeDefined();
  });
});

describe('verify', () => {
  it('finds a changed row, a missing row and a file with other bytes', async () => {
    const { t, target, snapshot, transformed } = await imported();
    await t.run(async (ctx) => {
      const concept = await ctx.db.query('concepts').withIndex('by_id_key', (q) => q.eq('id', ID.concept)).unique();
      await ctx.db.patch(concept!._id, { name: 'edited by hand' });
      const note = await ctx.db.query('resource_notes').first();
      await ctx.db.delete(note!._id);
      const audio = await ctx.db.query('lesson_audio').withIndex('by_path', (q) => q.eq('path', AUDIO_PATH)).unique();
      const other = await ctx.storage.store(new Blob([new Uint8Array([6, 6, 6, 6])]));
      await ctx.db.patch(audio!._id, { storage_id: other });
    });
    const result = await runVerify({ target, transformed, files: snapshot.files });
    const failed = Object.fromEntries(result.checks.filter((c) => !c.ok).map((c) => [c.name, c.detail]));
    expect(result.ok).toBe(false);
    expect(failed['rows concepts']).toMatch(/different 1 \(name\)/);
    expect(failed['rows resource_notes']).toMatch(/missing 1/);
    expect(failed['count resource_notes']).toBeDefined();
    expect(failed.files).toMatch(new RegExp(`other bytes 1: ${AUDIO_PATH}`));
  });

  it('finds a stored total that no longer matches its rows', async () => {
    const { t, target, snapshot, transformed } = await imported();
    await t.run(async (ctx) => {
      const stats = await ctx.db.query('review_stats').first();
      await ctx.db.patch(stats!._id, { cards: 5 });
    });
    const result = await runVerify({ target, transformed, files: snapshot.files });
    expect(result.checks.find((c) => c.name === 'derived review_stats')!.ok).toBe(false);
  });

  it('finds a broken reference and a drill whose audio is gone', async () => {
    const { t, target, snapshot, transformed } = await imported();
    await t.run(async (ctx) => {
      const section = await ctx.db.query('resource_sections').first();
      await ctx.db.delete(section!._id);
      const audio = await ctx.db.query('lesson_audio').withIndex('by_path', (q) => q.eq('path', AUDIO_PATH)).unique();
      await ctx.db.delete(audio!._id);
    });
    const result = await runVerify({ target, transformed, files: snapshot.files });
    const failed = result.checks.filter((c) => !c.ok).map((c) => c.name);
    expect(failed).toContain('references');
    expect(failed).toContain('drill audio');
  });
});

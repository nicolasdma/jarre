import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertOutsideRepo, authFile, MANIFEST_FORMAT, readExport, sha256, tableFile, type Manifest } from '../../scripts/migrate/lib/exportStore';
import { SOURCE_TABLE_NAMES, type SourceTable } from '../../scripts/migrate/lib/tables';
import { syntheticExport } from './fixture';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function writeSyntheticExport(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'jarre-export-test-'));
  made.push(dir);
  const { snapshot } = await syntheticExport();
  mkdirSync(join(dir, 'tables'));
  const tables = {} as Manifest['tables'];
  for (const table of SOURCE_TABLE_NAMES) {
    const text = snapshot.tables[table].map((r) => `${JSON.stringify(r)}\n`).join('');
    writeFileSync(tableFile(dir, table), text);
    tables[table as SourceTable] = { rows: snapshot.tables[table].length, bytes: text.length, sha256: sha256(text), maxRowBytes: 0 };
  }
  const auth = snapshot.authUsers.map((u) => `${JSON.stringify(u)}\n`).join('');
  writeFileSync(authFile(dir), auth);
  const manifest: Manifest = {
    format: MANIFEST_FORMAT,
    exportedAt: snapshot.exportedAt,
    source: 'example.supabase.co',
    tables,
    authUsers: { count: snapshot.authUsers.length, sha256: sha256(auth) },
    files: snapshot.files,
    ms: {},
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  return dir;
}

describe('the export folder', () => {
  it('may not live inside a git working tree', () => {
    expect(() => assertOutsideRepo(join(process.cwd(), '.tmp', 'export'))).toThrow(/inside the git working tree/);
    expect(() => assertOutsideRepo(join(tmpdir(), 'jarre-export-anywhere'))).not.toThrow();
  });

  it('reads back what the manifest describes', async () => {
    const dir = await writeSyntheticExport();
    const { snapshot } = readExport(dir);
    expect(snapshot.tables.concepts).toHaveLength(2);
    expect(snapshot.authUsers).toHaveLength(2);
  });

  it('refuses a table file that changed after the export', async () => {
    const dir = await writeSyntheticExport();
    writeFileSync(tableFile(dir, 'concepts'), '{"id":"tampered"}\n');
    expect(() => readExport(dir)).toThrow(/concepts.jsonl: does not match the manifest/);
  });
});

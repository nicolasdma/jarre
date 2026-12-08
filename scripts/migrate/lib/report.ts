/**
 * The dry-run's numbers (plan 4.2, "--dry-run"): rows and sizes per table
 * before and after the transform, batches, and every problem grouped by kind.
 * Only counts, sizes, keys and field names: never a row's contents.
 */

import { jsonBytes } from './convexValues';
import { batches } from './target';
import { IMPORT_ORDER, SOURCE_TABLE_NAMES, type SourceTable } from './tables';
import type { ExportSnapshot, FileEntry, Problem, Transformed } from './transform';
import { missingAudio } from './transform';

export type TableStats = {
  table: string;
  sourceRows: number | null;
  sourceKb: number | null;
  rows: number;
  kb: number;
  maxDocKb: number;
  batches: number;
};

export type DryRunReport = {
  tables: TableStats[];
  files: { count: number; mb: number; maxKb: number; drillPaths: number; drillPathsWithoutFile: number };
  problems: { level: string; table: string; message: string; count: number; keys: string[] }[];
  notes: Record<string, number>;
  totals: { sourceMb: number; mb: number; batches: number };
};

const kb = (bytes: number) => Math.round((bytes / 1024) * 10) / 10;

export function dryRunReport(snapshot: ExportSnapshot, transformed: Transformed): DryRunReport {
  const tables: TableStats[] = [];
  for (const table of IMPORT_ORDER) {
    const isSource = (SOURCE_TABLE_NAMES as readonly string[]).includes(table);
    const source = isSource ? snapshot.tables[table as SourceTable] : null;
    const rows = transformed.rows[table];
    const sizes = rows.map(jsonBytes);
    tables.push({
      table,
      sourceRows: source ? source.length : null,
      sourceKb: source ? kb(source.reduce((s, r) => s + jsonBytes(r), 0)) : null,
      rows: rows.length,
      kb: kb(sizes.reduce((s, n) => s + n, 0)),
      maxDocKb: kb(sizes.reduce((m, n) => Math.max(m, n), 0)),
      batches: batches(rows).length,
    });
  }
  const groups = new Map<string, { level: string; table: string; message: string; count: number; keys: string[] }>();
  for (const p of transformed.problems) groupProblem(groups, p);
  const drills = transformed.rows.lesson_drills;
  const files: FileEntry[] = snapshot.files;
  return {
    tables,
    files: {
      count: files.length,
      mb: Math.round((files.reduce((s, f) => s + f.bytes, 0) / 1024 / 1024) * 10) / 10,
      maxKb: kb(files.reduce((m, f) => Math.max(m, f.bytes), 0)),
      drillPaths: drills.filter((d) => typeof d.audio_path === 'string').length,
      drillPathsWithoutFile: missingAudio(drills, files.map((f) => f.path)).length,
    },
    problems: [...groups.values()],
    notes: transformed.notes,
    totals: {
      sourceMb: Math.round((tables.reduce((s, t) => s + (t.sourceKb ?? 0), 0) / 1024) * 10) / 10,
      mb: Math.round((tables.reduce((s, t) => s + t.kb, 0) / 1024) * 10) / 10,
      batches: tables.reduce((s, t) => s + t.batches, 0),
    },
  };
}

function groupProblem(groups: Map<string, { level: string; table: string; message: string; count: number; keys: string[] }>, p: Problem) {
  // Group by the kind of problem, not by the value that broke it.
  const message = (p.field ? `${p.field}: ` : '') + p.message.replace(/\d+ bytes/, 'N bytes');
  const id = `${p.level}\u0000${p.table}\u0000${message}`;
  const g = groups.get(id) ?? { level: p.level, table: p.table, message, count: 0, keys: [] };
  g.count++;
  if (p.key && g.keys.length < 5) g.keys.push(p.key.replace(/\u0000/g, '/'));
  groups.set(id, g);
}

export function formatReport(report: DryRunReport): string {
  const lines: string[] = [];
  lines.push('| Table | Rows in Supabase | kB in Supabase | Documents | kB | Largest kB | Batches |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|');
  for (const t of report.tables) {
    lines.push(`| ${t.table} | ${t.sourceRows ?? '(derived)'} | ${t.sourceKb ?? ''} | ${t.rows} | ${t.kb} | ${t.maxDocKb} | ${t.batches} |`);
  }
  lines.push(`| **total** | | ${report.totals.sourceMb} MB | | ${report.totals.mb} MB | | ${report.totals.batches} |`);
  lines.push('');
  const f = report.files;
  lines.push(`Files: ${f.count} in lesson-audio, ${f.mb} MB, largest ${f.maxKb} kB. lesson_drills with audio_path: ${f.drillPaths}, without a file: ${f.drillPathsWithoutFile}.`);
  lines.push('');
  if (Object.keys(report.notes).length) {
    lines.push('Changed on purpose:');
    for (const [name, n] of Object.entries(report.notes)) lines.push(`- ${name}: ${n}`);
    lines.push('');
  }
  if (report.problems.length === 0) lines.push('Problems: none. Every document validates against the schema and fits Convex.');
  else {
    lines.push('Problems:');
    for (const p of report.problems) lines.push(`- ${p.level} · ${p.table} · ${p.message} · ${p.count}${p.keys.length ? ` (e.g. ${p.keys.join(', ')})` : ''}`);
  }
  return lines.join('\n');
}

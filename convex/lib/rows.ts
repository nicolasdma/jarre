/**
 * Row helpers: every read by domain key and every write of a Jarre table goes
 * through here, so what Postgres did on its own keeps happening (plan 1.3):
 *
 * - `insertRow` fills what column defaults filled (ids, `now()`, literals, NULL);
 * - `patchRow` sets `updated_at` on the tables that had the trigger;
 * - `getRow` reads by the domain key `id` (plan 3.3): the Convex `_id` never
 *   leaves convex/.
 *
 * The generic table name defeats Convex's per-table index types, so the three
 * `db.query(table)` calls below are cast once, here, instead of in every caller.
 *
 * Shared file: closed in phase 0 (plan 5.1).
 */

import type { Doc, TableNames } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { TABLE_DEFAULTS, TOUCH_ON_UPDATE, type ColumnDefault } from '../tables/defaults';
import { fail } from './errors';

/** A stored row as the rest of the code sees it: the document without Convex's own fields. */
export type Row<T extends TableNames> = Omit<Doc<T>, '_id' | '_creationTime'>;

/** Tables whose rows carry the domain key `id`. */
export type KeyedTable = {
  [T in TableNames]: Doc<T> extends { id: string } ? T : never;
}[TableNames];

// Every table declares its defaults, even if empty: a new table fails to compile until it does.
const DEFAULTS: Record<TableNames, Record<string, ColumnDefault>> = TABLE_DEFAULTS;

type DefaultedKeys<T extends TableNames> = keyof (typeof TABLE_DEFAULTS)[T] & keyof Row<T>;

/** What an insert must name: every column without a default; the rest are optional. */
export type InsertValues<T extends TableNames> = Omit<Row<T>, DefaultedKeys<T>> &
  Partial<Pick<Row<T>, DefaultedKeys<T>>>;

type ReadCtx = Pick<QueryCtx, 'db'>;
type WriteCtx = Pick<MutationCtx, 'db'>;

/** The current instant as the ISO text every date column holds. */
export function nowIso(): string {
  return new Date().toISOString();
}

/** The current UTC date, YYYY-MM-DD (Postgres `CURRENT_DATE` on a UTC server). */
export function todayUtc(): string {
  return nowIso().slice(0, 10);
}

/** The row as the code outside convex/ sees it. */
export function toRow<D extends { _id: unknown; _creationTime: number }>(doc: D): Omit<D, '_id' | '_creationTime'> {
  const { _id, _creationTime, ...row } = doc;
  void _id;
  void _creationTime;
  return row;
}

function defaultValue(spec: ColumnDefault): unknown {
  if (spec === 'now') return nowIso();
  if (spec === 'today') return todayUtc();
  if (spec === 'uuid') return crypto.randomUUID();
  if (Array.isArray(spec)) return [];
  if (spec !== null && typeof spec === 'object') return {};
  return spec;
}

/** The document with this domain key, or null. */
export async function getRow<T extends KeyedTable>(
  ctx: ReadCtx,
  table: T,
  id: string,
): Promise<Doc<T> | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- generic table: see the file comment
  const query = ctx.db.query(table) as any;
  return (await query.withIndex('by_id_key', (q: { eq: (f: string, v: string) => unknown }) => q.eq('id', id)).unique()) as Doc<T> | null;
}

/** The document with this domain key; `not_found` if there is none (a broken reference). */
export async function requireRow<T extends KeyedTable>(
  ctx: ReadCtx,
  table: T,
  id: string,
): Promise<Doc<T>> {
  const doc = await getRow(ctx, table, id);
  if (!doc) fail('not_found', `${table} ${id}`);
  return doc;
}

/** Insert a row, filling the columns Postgres defaulted. Returns the stored document. */
export async function insertRow<T extends TableNames>(
  ctx: WriteCtx,
  table: T,
  values: InsertValues<T>,
): Promise<Doc<T>> {
  const row: Record<string, unknown> = { ...values };
  for (const [column, spec] of Object.entries(DEFAULTS[table])) {
    if (row[column] === undefined) row[column] = defaultValue(spec);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- generic table: see the file comment
  const _id = await ctx.db.insert(table, row as any);
  return (await ctx.db.get(_id)) as Doc<T>;
}

/**
 * Update columns of a stored document. On the tables that had the Postgres
 * trigger, `updated_at` becomes now whatever the patch says. The domain key
 * never changes.
 */
export async function patchRow<T extends TableNames>(
  ctx: WriteCtx,
  table: T,
  doc: Doc<T>,
  patch: Partial<Row<T>>,
): Promise<Doc<T>> {
  const next: Record<string, unknown> = { ...patch };
  delete next.id;
  if (TOUCH_ON_UPDATE.has(table)) next.updated_at = nowIso();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- generic table: see the file comment
  await ctx.db.patch(doc._id, next as any);
  return { ...doc, ...next } as Doc<T>;
}

/**
 * Postgres `INSERT ... ON CONFLICT (id) DO UPDATE`: insert the row, or update
 * the named columns of the one that has this `id`. Running it twice leaves the
 * same row.
 */
export async function upsertRow<T extends KeyedTable>(
  ctx: WriteCtx,
  table: T,
  values: InsertValues<T> & { id: string },
): Promise<Doc<T>> {
  const existing = await getRow(ctx, table, values.id);
  if (!existing) return insertRow(ctx, table, values);
  return patchRow(ctx, table, existing, values as unknown as Partial<Row<T>>);
}

/** Delete a stored document. Children are the caller's job: there is no ON DELETE CASCADE. */
export async function deleteRow<T extends TableNames>(ctx: WriteCtx, doc: Doc<T>): Promise<void> {
  await ctx.db.delete(doc._id);
}

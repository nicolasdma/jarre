/**
 * Where the import writes and verify reads: the functions of convex/migrate.ts
 * behind one small interface, so the same importer and verifier run against a
 * real deployment (HttpTarget) and against convex-test in the tests.
 */

import { ConvexHttpClient } from 'convex/browser';
import type { FunctionReference } from 'convex/server';
import { internal } from '../../../convex/_generated/api';
import type { MigratedTable, RowTable } from '../../../convex/migrate';
import { jsonBytes } from './convexValues';
import type { Doc } from './transform';

export type WriteCounts = { inserted: number; replaced: number; unchanged: number };
export type AudioEntry = {
  path: string;
  storage_id: string;
  sha256: string;
  bytes: number;
  content_type: string;
  created_at: string;
};
export type Page = { page: Doc[]; isDone: boolean; continueCursor: string };

export interface MigrationTarget {
  upsertBatch(table: RowTable, rows: Doc[]): Promise<WriteCounts>;
  deleteKeys(table: MigratedTable, keys: Doc[]): Promise<number>;
  dumpPage(table: MigratedTable, cursor: string | null, numItems: number): Promise<Page>;
  /** Store the bytes of one file; returns its storage id. */
  storeFile(bytes: Uint8Array, contentType: string): Promise<string>;
  recordAudio(entry: AudioEntry): Promise<'inserted' | 'replaced' | 'unchanged'>;
}

/** Rows per dump page: small where a document can be a few hundred kB. */
const PAGE_ITEMS: Partial<Record<MigratedTable, number>> = {
  resource_bodies: 20,
  user_resource_bodies: 50,
  resource_sections: 100,
  resources: 200,
};

export async function dumpAll(target: MigrationTarget, table: MigratedTable): Promise<Doc[]> {
  const rows: Doc[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: Page = await target.dumpPage(table, cursor, PAGE_ITEMS[table] ?? 500);
    rows.push(...result.page);
    if (result.isDone) return rows;
    cursor = result.continueCursor;
  }
}

/** Batches of at most `maxRows` rows and `maxBytes` of JSON; a row bigger than that goes alone. */
export function batches(rows: Doc[], maxRows = 200, maxBytes = 4 * 1024 * 1024): Doc[][] {
  const out: Doc[][] = [];
  let current: Doc[] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = jsonBytes(row);
    if (current.length > 0 && (current.length >= maxRows || bytes + size > maxBytes)) {
      out.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length > 0) out.push(current);
  return out;
}

/** True for a deployment on this machine (the local backend), false for the cloud. */
export function isLocalUrl(url: string): boolean {
  const host = new URL(url).hostname;
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

/** The landing's deployment: the migration never talks to it (plan 5.1). */
export const FORBIDDEN_DEPLOYMENTS = ['accurate-dove-622'];

/**
 * The deployment's admin key: CONVEX_DEPLOY_KEY in the cloud (a deploy key is
 * an admin key), or CONVEX_ADMIN_KEY (the local backend's, `adminKey` in its
 * `config.json`). It is what lets the scripts call the internal functions of
 * convex/migrate.ts; JARRE_SERVICE_KEY no longer can.
 */
export function adminKeyFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.CONVEX_ADMIN_KEY || env.CONVEX_DEPLOY_KEY || undefined;
}

/**
 * The two calls of ConvexHttpClient that `npx convex run` uses to run an
 * internal function (node_modules/convex/src/cli/lib/run.ts: `setAdminAuth`,
 * then `function`, which POSTs to /api/function with `Authorization: Convex
 * <admin key>`). Both exist at runtime but are marked internal in the types.
 */
interface AdminHttpClient {
  setAdminAuth(token: string): void;
  function(ref: FunctionReference<'query' | 'mutation' | 'action', 'internal'>, componentPath: string | undefined, args: Record<string, unknown>): Promise<unknown>;
}

export class HttpTarget implements MigrationTarget {
  private readonly client: AdminHttpClient;

  constructor(
    readonly url: string,
    adminKey: string,
  ) {
    if (FORBIDDEN_DEPLOYMENTS.some((name) => url.includes(name))) throw new Error(`refusing ${url}: that deployment is not Jarre's`);
    const client = new ConvexHttpClient(url) as unknown as AdminHttpClient;
    if (typeof client.setAdminAuth !== 'function' || typeof client.function !== 'function') {
      throw new Error('this convex package cannot call internal functions (ConvexHttpClient.setAdminAuth/function are gone)');
    }
    client.setAdminAuth(adminKey);
    this.client = client;
  }

  private call<T>(ref: FunctionReference<'query' | 'mutation' | 'action', 'internal'>, args: Record<string, unknown>): Promise<T> {
    return this.client.function(ref, undefined, args) as Promise<T>;
  }

  async upsertBatch(table: RowTable, rows: Doc[]): Promise<WriteCounts> {
    return await this.call(internal.migrate.upsertBatch, { table, rows });
  }

  async deleteKeys(table: MigratedTable, keys: Doc[]): Promise<number> {
    return await this.call(internal.migrate.deleteKeys, { table, keys });
  }

  async dumpPage(table: MigratedTable, cursor: string | null, numItems: number): Promise<Page> {
    return await this.call(internal.migrate.dump, { table, paginationOpts: { cursor, numItems } });
  }

  async storeFile(bytes: Uint8Array, contentType: string): Promise<string> {
    const uploadUrl = await this.call<string>(internal.migrate.generateUploadUrl, {});
    const response = await fetch(uploadUrl, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: bytes as unknown as BodyInit,
    });
    if (!response.ok) throw new Error(`upload failed: HTTP ${response.status}`);
    const { storageId } = (await response.json()) as { storageId: string };
    return storageId;
  }

  async recordAudio(entry: AudioEntry): Promise<'inserted' | 'replaced' | 'unchanged'> {
    // The id is a string on the wire; the function's validator checks it is a storage id.
    return await this.call(internal.migrate.recordAudio, { ...entry });
  }
}

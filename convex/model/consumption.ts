/**
 * The consumption log: one row per thing the user did with a resource
 * (evaluated, discussed, ingested).
 *
 * Shared file: the signature is fixed after phase 0 (plan 3.7).
 */

import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { insertRow, type InsertValues } from '../lib/rows';

export type ConsumptionEvent = Omit<InsertValues<'consumption_log'>, 'user_id' | 'id'>;

export async function log(
  ctx: Pick<MutationCtx, 'db'>,
  user_id: string,
  event: ConsumptionEvent,
): Promise<Doc<'consumption_log'>> {
  return await insertRow(ctx, 'consumption_log', { ...event, user_id });
}

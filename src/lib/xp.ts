/**
 * XP: award experience points to a user. Total, level, daily goal and streak
 * are updated atomically in one Convex mutation (`usage.awardXp`, a service
 * function: the server decides what earns XP).
 *
 * Fire-and-forget safe: logs errors, never throws, except for a caller that
 * was not converted (see below).
 *
 * Integration seam (front H, 2026-12-07): the first argument is a DataAccess
 * (`ctx.data`, `getSession().data`, `dataForService()`). Routes not converted
 * yet still pass the old `supabase`; that shape still compiles and throws
 * "Ruta sin migrar" instead of silently awarding nothing. Once every caller
 * passes `data`, `XpSource` becomes `Pick<DataAccess, 'usage'>`.
 */

import { UnmigratedRouteError, type UnmigratedSupabase } from '@/auth/unmigrated';
import type { DataAccess } from '@/data';
import { createLogger } from '@/lib/logger';
import type { XPResult } from '@/types';

const log = createLogger('XP');

export type XpSource = Pick<DataAccess, 'usage'> | UnmigratedSupabase;

/** Award XP to a user. Returns the result, or null on failure or when the user has no profile. */
export async function awardXP(
  source: XpSource,
  userId: string,
  amount: number,
  xpSource: string,
  sourceId?: string,
): Promise<XPResult | null> {
  try {
    const result = await (source as Pick<DataAccess, 'usage'>).usage.awardXp(
      userId,
      amount,
      xpSource,
      sourceId ?? null,
    );
    if (!result) {
      log.error(`Failed to award ${amount} XP (${xpSource}): no profile`);
      return null;
    }
    log.info(`Awarded ${amount} XP (${xpSource}) → total=${result.totalXp}, level=${result.xpLevel}`);
    return result;
  } catch (err) {
    if (err instanceof UnmigratedRouteError) throw err;
    log.error(`Unexpected error awarding XP (${xpSource}):`, err);
    return null;
  }
}

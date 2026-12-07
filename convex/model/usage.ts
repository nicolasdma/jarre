/**
 * Recording spend: the `token_usage` row and the stored total of its UTC day
 * (`usage_daily`, plan 3.6.6), and the seconds of a voice session
 * (`voice_daily`). The limits of src/lib/api/rate-limit.ts read the totals.
 *
 * Shared file: the signatures are fixed after phase 0 (plan 3.7).
 */

import type { MutationCtx } from '../_generated/server';
import { insertRow, nowIso, patchRow } from '../lib/rows';

type Ctx = Pick<MutationCtx, 'db'>;

/** Log tokens spent by a user. Zero or less is not recorded, as today. */
export async function recordTokens(
  ctx: Ctx,
  user_id: string,
  category: string,
  tokens: number,
): Promise<void> {
  if (tokens <= 0) return;
  const created_at = nowIso();
  const day = created_at.slice(0, 10);
  await insertRow(ctx, 'token_usage', { user_id, category, tokens, created_at });
  const daily = await ctx.db
    .query('usage_daily')
    .withIndex('by_user_day', (q) => q.eq('user_id', user_id).eq('day', day).eq('category', category))
    .unique();
  if (daily) await patchRow(ctx, 'usage_daily', daily, { tokens: daily.tokens + tokens });
  else await insertRow(ctx, 'usage_daily', { user_id, day, category, tokens });
}

/**
 * Add the seconds of a finished voice session to its day. `started_at` is the
 * session's start: the session counts on the day it began.
 */
export async function recordVoiceSeconds(
  ctx: Ctx,
  user_id: string,
  started_at: string,
  seconds: number,
): Promise<void> {
  if (seconds <= 0) return;
  const day = started_at.slice(0, 10);
  const daily = await ctx.db
    .query('voice_daily')
    .withIndex('by_user_day', (q) => q.eq('user_id', user_id).eq('day', day))
    .unique();
  if (daily) {
    await patchRow(ctx, 'voice_daily', daily, { seconds: daily.seconds + seconds, sessions: daily.sessions + 1 });
  } else {
    await insertRow(ctx, 'voice_daily', { user_id, day, seconds, sessions: 1 });
  }
}

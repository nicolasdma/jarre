/**
 * The "usage" domain: what a user spends (tokens, voice time), read for the
 * spend caps of src/lib/api/rate-limit.ts and for the screens that show it,
 * and what it earns (XP). Its writes are the server's: recording tokens and
 * awarding XP.
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md):
 *   token_usage, usage_daily     family F: a user reads its own rows (`month`,
 *                                `tokenHistory`: userQuery by `user_id` =
 *                                ctx.user.id); the spend caps are read by the
 *                                server (`tokenSpendOf`, `voiceSpendOf`,
 *                                serviceQuery, as the admin client did); only
 *                                the server writes (`recordTokens`).
 *   voice_sessions, voice_daily  read the same way; the voice domain writes them.
 *   user_profiles                family A: the caller's own row, or the
 *                                server's read of the user it names.
 *   xp_events                    family A; written only by `awardXp`, a
 *                                serviceMutation (see there).
 *
 * Reads go through the stored day totals (plan 3.6.6) wherever the window is
 * made of whole UTC days. A rolling window ("the last 24 hours") starts inside
 * a day: that first day is read from its rows and every later day from the
 * totals, so the answer is exactly what summing the rows gave.
 *
 * Time always comes in as an argument, never from the clock here: a query
 * that read `Date.now()` could be answered from Convex's cache after the
 * window moved.
 */

import { v } from 'convex/values';
import type { QueryCtx } from './_generated/server';
import { serviceMutation, serviceQuery, userQuery } from './lib/functions';
import { getRow } from './lib/rows';
import { recordTokens as recordTokensFor } from './model/usage';
import { awardXp as awardXpTo } from './model/xp';

type Ctx = Pick<QueryCtx, 'db'>;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The UTC day after `day` (YYYY-MM-DD). */
export function dayAfter(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
}

/** The first day (YYYY-MM-DD) of the UTC month after `month` (YYYY-MM). */
export function monthAfter(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m, 1)).toISOString().slice(0, 10);
}

/**
 * Tokens a user spent at or after `since` (an ISO instant): the rows of the
 * day `since` falls in, from `since` on, plus every later day from
 * `usage_daily`. A day key `YYYY-MM-DD` sorts before every instant of that
 * day, so the next day's key is the exclusive end of the first day's rows.
 */
export async function tokensFrom(ctx: Ctx, user_id: string, since: string): Promise<number> {
  const nextDay = dayAfter(since.slice(0, 10));
  const firstDay = await ctx.db
    .query('token_usage')
    .withIndex('by_user_created', (q) => q.eq('user_id', user_id).gte('created_at', since).lt('created_at', nextDay))
    .collect();
  const laterDays = await ctx.db
    .query('usage_daily')
    .withIndex('by_user_day', (q) => q.eq('user_id', user_id).gte('day', nextDay))
    .collect();
  return (
    firstDay.reduce((sum, row) => sum + Math.max(0, row.tokens), 0) +
    laterDays.reduce((sum, row) => sum + Math.max(0, row.tokens), 0)
  );
}

/** Tokens and voice seconds of one UTC month (YYYY-MM), from the day totals. */
export async function monthTotals(
  ctx: Ctx,
  user_id: string,
  month: string,
): Promise<{ tokens: number; voice_seconds: number }> {
  const start = `${month}-01`;
  const end = monthAfter(month);
  const tokenDays = await ctx.db
    .query('usage_daily')
    .withIndex('by_user_day', (q) => q.eq('user_id', user_id).gte('day', start).lt('day', end))
    .collect();
  const voiceDays = await ctx.db
    .query('voice_daily')
    .withIndex('by_user_day', (q) => q.eq('user_id', user_id).gte('day', start).lt('day', end))
    .collect();
  return {
    tokens: tokenDays.reduce((sum, row) => sum + Math.max(0, row.tokens), 0),
    voice_seconds: voiceDays.reduce((sum, row) => sum + Math.max(0, row.seconds), 0),
  };
}

/** YYYY-MM, UTC. */
const monthArg = v.string();

async function planOf(ctx: Ctx, user_id: string): Promise<string> {
  return (await getRow(ctx, 'user_profiles', user_id))?.subscription_status ?? 'free';
}

/**
 * What a user spent, for the token cap of rate-limit.ts: tokens since `since`
 * (the 24-hour cap) and, when `month` is given, the plan and that month's
 * tokens. A service query, as the admin client was: the cap is read by the
 * server for the user the route names, also from a background job.
 */
export const tokenSpendOf = serviceQuery({
  args: { user_id: v.string(), since: v.string(), month: v.union(monthArg, v.null()) },
  handler: async (ctx, { user_id, since, month }) => ({
    tokens_since: await tokensFrom(ctx, user_id, since),
    month:
      month === null
        ? null
        : { subscription_status: await planOf(ctx, user_id), tokens: (await monthTotals(ctx, user_id, month)).tokens },
  }),
});

/**
 * What a user spent in voice, for the voice cap: the sessions started since
 * `since` and their seconds, read from the sessions and not from
 * `voice_daily` (a session counts from the moment it starts, before it has a
 * duration, which is what a cap against a runaway loop needs), and, when
 * `month` is given, the plan and that month's voice seconds.
 */
export const voiceSpendOf = serviceQuery({
  args: { user_id: v.string(), since: v.string(), month: v.union(monthArg, v.null()) },
  handler: async (ctx, { user_id, since, month }) => {
    const sessions = await ctx.db
      .query('voice_sessions')
      .withIndex('by_user_started', (q) => q.eq('user_id', user_id).gte('started_at', since))
      .collect();
    return {
      sessions_since: sessions.length,
      seconds_since: sessions.reduce((sum, row) => sum + Math.max(0, row.duration_seconds ?? 0), 0),
      month:
        month === null
          ? null
          : {
              subscription_status: await planOf(ctx, user_id),
              voice_seconds: (await monthTotals(ctx, user_id, month)).voice_seconds,
            },
    };
  },
});

/** The caller's plan and what it spent in one UTC month: billing status, the monthly caps, the screens. */
export const month = userQuery({
  args: { month: monthArg },
  handler: async (ctx, { month }) => {
    return { subscription_status: await planOf(ctx, ctx.user.id), ...(await monthTotals(ctx, ctx.user.id, month)) };
  },
});

/** Every token the caller spent, in total and by category, and since `since` (GET /api/user/token-usage). */
export const tokenHistory = userQuery({
  args: { since: v.string() },
  handler: async (ctx, { since }) => {
    const days = await ctx.db
      .query('usage_daily')
      .withIndex('by_user_day', (q) => q.eq('user_id', ctx.user.id))
      .collect();
    let total = 0;
    const byCategory: Record<string, number> = {};
    for (const row of days) {
      total += row.tokens;
      byCategory[row.category] = (byCategory[row.category] ?? 0) + row.tokens;
    }
    return { total, byCategory, sinceTotal: await tokensFrom(ctx, ctx.user.id, since) };
  },
});

/** Record tokens a user spent. Only the server writes usage: a user never lowers its own count. */
export const recordTokens = serviceMutation({
  args: { user_id: v.string(), category: v.string(), tokens: v.number() },
  handler: async (ctx, { user_id, category, tokens }) => {
    await recordTokensFor(ctx, user_id, category, tokens);
    return null;
  },
});

/**
 * Award XP to a user (src/lib/xp.ts): total, level, daily goal, streak and the
 * `xp_events` rows in one transaction (model/xp.ts). Null when the user has no
 * profile. A service function: only the Next server with the service key
 * calls it, with the amount and user it decided. The SQL `award_xp` was
 * SECURITY DEFINER and took any `p_user_id` and amount from any signed-in
 * user; this function takes neither from a user.
 *
 * It is not the only writer of `xp_events`. Four user mutations award XP
 * through model/xp.ts in their own transaction: review.applyResult,
 * evaluations.save, voice.saveTeachResult and progress.saveLearn (plus the
 * mastery XP of review.applyResult and voice.saveTeachResult). In those the
 * user is the caller, so none takes an amount or a source: each reads the
 * amount from XP_REWARDS and pays once per item and period (`awardedSince`).
 * What they cannot verify is the grade that earned it, which comes from Next;
 * see each function's comment for what that leaves open.
 *
 * Here and not in account.ts because the account port is closed with its fake
 * (src/data/testing/fake.ts); it belongs to the account the day that fake
 * gains the method.
 */
export const awardXp = serviceMutation({
  args: { user_id: v.string(), amount: v.number(), source: v.string(), source_id: v.union(v.string(), v.null()) },
  handler: async (ctx, { user_id, amount, source, source_id }) => awardXpTo(ctx, user_id, amount, source, source_id),
});

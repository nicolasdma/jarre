/**
 * Awarding XP: the SQL function `award_xp` (migration 20260212200000), line by
 * line. A mutation is one serializable transaction, which is what the row lock
 * (`FOR UPDATE`) gave: total, level, daily goal, streak and the audit rows
 * change together or not at all.
 *
 * Days are UTC days, as `CURRENT_DATE` was on the Postgres server.
 *
 * Shared file: the signature is fixed after phase 0 (plan 3.7).
 */

import type { MutationCtx, QueryCtx } from '../_generated/server';
import { getRow, insertRow, nowIso, patchRow } from '../lib/rows';

/** Same shape the RPC returned (src/types: XPResult). */
export interface XpResult {
  totalXp: number;
  xpLevel: number;
  dailyXp: number;
  dailyTarget: number;
  dailyGoalHit: boolean;
  streakDays: number;
  longestStreak: number;
  levelUp: boolean;
  streakMilestone: number;
  xpAwarded: number;
}

export const DAILY_GOAL_BONUS_XP = 10;
const STREAK_MILESTONES: readonly number[] = [3, 7, 14, 30, 50, 100];
const DAY_MS = 24 * 60 * 60 * 1000;

/** Level: floor(sqrt(total_xp / 100)) + 1. */
export function xpLevelFor(totalXp: number): number {
  return Math.floor(Math.sqrt(totalXp / 100)) + 1;
}

/**
 * Add XP to a user. Returns null when the user has no profile (the SQL
 * returned `{ error: 'profile_not_found' }` and wrote nothing).
 */
export async function awardXp(
  ctx: Pick<MutationCtx, 'db'>,
  user_id: string,
  amount: number,
  source: string,
  source_id: string | null = null,
): Promise<XpResult | null> {
  const profile = await getRow(ctx, 'user_profiles', user_id);
  if (!profile) return null;

  const now = nowIso();
  const today = now.slice(0, 10);
  const yesterday = new Date(Date.parse(now) - DAY_MS).toISOString().slice(0, 10);

  // A new day starts the daily count again.
  let dailyXp = profile.daily_xp_date < today ? amount : profile.daily_xp_earned + amount;

  // Same day keeps the streak, yesterday extends it, a gap (or a first time) restarts it.
  const lastActiveDay = profile.last_active_at?.slice(0, 10) ?? null;
  let streakDays = 1;
  if (lastActiveDay === today) streakDays = profile.streak_days;
  else if (lastActiveDay === yesterday) streakDays = profile.streak_days + 1;

  const longestStreak = Math.max(profile.longest_streak, streakDays);
  let totalXp = profile.total_xp + amount;

  // The daily goal pays its bonus on the award that crosses it. The comparison
  // reads the stored count, not the reset one: that is what the SQL did.
  const dailyGoalHit =
    profile.daily_xp_earned < profile.daily_xp_target && dailyXp >= profile.daily_xp_target;
  if (dailyGoalHit) {
    totalXp += DAILY_GOAL_BONUS_XP;
    dailyXp += DAILY_GOAL_BONUS_XP;
  }

  const xpLevel = xpLevelFor(totalXp);
  const levelUp = xpLevel > profile.xp_level;
  const streakMilestone =
    STREAK_MILESTONES.includes(streakDays) && streakDays > profile.streak_days ? streakDays : 0;

  await patchRow(ctx, 'user_profiles', profile, {
    total_xp: totalXp,
    xp_level: xpLevel,
    daily_xp_earned: dailyXp,
    daily_xp_date: today,
    streak_days: streakDays,
    longest_streak: longestStreak,
    last_active_at: now,
  });

  await insertRow(ctx, 'xp_events', { user_id, xp_amount: amount, source, source_id });
  if (dailyGoalHit) {
    await insertRow(ctx, 'xp_events', {
      user_id,
      xp_amount: DAILY_GOAL_BONUS_XP,
      source: 'daily_goal_bonus',
      source_id: null,
    });
  }

  return {
    totalXp,
    xpLevel,
    dailyXp,
    dailyTarget: profile.daily_xp_target,
    dailyGoalHit,
    streakDays,
    longestStreak,
    levelUp,
    streakMilestone,
    xpAwarded: amount,
  };
}

/**
 * Whether the user already got XP from `source` for `source_id`, at or after
 * `since` (an ISO instant; '' for ever). The user-facing mutations award XP
 * by rule, never by the caller's word: the amount is a constant of
 * src/lib/constants.ts, and this read is what keeps an action from paying
 * twice (a section once ever, a review item once a day, an evaluation once a
 * resource a day, a teach session once).
 */
export async function awardedSince(
  ctx: Pick<QueryCtx, 'db'>,
  user_id: string,
  source: string,
  source_id: string,
  since = '',
): Promise<boolean> {
  const found = await ctx.db
    .query('xp_events')
    .withIndex('by_user_source', (q) =>
      q.eq('user_id', user_id).eq('source', source).eq('source_id', source_id).gte('created_at', since),
    )
    .first();
  return found !== null;
}

/** The start of today (UTC), as the ISO text `created_at` holds. */
export function startOfTodayUtc(): string {
  return `${nowIso().slice(0, 10)}T00:00:00.000Z`;
}

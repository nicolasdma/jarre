/**
 * The "usage" port: what a user spends (tokens and voice time), for the spend
 * caps of src/lib/api/rate-limit.ts and for the screens that show it, and what
 * it earns (XP). Windows are given by the caller, in UTC.
 */

import type { XPResult } from '@/types';

export interface MonthUsage {
  /** The plan: 'free' without a profile. */
  subscription_status: string;
  tokens: number;
  voice_seconds: number;
}

export interface TokenHistory {
  total: number;
  byCategory: Record<string, number>;
  /** Tokens at or after the `since` of the call. */
  sinceTotal: number;
}

export interface TokenSpend {
  /** Tokens at or after `since`. */
  tokens_since: number;
  /** The plan and the month's tokens, when a month was asked for. */
  month: { subscription_status: string; tokens: number } | null;
}

export interface VoiceSpend {
  /** Sessions started at or after `since`, and their seconds. */
  sessions_since: number;
  seconds_since: number;
  /** The plan and the month's voice seconds, when a month was asked for. */
  month: { subscription_status: string; voice_seconds: number } | null;
}

export interface UsagePort {
  /** Server only: a user's tokens since `since` and, with `month` (YYYY-MM), its plan and that month's tokens. */
  tokenSpendOf(user_id: string, since: string, month: string | null): Promise<TokenSpend>;
  /** Server only: a user's voice sessions since `since` and, with `month`, its plan and that month's voice seconds. */
  voiceSpendOf(user_id: string, since: string, month: string | null): Promise<VoiceSpend>;
  /** The signed-in user's plan and what it spent in the UTC month that contains `now` (default: now). */
  month(now?: Date): Promise<MonthUsage>;
  /** Every token the signed-in user spent, in total and by category, and since `since`. */
  tokenHistory(since: string): Promise<TokenHistory>;
  /** Server only: record tokens a user spent. Zero or less is not recorded. */
  recordTokens(user_id: string, category: string, tokens: number): Promise<void>;
  /**
   * Server only: award XP to a user, atomically with streak, level and daily
   * goal. Null when the user has no profile (src/lib/xp.ts wraps it so it
   * never throws).
   */
  awardXp(user_id: string, amount: number, source: string, source_id: string | null): Promise<XPResult | null>;
}

/** The UTC month (YYYY-MM) that contains `now`. */
export function utcMonth(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

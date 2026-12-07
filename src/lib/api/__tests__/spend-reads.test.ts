/**
 * The data-backed half of the spend caps, XP, token logging and the profile
 * reads (front H), against a fake data layer: what each asks `data` for, how
 * a failed read fails closed, and that an unconverted caller fails loudly.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { unmigratedSupabase } from '@/auth/unmigrated';
import { DataError } from '@/data';
import { FAKE_USER, fakeData, fakeProfile } from '@/data/testing/fake';
import type { TokenSpend, VoiceSpend } from '@/data/ports/usage';
import { checkTokenBudget, checkVoiceTimeBudget, readVoiceUsage, resetRateLimits } from '../rate-limit';
import { logTokenUsage } from '@/lib/db/token-usage';
import { getUserLanguage, getUserProfile } from '@/lib/db/queries/user';
import { awardXP } from '@/lib/xp';

const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(() => {
  resetRateLimits();
});

describe('checkTokenBudget', () => {
  it('reads the last 24 hours for the user it names, and no month outside managed mode', async () => {
    const asked: [string, string, string | null][] = [];
    const data = fakeData({
      usage: {
        tokenSpendOf: async (user_id, since, month): Promise<TokenSpend> => {
          asked.push([user_id, since, month]);
          return { tokens_since: 1200, month: null };
        },
      },
    });
    const budget = await checkTokenBudget(data, FAKE_USER.id, false);
    expect(budget).toMatchObject({ allowed: true, used: 1200 });
    expect(asked[0][0]).toBe(FAKE_USER.id);
    expect(Math.round((Date.now() - Date.parse(asked[0][1])) / DAY_MS)).toBe(1);
    expect(asked[0][2]).toBeNull(); // self-hosted: no monthly plan
  });

  it('refuses at the daily cap and fails closed when the read fails', async () => {
    const capped = fakeData({ usage: { tokenSpendOf: async () => ({ tokens_since: 3_000_000, month: null }) } });
    expect(await checkTokenBudget(capped, FAKE_USER.id, true)).toMatchObject({ allowed: false, reason: 'daily_cap' });
    const broken = fakeData({
      usage: {
        tokenSpendOf: async () => {
          throw new Error('backend down');
        },
      },
    });
    expect(await checkTokenBudget(broken, FAKE_USER.id, false)).toMatchObject({ allowed: false, reason: 'check_failed' });
  });

  it('throws "Ruta sin migrar" for a caller that still passes supabase', async () => {
    await expect(checkTokenBudget(unmigratedSupabase(), FAKE_USER.id, false)).rejects.toThrow('Ruta sin migrar');
  });
});

describe('readVoiceUsage and checkVoiceTimeBudget', () => {
  it('counts the sessions of the last 24 hours and refuses at the cap', async () => {
    const data = fakeData({
      usage: { voiceSpendOf: async (): Promise<VoiceSpend> => ({ sessions_since: 3, seconds_since: 400, month: null }) },
    });
    expect(await readVoiceUsage(data, FAKE_USER.id, false)).toEqual({
      ok: true,
      sessionsToday: 3,
      secondsToday: 400,
      monthly: null,
    });
    const full = fakeData({ usage: { voiceSpendOf: async () => ({ sessions_since: 150, seconds_since: 0, month: null }) } });
    expect(await checkVoiceTimeBudget(full, FAKE_USER.id, false)).toMatchObject({ allowed: false, reason: 'daily_cap' });
  });

  it('fails closed on a failed read and loudly for an unconverted caller', async () => {
    const broken = fakeData({
      usage: {
        voiceSpendOf: async () => {
          throw new Error('backend down');
        },
      },
    });
    expect(await checkVoiceTimeBudget(broken, FAKE_USER.id, false)).toMatchObject({ allowed: false, reason: 'check_failed' });
    await expect(readVoiceUsage(unmigratedSupabase(), FAKE_USER.id, false)).rejects.toThrow('Ruta sin migrar');
  });
});

describe('managed mode', () => {
  it('asks for this UTC month and applies the plan limits', async () => {
    vi.resetModules();
    vi.doMock('@/lib/config', async (actual) => ({
      ...(await actual<typeof import('@/lib/config')>()),
      IS_SELF_HOSTED: false,
    }));
    const limits = await import('../rate-limit');
    const months: (string | null)[] = [];
    const free = fakeData({
      usage: {
        tokenSpendOf: async (_u, _s, month) => {
          months.push(month);
          return { tokens_since: 10, month: { subscription_status: 'free', tokens: 60_000 } };
        },
        voiceSpendOf: async () => ({ sessions_since: 1, seconds_since: 60, month: { subscription_status: 'free', voice_seconds: 42 } }),
      },
    });
    expect(await limits.checkTokenBudget(free, FAKE_USER.id, false)).toMatchObject({ allowed: false, reason: 'monthly_cap', limit: 50_000 });
    expect(months).toEqual([new Date().toISOString().slice(0, 7)]);
    expect(await limits.readVoiceUsage(free, FAKE_USER.id, false)).toMatchObject({ ok: true, monthly: { usedSeconds: 42 } });

    const paid = fakeData({
      usage: {
        tokenSpendOf: async () => ({ tokens_since: 10, month: { subscription_status: 'active', tokens: 60_000 } }),
        voiceSpendOf: async () => ({ sessions_since: 1, seconds_since: 60, month: { subscription_status: 'active', voice_seconds: 9e9 } }),
      },
    });
    expect(await limits.checkTokenBudget(paid, FAKE_USER.id, false)).toMatchObject({ allowed: true, limit: 2_000_000 });
    expect(await limits.readVoiceUsage(paid, FAKE_USER.id, false)).toMatchObject({ monthly: null });
    vi.doUnmock('@/lib/config');
  });
});

describe('logTokenUsage', () => {
  it('records through usage.recordTokens, skips zero and never throws', async () => {
    const recorded: [string, string, number][] = [];
    const data = fakeData({ usage: { recordTokens: async (...args) => void recorded.push(args) } });
    await logTokenUsage({ userId: FAKE_USER.id, category: 'tutor', tokens: 12 }, data);
    await logTokenUsage({ userId: FAKE_USER.id, category: 'tutor', tokens: 0 }, data);
    expect(recorded).toEqual([[FAKE_USER.id, 'tutor', 12]]);
    const broken = fakeData({
      usage: {
        recordTokens: async () => {
          throw new Error('down');
        },
      },
    });
    await expect(logTokenUsage({ userId: FAKE_USER.id, category: 'tutor', tokens: 5 }, broken)).resolves.toBeUndefined();
  });
});

describe('awardXP', () => {
  it('awards through usage.awardXp and returns its result', async () => {
    const result = { totalXp: 30, xpLevel: 1, dailyXp: 30, dailyTarget: 50, dailyGoalHit: false, streakDays: 1, longestStreak: 1, levelUp: false, streakMilestone: 0, xpAwarded: 30 };
    const calls: unknown[][] = [];
    const data = fakeData({ usage: { awardXp: async (...args) => (calls.push(args), result) } });
    expect(await awardXP(data, FAKE_USER.id, 30, 'review')).toEqual(result);
    expect(calls).toEqual([[FAKE_USER.id, 30, 'review', null]]);
  });

  it('is null on a failure or no profile, and loud for an unconverted caller', async () => {
    const none = fakeData({ usage: { awardXp: async () => null } });
    expect(await awardXP(none, FAKE_USER.id, 5, 'x')).toBeNull();
    const broken = fakeData({
      usage: {
        awardXp: async () => {
          throw new Error('down');
        },
      },
    });
    expect(await awardXP(broken, FAKE_USER.id, 5, 'x')).toBeNull();
    await expect(awardXP(unmigratedSupabase(), FAKE_USER.id, 5, 'x')).rejects.toThrow('Ruta sin migrar');
  });
});

describe('getUserLanguage and getUserProfile', () => {
  it('read the signed-in profile, with the old defaults when there is none', async () => {
    const data = fakeData({}, fakeProfile({ language: 'en', current_phase: '3' }));
    expect(await getUserLanguage(data, FAKE_USER.id)).toBe('en');
    expect(await getUserProfile(data)).toEqual({ language: 'en', currentPhase: '3' });
    const missing = fakeData({
      account: {
        profile: async () => {
          throw new DataError('not_found', 'no profile');
        },
      },
    });
    expect(await getUserProfile(missing)).toEqual({ language: 'es', currentPhase: '1' });
    await expect(getUserLanguage(unmigratedSupabase(), FAKE_USER.id)).rejects.toThrow('Ruta sin migrar');
  });
});

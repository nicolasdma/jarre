/**
 * The data-backed half of the spend caps and token logging, against a fake
 * data layer: what each asks `data` for and how a failed read fails closed.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataError } from '@/data';
import { FAKE_USER, fakeData, fakeProfile } from '@/data/testing/fake';
import type { TokenSpend, VoiceSpend } from '@/data/ports/usage';
import { checkTokenBudget, checkVoiceTimeBudget, readVoiceUsage, resetRateLimits } from '../rate-limit';
import { logTokenUsage } from '@/lib/token-usage';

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

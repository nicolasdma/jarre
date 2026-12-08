/**
 * The usage domain (front H): the spend caps read from the day totals must
 * equal what summing the rows gave on Supabase, for a rolling 24-hour window
 * and for a month; a user reads only its own usage; only the server writes it.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { insertRow } from '../../convex/lib/rows';
import { recordVoiceSeconds } from '../../convex/model/usage';
import { errorCode, GUEST, harness, OWNER, service, wrongService, type TestConvex } from './harness';

/** A token row at a given instant, with its day total kept as recordTokens keeps it. */
async function seedTokens(t: TestConvex, user_id: string, created_at: string, category: string, tokens: number) {
  await t.run(async (ctx) => {
    await insertRow(ctx, 'token_usage', { user_id, category, tokens, created_at });
    const day = created_at.slice(0, 10);
    const daily = await ctx.db
      .query('usage_daily')
      .withIndex('by_user_day', (q) => q.eq('user_id', user_id).eq('day', day).eq('category', category))
      .unique();
    if (daily) await ctx.db.patch(daily._id, { tokens: daily.tokens + tokens });
    else await ctx.db.insert('usage_daily', { user_id, day, category, tokens });
  });
}

const ROWS: [string, string, number][] = [
  ['2026-11-30T23:59:59.000Z', 'tutor', 1000],
  ['2026-12-01T00:00:00.000Z', 'tutor', 7],
  ['2026-12-05T08:00:00.000Z', 'evaluate', 300],
  ['2026-12-06T09:59:59.999Z', 'tutor', 11],
  ['2026-12-06T10:00:00.000Z', 'quiz', 13],
  ['2026-12-06T23:00:00.000Z', 'tutor', 17],
  ['2026-12-07T00:00:00.000Z', 'tutor', 19],
  ['2026-12-07T09:30:00.000Z', 'evaluate', 23],
];

/** The old answer: every row at or after `since`. */
const sumSince = (since: string) => ROWS.filter(([at]) => at >= since).reduce((sum, [, , n]) => sum + n, 0);

async function seeded() {
  const h = await harness();
  for (const [at, category, tokens] of ROWS) await seedTokens(h.t, OWNER.id, at, category, tokens);
  await seedTokens(h.t, GUEST.id, '2026-12-06T12:00:00.000Z', 'tutor', 5000);
  return h;
}

describe('usage.tokenSpendOf (service)', () => {
  it('equals summing the rows for any rolling window, at the edges of a day too', async () => {
    const { anonymous } = await seeded();
    for (const since of [
      '2026-12-06T10:00:00.000Z',
      '2026-12-06T09:59:59.999Z',
      '2026-12-06T00:00:00.000Z',
      '2026-12-05T23:59:59.999Z',
      '2026-12-07T09:30:00.000Z',
      '2026-12-07T09:30:00.001Z',
      '2026-11-01T00:00:00.000Z',
    ]) {
      const spend = await anonymous.query(api.usage.tokenSpendOf, { ...service, user_id: OWNER.id, since, month: null });
      expect(spend.tokens_since, since).toBe(sumSince(since));
      expect(spend.month).toBeNull();
    }
  });

  it('gives the plan and the month\'s tokens, the month bounded on both ends', async () => {
    const { anonymous, t } = await seeded();
    const spend = await anonymous.query(api.usage.tokenSpendOf, {
      ...service,
      user_id: OWNER.id,
      since: '2026-12-06T10:00:00.000Z',
      month: '2026-12',
    });
    const december = ROWS.filter(([at]) => at.startsWith('2026-12')).reduce((sum, [, , n]) => sum + n, 0);
    expect(spend.month).toEqual({ subscription_status: 'free', tokens: december });
    const november = await anonymous.query(api.usage.tokenSpendOf, {
      ...service,
      user_id: OWNER.id,
      since: '2026-12-06T10:00:00.000Z',
      month: '2026-11',
    });
    expect(november.month?.tokens).toBe(1000);

    await t.run(async (ctx) => {
      const profile = await ctx.db.query('user_profiles').withIndex('by_id_key', (q) => q.eq('id', OWNER.id)).unique();
      await ctx.db.patch(profile!._id, { subscription_status: 'active' });
    });
    const paid = await anonymous.query(api.usage.tokenSpendOf, {
      ...service,
      user_id: OWNER.id,
      since: '2026-12-06T10:00:00.000Z',
      month: '2026-12',
    });
    expect(paid.month?.subscription_status).toBe('active');
  });

  it('refuses without the service key, even a signed-in user asking for itself', async () => {
    const { owner, anonymous } = await seeded();
    const args = { user_id: OWNER.id, since: '2026-12-06T10:00:00.000Z', month: null };
    expect(await errorCode(owner.query(api.usage.tokenSpendOf, { ...wrongService, ...args }))).toBe('forbidden');
    expect(await errorCode(anonymous.query(api.usage.voiceSpendOf, { ...wrongService, ...args }))).toBe('forbidden');
  });
});

describe('usage.voiceSpendOf (service)', () => {
  it('counts sessions started in the window, an open one included, and the month from voice_daily', async () => {
    const { anonymous, t } = await harness();
    await t.run(async (ctx) => {
      for (const [started_at, duration_seconds] of [
        ['2026-12-06T09:00:00.000Z', 600],
        ['2026-12-06T11:00:00.000Z', 120],
        ['2026-12-07T08:00:00.000Z', null],
      ] as const) {
        await insertRow(ctx, 'voice_sessions', { user_id: OWNER.id, started_at, duration_seconds });
        if (duration_seconds) await recordVoiceSeconds(ctx, OWNER.id, started_at, duration_seconds);
      }
      await insertRow(ctx, 'voice_sessions', { user_id: GUEST.id, started_at: '2026-12-06T12:00:00.000Z', duration_seconds: 900 });
    });
    const spend = await anonymous.query(api.usage.voiceSpendOf, {
      ...service,
      user_id: OWNER.id,
      since: '2026-12-06T10:00:00.000Z',
      month: '2026-12',
    });
    expect(spend).toEqual({
      sessions_since: 2,
      seconds_since: 120,
      month: { subscription_status: 'free', voice_seconds: 720 },
    });
  });
});

describe('usage.month and usage.tokenHistory (own reads)', () => {
  it('reads the caller\'s own usage, never another user\'s', async () => {
    const { owner, guest } = await seeded();
    const mine = await owner.query(api.usage.month, { month: '2026-12' });
    expect(mine.tokens).toBe(sumSince('2026-12-01T00:00:00.000Z'));
    expect(mine.voice_seconds).toBe(0);
    expect((await guest.query(api.usage.month, { month: '2026-12' })).tokens).toBe(5000);

    const history = await owner.query(api.usage.tokenHistory, { since: '2026-12-06T10:00:00.000Z' });
    expect(history.total).toBe(sumSince('2000-01-01'));
    expect(history.byCategory).toEqual({ tutor: 1054, evaluate: 323, quiz: 13 });
    expect(history.sinceTotal).toBe(sumSince('2026-12-06T10:00:00.000Z'));
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await harness();
    expect(await errorCode(anonymous.query(api.usage.month, { month: '2026-12' }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.usage.tokenHistory, { since: '2026-12-01' }))).toBe('forbidden');
  });
});

describe('usage.recordTokens (service)', () => {
  it('writes the row and the day total, and nothing for zero', async () => {
    const { anonymous, owner } = await harness();
    await anonymous.mutation(api.usage.recordTokens, { ...service, user_id: OWNER.id, category: 'tutor', tokens: 40 });
    await anonymous.mutation(api.usage.recordTokens, { ...service, user_id: OWNER.id, category: 'tutor', tokens: 2 });
    await anonymous.mutation(api.usage.recordTokens, { ...service, user_id: OWNER.id, category: 'tutor', tokens: 0 });
    const history = await owner.query(api.usage.tokenHistory, { since: '2000-01-01T00:00:00.000Z' });
    expect(history).toEqual({ total: 42, byCategory: { tutor: 42 }, sinceTotal: 42 });
  });

  it('refuses a user writing its own usage', async () => {
    const { owner } = await harness();
    expect(
      await errorCode(
        owner.mutation(api.usage.recordTokens, { ...wrongService, user_id: OWNER.id, category: 'tutor', tokens: -1000 }),
      ),
    ).toBe('forbidden');
  });
});

describe('usage.awardXp (service)', () => {
  it('awards XP to the user the server names and records the event', async () => {
    const { anonymous, owner, t } = await harness();
    const result = await anonymous.mutation(api.usage.awardXp, {
      ...service,
      user_id: OWNER.id,
      amount: 30,
      source: 'review',
      source_id: 'card-1',
    });
    expect(result?.xpAwarded).toBe(30);
    expect((await owner.query(api.account.profile, {})).total_xp).toBe(result?.totalXp);
    const events = await t.run((ctx) => ctx.db.query('xp_events').collect());
    expect(events.map((e) => [e.user_id, e.source, e.source_id])).toContainEqual([OWNER.id, 'review', 'card-1']);
    expect(events.every((e) => e.user_id === OWNER.id)).toBe(true);
  });

  it('is null for a user with no profile', async () => {
    const { anonymous } = await harness();
    expect(
      await anonymous.mutation(api.usage.awardXp, { ...service, user_id: 'nobody', amount: 5, source: 'x', source_id: null }),
    ).toBeNull();
  });

  it('refuses a signed-in user awarding itself, which the SQL function allowed', async () => {
    const { t, owner } = await harness();
    // The user's own session, with no service key (what a browser holding its token can send) and with a guessed one.
    for (const key of [{}, wrongService]) {
      await expect(
        owner.mutation(api.usage.awardXp, { ...key, user_id: OWNER.id, amount: 9999, source: 'x', source_id: null } as never),
      ).rejects.toThrow();
    }
    expect(await errorCode(
      owner.mutation(api.usage.awardXp, { ...wrongService, user_id: OWNER.id, amount: 9999, source: 'x', source_id: null }),
    )).toBe('forbidden');
    expect(await t.run((ctx) => ctx.db.query('xp_events').collect())).toEqual([]);
    expect((await owner.query(api.account.profile, {})).total_xp).toBe(0);
  });
});

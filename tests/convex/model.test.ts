import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bumpVersion, curriculumSourceFor } from '../../convex/model/content';
import { log } from '../../convex/model/consumption';
import { setConceptLevel } from '../../convex/model/mastery';
import { enrollCards, enrollQuestions, reviewStatsOf } from '../../convex/model/review';
import { recordTokens, recordVoiceSeconds } from '../../convex/model/usage';
import { awardXp, xpLevelFor } from '../../convex/model/xp';
import { getRow, insertRow, patchRow } from '../../convex/lib/rows';
import { bareConvex, OWNER, seedProfile, type TestConvex } from './harness';

let t: TestConvex;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-07T15:00:00.000Z'));
  t = bareConvex();
  await seedProfile(t, OWNER);
});

afterEach(() => {
  vi.useRealTimers();
});

const profile = () => t.run(async (ctx) => (await getRow(ctx, 'user_profiles', OWNER.id))!);

describe('awardXp (the SQL function award_xp)', () => {
  it('returns null and writes nothing for a user with no profile', async () => {
    const result = await t.run((ctx) => awardXp(ctx, 'nobody', 10, 'review'));
    expect(result).toBeNull();
    expect(await t.run((ctx) => ctx.db.query('xp_events').collect())).toHaveLength(0);
  });

  it('first award: streak 1, total, level, one audit row', async () => {
    const result = await t.run((ctx) => awardXp(ctx, OWNER.id, 20, 'review', 'card-1'));
    expect(result).toMatchObject({
      totalXp: 20, xpLevel: 1, dailyXp: 20, dailyTarget: 50, dailyGoalHit: false,
      streakDays: 1, longestStreak: 1, levelUp: false, streakMilestone: 0, xpAwarded: 20,
    });
    const stored = await profile();
    expect(stored).toMatchObject({ total_xp: 20, daily_xp_earned: 20, daily_xp_date: '2026-12-07', streak_days: 1 });
    expect(stored.last_active_at).toBe('2026-12-07T15:00:00.000Z');
    const events = await t.run((ctx) => ctx.db.query('xp_events').collect());
    expect(events.map((e) => [e.xp_amount, e.source, e.source_id])).toEqual([[20, 'review', 'card-1']]);
  });

  it('same day keeps the streak and adds to the daily count', async () => {
    await t.run((ctx) => awardXp(ctx, OWNER.id, 20, 'review'));
    const result = await t.run((ctx) => awardXp(ctx, OWNER.id, 5, 'review'));
    expect(result).toMatchObject({ totalXp: 25, dailyXp: 25, streakDays: 1 });
  });

  it('crossing the daily goal pays 10 once, with its own audit row', async () => {
    await t.run((ctx) => awardXp(ctx, OWNER.id, 45, 'review'));
    const crossing = await t.run((ctx) => awardXp(ctx, OWNER.id, 10, 'review'));
    expect(crossing).toMatchObject({ dailyGoalHit: true, totalXp: 65, dailyXp: 65 });
    const after = await t.run((ctx) => awardXp(ctx, OWNER.id, 10, 'review'));
    expect(after).toMatchObject({ dailyGoalHit: false, totalXp: 75 });
    const bonus = (await t.run((ctx) => ctx.db.query('xp_events').collect())).filter((e) => e.source === 'daily_goal_bonus');
    expect(bonus.map((e) => e.xp_amount)).toEqual([10]);
  });

  it('the next day extends the streak and restarts the daily count; a gap restarts the streak', async () => {
    await t.run((ctx) => awardXp(ctx, OWNER.id, 20, 'review'));
    vi.setSystemTime(new Date('2026-12-08T01:00:00.000Z'));
    expect(await t.run((ctx) => awardXp(ctx, OWNER.id, 5, 'review'))).toMatchObject({ streakDays: 2, longestStreak: 2, dailyXp: 5, totalXp: 25 });
    vi.setSystemTime(new Date('2026-12-11T01:00:00.000Z'));
    expect(await t.run((ctx) => awardXp(ctx, OWNER.id, 5, 'review'))).toMatchObject({ streakDays: 1, longestStreak: 2 });
  });

  it('reports a streak milestone only on the day it is reached', async () => {
    await t.run(async (ctx) => {
      const p = (await getRow(ctx, 'user_profiles', OWNER.id))!;
      await patchRow(ctx, 'user_profiles', p, { streak_days: 2, longest_streak: 2, last_active_at: '2026-12-06T10:00:00.000Z', daily_xp_date: '2026-12-06' });
    });
    expect(await t.run((ctx) => awardXp(ctx, OWNER.id, 5, 'review'))).toMatchObject({ streakDays: 3, streakMilestone: 3 });
    expect(await t.run((ctx) => awardXp(ctx, OWNER.id, 5, 'review'))).toMatchObject({ streakDays: 3, streakMilestone: 0 });
  });

  it('levels up at floor(sqrt(total / 100)) + 1', async () => {
    expect([0, 99, 100, 399, 400, 900].map(xpLevelFor)).toEqual([1, 1, 2, 2, 3, 4]);
    const result = await t.run((ctx) => awardXp(ctx, OWNER.id, 100, 'evaluation'));
    // 100 crosses the daily goal too: 110 in total.
    expect(result).toMatchObject({ totalXp: 110, xpLevel: 2, levelUp: true });
  });
});

describe('setConceptLevel', () => {
  it('creates the progress row and a history entry from level 0', async () => {
    const result = await t.run((ctx) => setConceptLevel(ctx, OWNER.id, 'c1', '1', { type: 'evaluation', id: 'ev1' }, { level_1_score: 80 }));
    expect(result).toMatchObject({ old_level: '0', new_level: '1' });
    expect(result.progress).toMatchObject({ user_id: OWNER.id, concept_id: 'c1', level: '1', level_1_score: 80 });
    const history = await t.run((ctx) => ctx.db.query('mastery_history').collect());
    expect(history.map((h) => [h.old_level, h.new_level, h.trigger_type, h.trigger_id])).toEqual([['0', '1', 'evaluation', 'ev1']]);
  });

  it('updates the same row the second time (one row per user and concept)', async () => {
    await t.run((ctx) => setConceptLevel(ctx, OWNER.id, 'c1', '1', { type: 'evaluation' }));
    const second = await t.run((ctx) => setConceptLevel(ctx, OWNER.id, 'c1', '2', { type: 'project' }));
    expect(second).toMatchObject({ old_level: '1', new_level: '2' });
    expect(await t.run((ctx) => ctx.db.query('concept_progress').collect())).toHaveLength(1);
    const history = await t.run((ctx) => ctx.db.query('mastery_history').collect());
    expect(history.map((h) => h.trigger_id)).toEqual([null, null]);
  });
});

describe('enrollCards and enrollQuestions', () => {
  it('enrolls new cards as due now, skips the enrolled ones and keeps the stored totals', async () => {
    expect(await t.run((ctx) => enrollCards(ctx, OWNER.id, ['a', 'b', 'a']))).toBe(2);
    expect(await t.run((ctx) => enrollCards(ctx, OWNER.id, ['b', 'c']))).toBe(1);
    expect(await t.run((ctx) => enrollQuestions(ctx, OWNER.id, ['q1']))).toBe(1);
    const rows = await t.run((ctx) => ctx.db.query('review_schedule').collect());
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ card_id: 'a', question_id: null, ease_factor: 2.5, interval_days: 0, fsrs_state: 0, next_review_at: '2026-12-07T15:00:00.000Z' });
    expect(await t.run((ctx) => reviewStatsOf(ctx, OWNER.id))).toMatchObject({ cards: 3, questions: 1, total: 4 });
  });

  it('enrolling nothing new writes nothing', async () => {
    await t.run((ctx) => enrollCards(ctx, OWNER.id, ['a']));
    expect(await t.run((ctx) => enrollCards(ctx, OWNER.id, ['a']))).toBe(0);
    expect(await t.run((ctx) => reviewStatsOf(ctx, OWNER.id))).toMatchObject({ total: 1 });
  });
});

describe('recordTokens and recordVoiceSeconds', () => {
  it('logs the row and adds to the total of its UTC day and category', async () => {
    await t.run((ctx) => recordTokens(ctx, OWNER.id, 'evaluation', 100));
    await t.run((ctx) => recordTokens(ctx, OWNER.id, 'evaluation', 50));
    await t.run((ctx) => recordTokens(ctx, OWNER.id, 'tutor', 7));
    await t.run((ctx) => recordTokens(ctx, OWNER.id, 'tutor', 0));
    expect(await t.run((ctx) => ctx.db.query('token_usage').collect())).toHaveLength(3);
    const daily = await t.run((ctx) => ctx.db.query('usage_daily').collect());
    expect(daily.map((d) => [d.day, d.category, d.tokens])).toEqual([
      ['2026-12-07', 'evaluation', 150],
      ['2026-12-07', 'tutor', 7],
    ]);
  });

  it('adds voice seconds to the day the session started', async () => {
    await t.run((ctx) => recordVoiceSeconds(ctx, OWNER.id, '2026-12-06T23:59:00.000Z', 120));
    await t.run((ctx) => recordVoiceSeconds(ctx, OWNER.id, '2026-12-06T10:00:00.000Z', 30));
    const daily = await t.run((ctx) => ctx.db.query('voice_daily').collect());
    expect(daily.map((d) => [d.day, d.seconds, d.sessions])).toEqual([['2026-12-06', 150, 2]]);
  });
});

describe('consumption.log and content.bumpVersion', () => {
  it('logs an event with the column defaults', async () => {
    const row = await t.run((ctx) => log(ctx, OWNER.id, { event_type: 'evaluated', resource_id: 'r1', metadata: { score: 80 } }));
    expect(row).toMatchObject({ user_id: OWNER.id, event_type: 'evaluated', resource_id: 'r1', user_resource_id: null, notes: null });
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('bumps the content version of a resource; null if there is none', async () => {
    expect(await t.run((ctx) => bumpVersion(ctx, 'missing'))).toBeNull();
    expect(curriculumSourceFor(null)).toBe('core');
    expect(curriculumSourceFor(OWNER.id)).toBe('user_generated');
  });
});

describe('row helpers', () => {
  it('patchRow touches updated_at only on the tables that had the trigger, and never changes the id', async () => {
    const before = await profile();
    vi.setSystemTime(new Date('2026-12-07T16:00:00.000Z'));
    await t.run(async (ctx) => {
      const p = (await getRow(ctx, 'user_profiles', OWNER.id))!;
      await patchRow(ctx, 'user_profiles', p, { id: 'other', language: 'en' } as never);
    });
    const after = await profile();
    expect(after.id).toBe(OWNER.id);
    expect(after.updated_at).toBe('2026-12-07T16:00:00.000Z');
    expect(after.updated_at > before.updated_at).toBe(true);
    // xp_events had no trigger: no updated_at appears.
    const event = await t.run(async (ctx) => {
      const e = await insertRow(ctx, 'xp_events', { user_id: OWNER.id, xp_amount: 1, source: 's' });
      return await patchRow(ctx, 'xp_events', e, { xp_amount: 2 });
    });
    expect(event).not.toHaveProperty('updated_at');
  });
});

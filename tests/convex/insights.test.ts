import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { insertRow } from '../../convex/lib/rows';
import { errorCode, GUEST, harness, OWNER, type TestConvex } from './harness';

const suggestion = (title: string, priority: number, type = 'gap_detection') => ({
  type,
  title,
  description: 'd',
  action_type: 'review',
  action_data: {},
  concept_ids: [],
  priority,
  expires_at: '2999-01-01T00:00:00.000Z',
});

async function seedConcepts(t: TestConvex) {
  await t.run(async (ctx) => {
    await insertRow(ctx, 'concepts', { id: 'c-a', name: 'Alpha', slug: 'alpha', canonical_definition: 'A def', phase: '1' });
    await insertRow(ctx, 'concepts', { id: 'c-b', name: 'Beta', slug: 'beta', canonical_definition: 'B def', phase: '1' });
    await insertRow(ctx, 'concepts', { id: 'c-c', name: 'Gamma', slug: 'gamma', canonical_definition: 'C def', phase: '1' });
  });
}

describe('insights: saving, listing, status', () => {
  it('saves for the caller, skips a pending duplicate, lists by priority then newest', async () => {
    const { owner, guest } = await harness();
    expect(await owner.mutation(api.insights.save, { suggestions: [suggestion('low', 0.2), suggestion('high', 0.9)] })).toBe(2);
    expect(await owner.mutation(api.insights.save, { suggestions: [suggestion('high', 0.9), suggestion('mid', 0.5)] })).toBe(1);

    const pending = await owner.query(api.insights.pending, {});
    expect(pending.map((s) => s.title)).toEqual(['high', 'mid', 'low']);
    expect(pending.every((s) => s.user_id === OWNER.id && s.status === 'pending')).toBe(true);
    expect(await guest.query(api.insights.pending, {})).toEqual([]);
  });

  it('answers at most ten', async () => {
    const { owner } = await harness();
    await owner.mutation(api.insights.save, { suggestions: Array.from({ length: 12 }, (_, i) => suggestion(`s${i}`, i / 20)) });
    expect(await owner.query(api.insights.pending, {})).toHaveLength(10);
  });

  it('accepts or dismisses an own suggestion; someone else\'s is left alone', async () => {
    const { owner, guest } = await harness();
    await owner.mutation(api.insights.save, { suggestions: [suggestion('one', 0.5), suggestion('two', 0.4)] });
    const [one, two] = await owner.query(api.insights.pending, {});
    expect(await owner.mutation(api.insights.setStatus, { id: one.id, status: 'accepted' })).toBe(true);
    expect(await guest.mutation(api.insights.setStatus, { id: two.id, status: 'dismissed' })).toBe(false);
    expect(await owner.mutation(api.insights.setStatus, { id: 'gone', status: 'dismissed' })).toBe(false);
    expect((await owner.query(api.insights.pending, {})).map((s) => s.id)).toEqual([two.id]);
    // Once it is no longer pending, the same title can be suggested again.
    expect(await owner.mutation(api.insights.save, { suggestions: [suggestion('one', 0.5)] })).toBe(1);
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await harness();
    expect(await errorCode(anonymous.query(api.insights.pending, {}))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.insights.save, { suggestions: [] }))).toBe('forbidden');
  });
});

describe('insights: what the engine reads', () => {
  it('a resource\'s links with the user\'s level; someone else\'s resource reads as none (family B)', async () => {
    const { t, owner, guest } = await harness();
    await seedConcepts(t);
    const id = await owner.mutation(api.userResources.startIngest, { title: 'Paper', url: null, type: 'paper', user_notes: 'n' });
    await owner.mutation(api.userResources.finishIngest, {
      id,
      summary: 's',
      extracted_concepts: [],
      coverage_score: 1,
      links: [{ concept_id: 'c-a', relationship: 'extends', relevance_score: 0.9, extracted_concept_name: 'alpha', explanation: null }],
      log_metadata: {},
    });
    await t.run((ctx) => insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-a', level: '1' }));
    await t.run((ctx) => insertRow(ctx, 'concept_progress', { user_id: GUEST.id, concept_id: 'c-a', level: '4' }));

    expect(await owner.query(api.insights.resourceLinks, { user_resource_id: id })).toEqual({
      title: 'Paper',
      type: 'paper',
      links: [{ concept_id: 'c-a', relationship: 'extends', extracted_concept_name: 'alpha', level: '1', concept_name: 'Alpha' }],
    });
    expect(await guest.query(api.insights.resourceLinks, { user_resource_id: id })).toBeNull();
  });

  it('gaps: stale levels above 0, the tutor\'s memory, and only the names they need', async () => {
    const { t, owner } = await harness();
    await seedConcepts(t);
    await t.run(async (ctx) => {
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-a', level: '2', last_evaluated_at: '2026-01-01T00:00:00.000Z' });
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-b', level: '0', last_evaluated_at: '2026-01-01T00:00:00.000Z' });
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-c', level: '3', last_evaluated_at: '2026-12-06T00:00:00.000Z' });
      await insertRow(ctx, 'concept_progress', { user_id: GUEST.id, concept_id: 'c-b', level: '3', last_evaluated_at: '2026-01-01T00:00:00.000Z' });
      await insertRow(ctx, 'learner_concept_memory', { user_id: OWNER.id, concept_id: 'c-b', open_questions: ['q1', 'q2'] });
    });
    const gaps = await owner.query(api.insights.gaps, { before: '2026-11-23T00:00:00.000Z' });
    expect(gaps.stale).toEqual([{ concept_id: 'c-a', level: '2', last_evaluated_at: '2026-01-01T00:00:00.000Z' }]);
    expect(gaps.memory).toEqual([{ concept_id: 'c-b', open_questions: ['q1', 'q2'], misconceptions: [] }]);
    expect(gaps.names).toEqual({ 'c-a': 'Alpha', 'c-b': 'Beta' });
  });

  it('advanced concepts: level 2 or more, with their definitions', async () => {
    const { t, owner } = await harness();
    await seedConcepts(t);
    await t.run(async (ctx) => {
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-a', level: '2' });
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-b', level: '4' });
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-c', level: '1' });
    });
    const advanced = await owner.query(api.insights.advancedConcepts, {});
    expect(advanced.levels).toBe(2);
    expect(advanced.concepts.map((c) => [c.id, c.canonical_definition]).sort()).toEqual([
      ['c-a', 'A def'],
      ['c-b', 'B def'],
    ]);
  });
});

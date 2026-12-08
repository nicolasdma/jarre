/**
 * Bounded inputs (finding 4 of the access review, 2026-12-07): a list
 * argument past its bound is `invalid` before anything is read or written,
 * and a count the caller asks for is clamped (convex/lib/limits.ts).
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { bounded, MAX_IDS, MAX_ITEMS, MAX_MEMORY_STRINGS, MAX_PAGE, MAX_STATE_CHARS } from '../../convex/lib/limits';
import { insertRow } from '../../convex/lib/rows';
import { errorCode, harness, OWNER } from './harness';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);

async function setup() {
  const h = await harness();
  await h.t.run(async (ctx) => {
    await insertRow(ctx, 'resources', { id: 'r1', title: 'Lesson', type: 'lecture', phase: '1', section_count: 2 });
  });
  return h;
}

describe('bounded', () => {
  it('clamps to 0..max and reads nonsense as 0', () => {
    expect(bounded(12)).toBe(12);
    expect(bounded(1e12)).toBe(MAX_PAGE);
    expect(bounded(-5)).toBe(0);
    expect(bounded(Number.NaN)).toBe(0);
    expect(bounded(2.9)).toBe(2);
  });
});

describe('a list past its bound is invalid, writing nothing', () => {
  it('evaluations: saveContext ids, save questions, record questions', async () => {
    const { t, owner } = await setup();
    expect(await errorCode(owner.query(api.evaluations.saveContext, { resource_id: 'r1', concept_ids: ids(MAX_IDS + 1) }))).toBe('invalid');
    const question = { concept_id: 'c', type: 'explanation' as const, question: 'q' };
    const questions = Array.from({ length: MAX_ITEMS + 1 }, () => question);
    expect(await errorCode(owner.mutation(api.evaluations.save, {
      resource_id: 'r1', overall_score: 0, predicted_score: null, prompt_version: 'v', eval_method: 'text',
      voice_session_id: null, trigger_type: 'evaluation', questions, mastery: [], touch: [],
    }))).toBe('invalid');
    expect(await errorCode(owner.mutation(api.evaluations.record, {
      resource_id: 'r1', overall_score: 0, predicted_score: null, prompt_version: 'v', questions,
    }))).toBe('invalid');
    expect(await t.run((ctx) => ctx.db.query('evaluations').collect())).toEqual([]);
  });

  it('tutor memory: too many entries, or too many strings in one list', async () => {
    const { t, owner } = await setup();
    const entries = Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({ concept_id: `c-${i}` }));
    expect(await errorCode(owner.mutation(api.tutorMemory.merge, { entries }))).toBe('invalid');
    const long = [{ concept_id: 'c', misconceptions: ids(MAX_MEMORY_STRINGS + 1) }];
    expect(await errorCode(owner.mutation(api.tutorMemory.merge, { entries: long }))).toBe('invalid');
    expect(await errorCode(owner.query(api.tutorMemory.get, { concept_ids: ids(MAX_IDS + 1) }))).toBe('invalid');
    expect(await t.run((ctx) => ctx.db.query('learner_concept_memory').collect())).toEqual([]);
  });

  it('insights: too many suggestions', async () => {
    const { t, owner } = await setup();
    const suggestion = {
      type: 't', title: 'x', description: 'd', action_type: 'a', action_data: null, concept_ids: [], priority: 1,
      expires_at: '2027-01-01T00:00:00.000Z',
    };
    const suggestions = Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({ ...suggestion, title: `s-${i}` }));
    expect(await errorCode(owner.mutation(api.insights.save, { suggestions }))).toBe('invalid');
    expect(await t.run((ctx) => ctx.db.query('insight_suggestions').collect())).toEqual([]);
  });

  it('learn progress: too many sections, or a state past its size', async () => {
    const { t, owner } = await setup();
    const save = { resource_id: 'r1', current_step: 'learn', active_section: 0, section_state: {}, review_state: null };
    expect(await errorCode(owner.mutation(api.progress.saveLearn, { ...save, completed_sections: Array.from({ length: MAX_IDS + 1 }, (_, i) => i) }))).toBe('invalid');
    expect(await errorCode(owner.mutation(api.progress.saveLearn, {
      ...save, completed_sections: [], section_state: { big: 'x'.repeat(MAX_STATE_CHARS) },
    }))).toBe('invalid');
    expect(await t.run((ctx) => ctx.db.query('learn_progress').collect())).toEqual([]);
  });

  it('review, voice and content queries: too many concept ids', async () => {
    const { owner } = await setup();
    expect(await errorCode(owner.query(api.review.random, { concept_ids: ids(MAX_IDS + 1), section_id: null, exclude_id: null, pick: 0 }))).toBe('invalid');
    expect(await errorCode(owner.query(api.voice.sectionContext, { section_id: 's', resource_id: null, concept_ids: ids(MAX_IDS + 1) }))).toBe('invalid');
    expect(await errorCode(owner.query(api.content.conceptDefinitions, { concept_ids: ids(MAX_IDS + 1) }))).toBe('invalid');
  });
});

describe('a count the caller asks for is clamped', () => {
  it('the review header reads at most MAX_PAGE rows however large the cap', async () => {
    const { t, owner } = await setup();
    await t.run(async (ctx) => {
      await insertRow(ctx, 'concepts', { id: 'c', name: 'C', slug: 'c', canonical_definition: 'C.', phase: '1' });
      for (let i = 0; i < MAX_PAGE + 3; i++) {
        const card = await insertRow(ctx, 'concept_cards', {
          id: `k-${i}`, concept_id: 'c', card_type: 'recall', front_content: {}, back_content: {},
        });
        await insertRow(ctx, 'review_schedule', { user_id: OWNER.id, card_id: card.id, next_review_at: '2026-01-01T00:00:00.000Z' });
      }
    });
    const counts = await owner.query(api.review.headerCounts, {
      now: '2026-12-07T00:00:00.000Z', today_start: '2026-12-07T00:00:00.000Z', cap: 1e9,
    });
    expect(counts.due).toBe(MAX_PAGE);
    expect((await owner.query(api.review.headerCounts, {
      now: '2026-12-07T00:00:00.000Z', today_start: '2026-12-07T00:00:00.000Z', cap: -3,
    })).due).toBe(0);
  });
});

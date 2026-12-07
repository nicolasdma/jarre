/**
 * convex/evaluations.ts on convex-test (plan 6.1): the happy path, no session,
 * an account off the list, and someone else's rows, for every function; plus
 * what front D's sheet asks (plan 5.3): `save` is all or nothing, questions
 * and responses of someone else's evaluation are not read (family B), and the
 * concept name comes resolved.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { insertRow } from '../../convex/lib/rows';
import { dataForUser } from '../../src/data';
import type { Transport } from '../../src/data/convex/client';
import { saveEvaluationResults } from '../../src/lib/evaluate/save-results';
import { errorCode, GUEST, harness, OWNER, SERVICE_KEY, type TestConvex } from './harness';

const RESOURCE = 'ddia-ch1';

async function seedContent(t: TestConvex) {
  await t.run(async (ctx) => {
    await insertRow(ctx, 'resources', { id: RESOURCE, title: 'DDIA 1', type: 'book', phase: '1', author: 'Kleppmann' });
    await insertRow(ctx, 'resources', { id: 'guest-own', title: 'Guest notes', type: 'article', phase: '1', created_by: GUEST.id });
    for (const [id, name] of [['reliability', 'Reliability'], ['scalability', 'Scalability']] as const) {
      await insertRow(ctx, 'concepts', { id, name, slug: id, canonical_definition: `${name}.`, phase: '1' });
      await insertRow(ctx, 'resource_concepts', { resource_id: RESOURCE, concept_id: id });
    }
    await insertRow(ctx, 'question_bank', {
      id: 'qb-1', concept_id: 'reliability', type: 'definition', question_text: 'What is it?', difficulty: 1,
    });
    await insertRow(ctx, 'question_bank', {
      id: 'qb-off', concept_id: 'reliability', type: 'fact', question_text: 'Retired', difficulty: 1, is_active: false,
    });
  });
}

function evaluation(overrides: Record<string, unknown> = {}) {
  return {
    resource_id: RESOURCE,
    overall_score: 84.6,
    predicted_score: 70,
    prompt_version: 'v1',
    eval_method: 'text' as const,
    voice_session_id: null,
    trigger_type: 'evaluation' as const,
    questions: [
      {
        concept_id: 'reliability',
        type: 'explanation' as const,
        question: 'Explain reliability',
        response: { user_answer: 'Tolerates faults', is_correct: true, score: 90, feedback: 'Good' },
      },
      {
        concept_id: 'scalability',
        type: 'scenario' as const,
        question: 'Scale this',
        response: { user_answer: 'Shard', is_correct: false, score: 40, feedback: 'Thin' },
      },
    ],
    mastery: [{ concept_id: 'reliability', from: '0' as const, to: '1' as const, score: 90 }],
    touch: ['scalability'],
    ...overrides,
  };
}

async function setup() {
  const h = await harness();
  await seedContent(h.t);
  return h;
}

describe('evaluations.save', () => {
  it('stores the evaluation and everything that follows from it', async () => {
    const { t, owner } = await setup();
    const saved = await owner.mutation(api.evaluations.save, evaluation());
    expect(saved.applied).toEqual(['reliability']);
    expect(saved.xp?.xpAwarded).toBe(25);

    const stored = await t.run(async (ctx) => ({
      evaluation: await ctx.db.query('evaluations').withIndex('by_id_key', (q) => q.eq('id', saved.evaluation_id)).unique(),
      questions: await ctx.db.query('evaluation_questions').collect(),
      responses: await ctx.db.query('evaluation_responses').collect(),
      progress: await ctx.db.query('concept_progress').collect(),
      history: await ctx.db.query('mastery_history').collect(),
      schedule: await ctx.db.query('review_schedule').collect(),
      xp: await ctx.db.query('xp_events').collect(),
      log: await ctx.db.query('consumption_log').collect(),
      profile: await ctx.db.query('user_profiles').withIndex('by_id_key', (q) => q.eq('id', OWNER.id)).unique(),
    }));

    expect(stored.evaluation).toMatchObject({
      user_id: OWNER.id, status: 'completed', overall_score: 85, predicted_score: 70, eval_method: 'text',
    });
    expect(stored.questions).toHaveLength(2);
    expect(stored.responses).toHaveLength(2);
    const reliability = stored.progress.find((p) => p.concept_id === 'reliability');
    expect(reliability).toMatchObject({ level: '1', level_1_score: 90, user_id: OWNER.id });
    expect(stored.progress.find((p) => p.concept_id === 'scalability')).toMatchObject({ level: '0' });
    expect(stored.history).toHaveLength(1);
    expect(stored.history[0]).toMatchObject({ old_level: '0', new_level: '1', trigger_type: 'evaluation', trigger_id: saved.evaluation_id });
    // Only the active question of the bank goes to review.
    expect(stored.schedule.map((s) => s.question_id)).toEqual(['qb-1']);
    // 25 for the evaluation, 15 for scoring 80 or more.
    expect(stored.xp.map((e) => [e.source, e.xp_amount])).toEqual([
      ['evaluation_complete', 25],
      ['evaluation_high_score', 15],
    ]);
    expect(stored.log[0]).toMatchObject({ event_type: 'evaluated', resource_id: RESOURCE });
    expect(stored.profile?.total_evaluations).toBe(1);
    expect(stored.profile?.total_xp).toBe(40);
  });

  it('skips a change whose starting level is no longer the stored one, or that jumps', async () => {
    const { owner } = await setup();
    await owner.mutation(api.evaluations.save, evaluation());
    // reliability is at 1 now: a second 0 → 1 does not apply, nor does a 1 → 3 jump.
    const again = await owner.mutation(api.evaluations.save, evaluation({
      questions: [
        ...evaluation().questions,
        {
          concept_id: 'reliability',
          type: 'tradeoff' as const,
          question: 'Trade it off',
          response: { user_answer: 'Cost', is_correct: true, score: 95, feedback: 'Sharp' },
        },
      ],
      mastery: [
        { concept_id: 'reliability', from: '0', to: '1', score: 90 },
        { concept_id: 'reliability', from: '1', to: '3', score: 95 },
      ],
      touch: [],
    }));
    expect(again.applied).toEqual([]);
  });

  it('is all or nothing: a write that fails midway leaves nothing behind', async () => {
    const { t, owner } = await setup();
    // Two progress rows for one concept make the mastery step throw (`unique`),
    // after the evaluation and its questions were already written.
    await t.run(async (ctx) => {
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'reliability' });
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'reliability' });
    });
    expect(await errorCode(owner.mutation(api.evaluations.save, evaluation()))).not.toBe('did not throw');
    const counts = await t.run(async (ctx) => ({
      evaluations: (await ctx.db.query('evaluations').collect()).length,
      questions: (await ctx.db.query('evaluation_questions').collect()).length,
      responses: (await ctx.db.query('evaluation_responses').collect()).length,
      progress: (await ctx.db.query('concept_progress').collect()).length,
      history: (await ctx.db.query('mastery_history').collect()).length,
      xp: (await ctx.db.query('xp_events').collect()).length,
      log: (await ctx.db.query('consumption_log').collect()).length,
    }));
    expect(counts).toEqual({ evaluations: 0, questions: 0, responses: 0, progress: 2, history: 0, xp: 0, log: 0 });
  });

  it('refuses a question type the schema does not know, before writing', async () => {
    const { owner } = await setup();
    const bad = evaluation({ questions: [{ concept_id: 'scalability', type: 'not-a-type', question: 'x' }] });
    expect(await errorCode(owner.mutation(api.evaluations.save, bad as never))).not.toBe('did not throw');
  });

  it('writes only for the caller: user_id comes from the session', async () => {
    const { t, guest } = await setup();
    await guest.mutation(api.evaluations.save, evaluation());
    const owners = await t.run(async (ctx) => [
      ...(await ctx.db.query('evaluations').collect()).map((e) => e.user_id),
      ...(await ctx.db.query('concept_progress').collect()).map((p) => p.user_id),
    ]);
    expect(new Set(owners)).toEqual(new Set([GUEST.id]));
  });

  it('refuses a mastery change no saved answer backs, before writing: a forged score buys no level', async () => {
    const { t, owner } = await setup();
    const forged = [
      // A score no answer has.
      { mastery: [{ concept_id: 'reliability', from: '0' as const, to: '1' as const, score: 100 }] },
      // The answer about scalability scored 40: under LEVEL_1_SCORE.
      { mastery: [{ concept_id: 'scalability', from: '0' as const, to: '1' as const, score: 40 }] },
      // Level 3 needs a tradeoff or error-detection answer; level 4 never comes from an evaluation.
      { mastery: [{ concept_id: 'reliability', from: '2' as const, to: '3' as const, score: 90 }] },
      { mastery: [{ concept_id: 'reliability', from: '3' as const, to: '4' as const, score: 90 }] },
      // A concept no question evaluated.
      { mastery: [], touch: ['someone-elses-concept'] },
    ];
    for (const overrides of forged) {
      expect(await errorCode(owner.mutation(api.evaluations.save, evaluation(overrides)))).toBe('invalid');
    }
    expect(await t.run((ctx) => ctx.db.query('evaluations').collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query('concept_progress').collect())).toHaveLength(0);
    expect((await owner.query(api.account.profile, {})).total_xp).toBe(0);
  });

  it('clamps scores and caps the overall at the best answer: a claimed 1000 is not a high score', async () => {
    const { t, owner } = await setup();
    const saved = await owner.mutation(api.evaluations.save, evaluation({
      overall_score: 1000,
      questions: [{
        concept_id: 'scalability',
        type: 'scenario' as const,
        question: 'Scale this',
        response: { user_answer: 'Shard', is_correct: false, score: 40, feedback: 'Thin' },
      }],
      mastery: [],
      touch: ['scalability'],
    }));
    const stored = await t.run(async (ctx) => ctx.db.query('evaluations').withIndex('by_id_key', (q) => q.eq('id', saved.evaluation_id)).unique());
    expect(stored?.overall_score).toBe(40);
    const events = await t.run((ctx) => ctx.db.query('xp_events').collect());
    expect(events.map((e) => e.source)).toEqual(['evaluation_complete']);
  });

  it('pays the first evaluation of a resource each day only; another user\'s does not count', async () => {
    const { t, owner, guest } = await setup();
    expect((await owner.mutation(api.evaluations.save, evaluation())).xp?.xpAwarded).toBe(25);
    const second = await owner.mutation(api.evaluations.save, evaluation({ mastery: [], touch: [] }));
    expect(second.xp).toBeNull();
    expect((await guest.mutation(api.evaluations.save, evaluation())).xp?.xpAwarded).toBe(25);
    const owners = await t.run((ctx) => ctx.db.query('xp_events').collect());
    expect(owners.filter((e) => e.user_id === OWNER.id).map((e) => e.xp_amount)).toEqual([25, 15]);
    expect((await owner.query(api.account.profile, {})).total_xp).toBe(40);
  });

  it('refuses a voice session of another user, and one that does not exist, writing nothing', async () => {
    const { t, owner, guest } = await setup();
    const { id: guestSession } = await guest.mutation(api.voice.start, {
      session_type: 'evaluation', section_id: null, resource_id: RESOURCE, user_resource_id: null,
    });
    const before = await owner.query(api.account.profile, {});
    expect(await errorCode(owner.mutation(api.evaluations.save, evaluation({ eval_method: 'voice', voice_session_id: guestSession })))).toBe('not_found');
    expect(await errorCode(owner.mutation(api.evaluations.save, evaluation({ eval_method: 'voice', voice_session_id: 'no-such-session' })))).toBe('not_found');
    expect(await t.run((ctx) => ctx.db.query('evaluations').collect())).toHaveLength(0);
    expect((await owner.query(api.account.profile, {})).total_xp).toBe(before.total_xp);

    const { id: ownSession } = await owner.mutation(api.voice.start, {
      session_type: 'evaluation', section_id: null, resource_id: RESOURCE, user_resource_id: null,
    });
    const saved = await owner.mutation(api.evaluations.save, evaluation({ eval_method: 'voice', voice_session_id: ownSession }));
    expect(saved.evaluation_id).toBeTruthy();
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await setup();
    expect(await errorCode(anonymous.mutation(api.evaluations.save, evaluation()))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.evaluations.save, evaluation()))).toBe('forbidden');
  });
});

describe('evaluations.record (retry-save)', () => {
  it('stores the evaluation, questions and responses, and nothing more', async () => {
    const { t, owner } = await setup();
    const { evaluation_id } = await owner.mutation(api.evaluations.record, {
      resource_id: RESOURCE, overall_score: 70, predicted_score: null, prompt_version: 'unknown',
      questions: evaluation().questions,
    });
    const stored = await t.run(async (ctx) => ({
      evaluation: await ctx.db.query('evaluations').withIndex('by_id_key', (q) => q.eq('id', evaluation_id)).unique(),
      responses: (await ctx.db.query('evaluation_responses').collect()).length,
      progress: (await ctx.db.query('concept_progress').collect()).length,
      xp: (await ctx.db.query('xp_events').collect()).length,
    }));
    expect(stored.evaluation).toMatchObject({ user_id: OWNER.id, eval_method: 'text', status: 'completed' });
    expect(stored).toMatchObject({ responses: 2, progress: 0, xp: 0 });
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await setup();
    const args = { resource_id: RESOURCE, overall_score: 1, predicted_score: null, prompt_version: 'x', questions: [] };
    expect(await errorCode(anonymous.mutation(api.evaluations.record, args))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.evaluations.record, args))).toBe('forbidden');
  });
});

describe('evaluations.get', () => {
  it('returns the evaluation with its resource, concept names resolved and responses', async () => {
    const { owner } = await setup();
    const { evaluation_id } = await owner.mutation(api.evaluations.save, evaluation());
    const detail = await owner.query(api.evaluations.get, { evaluation_id });
    expect(detail?.evaluation.id).toBe(evaluation_id);
    expect(detail?.evaluation).not.toHaveProperty('_id');
    expect(detail?.resource).toEqual({ id: RESOURCE, title: 'DDIA 1', type: 'book', author: 'Kleppmann' });
    const byConcept = Object.fromEntries((detail?.questions ?? []).map((q) => [q.concept_id, q]));
    expect(byConcept.reliability.concept_name).toBe('Reliability');
    expect(byConcept.scalability.concept_name).toBe('Scalability');
    expect(byConcept.reliability.response).toMatchObject({ user_answer: 'Tolerates faults', score: 90, is_correct: true });
  });

  it('does not show someone else\'s evaluation, nor its questions and responses (family B)', async () => {
    const { owner, guest } = await setup();
    const { evaluation_id } = await owner.mutation(api.evaluations.save, evaluation());
    expect(await guest.query(api.evaluations.get, { evaluation_id })).toBeNull();
    expect(await owner.query(api.evaluations.get, { evaluation_id: 'nope' })).toBeNull();
  });

  it('embeds no resource the user may not read (family D)', async () => {
    const { t, owner } = await setup();
    // Saving one is refused now; a row that predates the rule (migrated) still embeds nothing.
    expect(await errorCode(owner.mutation(api.evaluations.record, {
      resource_id: 'guest-own', overall_score: 50, predicted_score: null, prompt_version: 'x', questions: [],
    }))).toBe('not_found');
    const { id: evaluation_id } = await t.run((ctx) =>
      insertRow(ctx, 'evaluations', { user_id: OWNER.id, resource_id: 'guest-own', prompt_version: 'x', status: 'completed' }),
    );
    expect((await owner.query(api.evaluations.get, { evaluation_id }))?.resource).toBeNull();
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await setup();
    expect(await errorCode(anonymous.query(api.evaluations.get, { evaluation_id: 'x' }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.evaluations.get, { evaluation_id: 'x' }))).toBe('forbidden');
  });
});

describe('evaluations.history', () => {
  it('lists only the caller\'s completed evaluations, newest first, with counts', async () => {
    const { t, owner, guest } = await setup();
    const first = await owner.mutation(api.evaluations.save, evaluation());
    const second = await owner.mutation(api.evaluations.record, {
      resource_id: RESOURCE, overall_score: 60, predicted_score: null, prompt_version: 'x', questions: [],
    });
    await guest.mutation(api.evaluations.save, evaluation());
    // Two saves can land in the same millisecond: make the order explicit.
    await t.run(async (ctx) => {
      const doc = await ctx.db.query('evaluations').withIndex('by_id_key', (q) => q.eq('id', second.evaluation_id)).unique();
      await ctx.db.patch(doc!._id, { completed_at: '2999-01-01T00:00:00.000Z' });
    });

    const page = await owner.query(api.evaluations.history, { limit: 10, offset: 0 });
    expect(page.total).toBe(2);
    expect(page.evaluations.map((e) => e.evaluation.id)).toEqual([second.evaluation_id, first.evaluation_id]);
    expect(page.evaluations.map((e) => e.question_count)).toEqual([0, 2]);
    expect(page.evaluations[0].resource).toEqual({ id: RESOURCE, title: 'DDIA 1', type: 'book' });

    const one = await owner.query(api.evaluations.history, { limit: 1, offset: 1 });
    expect(one.evaluations.map((e) => e.evaluation.id)).toEqual([first.evaluation_id]);
    expect(one.total).toBe(2);

    const other = await owner.query(api.evaluations.history, { resource_id: 'other', limit: 10, offset: 0 });
    expect(other).toEqual({ evaluations: [], total: 0 });
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await setup();
    expect(await errorCode(anonymous.query(api.evaluations.history, { limit: 1, offset: 0 }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.evaluations.history, { limit: 1, offset: 0 }))).toBe('forbidden');
  });
});

describe('evaluations.saveContext', () => {
  it('returns the resource\'s concepts and only the caller\'s levels', async () => {
    const { owner, guest } = await setup();
    await guest.mutation(api.evaluations.save, evaluation());
    const context = await owner.query(api.evaluations.saveContext, { resource_id: RESOURCE, concept_ids: ['extra'] });
    expect(context.concepts.map((c) => c.name).sort()).toEqual(['Reliability', 'Scalability']);
    expect(context.levels).toEqual({ reliability: '0', scalability: '0', extra: '0' });
    const guests = await guest.query(api.evaluations.saveContext, { resource_id: RESOURCE, concept_ids: [] });
    expect(guests.levels.reliability).toBe('1');
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await setup();
    const args = { resource_id: RESOURCE, concept_ids: [] };
    expect(await errorCode(anonymous.query(api.evaluations.saveContext, args))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.evaluations.saveContext, args))).toBe('forbidden');
  });
});

describe('data.evaluations on Convex (port, adapter and functions together)', () => {
  async function asData() {
    const h = await setup();
    process.env.JARRE_SERVICE_KEY = SERVICE_KEY;
    const transport: Transport = {
      query: (ref, args, token) => (token === 'owner' ? h.owner : h.guest).query(ref, args as never),
      mutation: (ref, args, token) => (token === 'owner' ? h.owner : h.guest).mutation(ref, args as never),
      action: (ref, args, token) => (token === 'owner' ? h.owner : h.guest).action(ref, args as never),
    };
    return { ...h, owner: dataForUser('owner', transport), guest: dataForUser('guest', transport) };
  }

  it('saveEvaluationResults resolves a named concept, decides the levels and saves in one call', async () => {
    const { owner, guest } = await asData();
    const result = await saveEvaluationResults({
      data: owner,
      resourceId: RESOURCE,
      parsed: {
        overallScore: 72,
        summary: 'ok',
        responses: [
          { questionIndex: 0, isCorrect: true, score: 75, feedback: 'Good' },
          { questionIndex: 1, isCorrect: false, score: 30, feedback: 'Weak' },
        ],
      },
      questions: [
        { conceptName: '  reliability ', type: 'explanation', question: 'Explain', userAnswer: 'a' },
        { conceptName: 'Scalab', type: 'scenario', question: 'Scale', userAnswer: 'b' },
      ],
      promptVersion: 'v1',
      evalMethod: 'text',
    });
    expect(result.saved).toBe(true);
    expect(result.xp?.xpAwarded).toBe(25);

    const detail = await owner.evaluations.get(result.evaluationId!);
    expect(detail?.questions.map((q) => [q.concept_id, q.concept_name])).toEqual(
      expect.arrayContaining([['reliability', 'Reliability'], ['scalability', 'Scalability']]),
    );
    const context = await owner.evaluations.saveContext(RESOURCE, []);
    expect(context.levels).toEqual({ reliability: '1', scalability: '0' });
    // Someone else's evaluation does not exist for the guest.
    expect(await guest.evaluations.get(result.evaluationId!)).toBeNull();
  });
});

/**
 * convex/progress.ts on convex-test (plan 6.1): the happy path, no session, an
 * account off the list, and someone else's rows, for every function.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { insertRow } from '../../convex/lib/rows';
import { dataForUser } from '../../src/data';
import type { Transport } from '../../src/data/convex/client';
import { errorCode, GUEST, harness, OWNER, SERVICE_KEY, type TestConvex } from './harness';

async function seedProjects(t: TestConvex) {
  await t.run(async (ctx) => {
    for (const [id, name] of [['replication', 'Replication'], ['partitioning', 'Partitioning']] as const) {
      await insertRow(ctx, 'concepts', { id, name, slug: id, canonical_definition: `${name}.`, phase: '2' });
    }
    // Inserted out of phase order: the list orders by the enum ('1' < '1.5' < '2' < ... < '11' < '0').
    await insertRow(ctx, 'projects', { id: 'p-11', title: 'Late', phase: '11', description: 'd' });
    await insertRow(ctx, 'projects', { id: 'p-2', title: 'Build a KV store', phase: '2', description: 'd', deliverables: ['repo'] });
    await insertRow(ctx, 'projects', { id: 'p-1-5', title: 'Mid', phase: '1.5', description: 'd' });
    await insertRow(ctx, 'project_concepts', { project_id: 'p-2', concept_id: 'replication' });
    await insertRow(ctx, 'project_concepts', { project_id: 'p-2', concept_id: 'partitioning' });
  });
}

/** The lesson LEARN saves to: a base resource with three sections, and a private one of the guest. */
async function seedLessons(t: TestConvex) {
  await t.run(async (ctx) => {
    await insertRow(ctx, 'resources', { id: 'ddia-ch1', title: 'DDIA 1', type: 'book', phase: '1', section_count: 3 });
    await insertRow(ctx, 'resources', {
      id: 'guest-own', title: 'Guest private', type: 'book', phase: '1', section_count: 3, created_by: GUEST.id,
    });
  });
}

const LEARN = {
  resource_id: 'ddia-ch1',
  current_step: 'learn',
  active_section: 1,
  completed_sections: [0],
  section_state: { 's-0': { phase: 'completed', preAttempted: true } },
  review_state: null,
};

describe('progress.learn and saveLearn', () => {
  it('saves, reads back, updates in place, and pays XP once per newly completed section', async () => {
    const { t, owner } = await harness();
    await seedLessons(t);
    expect(await owner.query(api.progress.learn, { resource_id: 'ddia-ch1' })).toBeNull();

    await owner.mutation(api.progress.saveLearn, LEARN);
    await owner.mutation(api.progress.saveLearn, { ...LEARN, active_section: 2, completed_sections: [0, 1, 1] });

    const row = await owner.query(api.progress.learn, { resource_id: 'ddia-ch1' });
    expect(row).toMatchObject({ user_id: OWNER.id, active_section: 2, completed_sections: [0, 1, 1], review_state: null });
    expect(row).not.toHaveProperty('_id');

    const stored = await t.run(async (ctx) => ({
      rows: (await ctx.db.query('learn_progress').collect()).length,
      xp: (await ctx.db.query('xp_events').collect()).map((e) => [e.source_id, e.xp_amount]),
    }));
    expect(stored.rows).toBe(1);
    expect(stored.xp).toEqual([
      ['ddia-ch1:0', 10],
      ['ddia-ch1:1', 10],
    ]);
  });

  it('a section pays once ever: clearing and re-sending the list, or an index outside the lesson, pays nothing', async () => {
    const { t, owner, guest } = await harness();
    await seedLessons(t);
    await owner.mutation(api.progress.saveLearn, { ...LEARN, completed_sections: [0, 1, 2] });
    for (let i = 0; i < 3; i++) {
      await owner.mutation(api.progress.saveLearn, { ...LEARN, completed_sections: [] });
      await owner.mutation(api.progress.saveLearn, { ...LEARN, completed_sections: [0, 1, 2] });
    }
    await owner.mutation(api.progress.saveLearn, { ...LEARN, completed_sections: [3, 99, -1, 1.5] });
    expect((await owner.query(api.account.profile, {})).total_xp).toBe(30);
    // The guest's sections are the guest's: the owner's awards do not block them.
    await guest.mutation(api.progress.saveLearn, { ...LEARN, completed_sections: [0] });
    expect((await guest.query(api.account.profile, {})).total_xp).toBe(10);
    const events = await t.run((ctx) => ctx.db.query('xp_events').collect());
    expect(events.filter((e) => e.user_id === OWNER.id).map((e) => e.source_id)).toEqual(['ddia-ch1:0', 'ddia-ch1:1', 'ddia-ch1:2']);
  });

  it('refuses a lesson the user may not read, and one that does not exist', async () => {
    const { t, owner } = await harness();
    await seedLessons(t);
    expect(await errorCode(owner.mutation(api.progress.saveLearn, { ...LEARN, resource_id: 'guest-own' }))).toBe('not_found');
    expect(await errorCode(owner.mutation(api.progress.saveLearn, { ...LEARN, resource_id: 'nope' }))).toBe('not_found');
    expect(await t.run((ctx) => ctx.db.query('xp_events').collect())).toEqual([]);
  });

  it('keeps each user\'s progress apart', async () => {
    const { t, owner, guest } = await harness();
    await seedLessons(t);
    await owner.mutation(api.progress.saveLearn, LEARN);
    expect(await guest.query(api.progress.learn, { resource_id: 'ddia-ch1' })).toBeNull();
    await guest.mutation(api.progress.saveLearn, { ...LEARN, active_section: 5 });
    expect((await owner.query(api.progress.learn, { resource_id: 'ddia-ch1' }))?.active_section).toBe(1);
    expect((await guest.query(api.progress.learn, { resource_id: 'ddia-ch1' }))?.user_id).toBe(GUEST.id);
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await harness();
    expect(await errorCode(anonymous.query(api.progress.learn, { resource_id: 'x' }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.progress.learn, { resource_id: 'x' }))).toBe('forbidden');
    expect(await errorCode(anonymous.mutation(api.progress.saveLearn, LEARN))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.progress.saveLearn, LEARN))).toBe('forbidden');
  });
});

const EXERCISE = {
  exercise_id: 'ex-1',
  exercise_type: 'sequence',
  section_id: null,
  concept_id: 'replication',
  score: 80,
  is_correct: true,
  details: { order: [1, 2] },
  time_spent_seconds: 30,
};

describe('progress.submitExercise', () => {
  it('numbers the attempts per user and exercise', async () => {
    const { t, owner, guest } = await harness();
    expect(await owner.mutation(api.progress.submitExercise, EXERCISE)).toEqual({ attempt_number: 1 });
    expect(await owner.mutation(api.progress.submitExercise, EXERCISE)).toEqual({ attempt_number: 2 });
    expect(await guest.mutation(api.progress.submitExercise, EXERCISE)).toEqual({ attempt_number: 1 });
    expect(await owner.mutation(api.progress.submitExercise, { ...EXERCISE, exercise_id: 'ex-2' })).toEqual({ attempt_number: 1 });
    const users = await t.run(async (ctx) => (await ctx.db.query('exercise_results').collect()).map((r) => r.user_id));
    expect(users.filter((u) => u === OWNER.id)).toHaveLength(3);
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await harness();
    expect(await errorCode(anonymous.mutation(api.progress.submitExercise, EXERCISE))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.progress.submitExercise, EXERCISE))).toBe('forbidden');
  });
});

describe('progress.projects', () => {
  it('lists every project by phase with names resolved and only the caller\'s progress', async () => {
    const { t, owner, guest } = await harness();
    await seedProjects(t);
    await guest.mutation(api.progress.setProjectStatus, { project_id: 'p-2', status: 'in_progress', advance: [] });

    const list = await owner.query(api.progress.projects, {});
    expect(list.map((p) => p.project.id)).toEqual(['p-1-5', 'p-2', 'p-11']);
    const kv = list[1];
    expect(kv.concepts).toEqual([
      { id: 'partitioning', name: 'Partitioning' },
      { id: 'replication', name: 'Replication' },
    ]);
    expect(kv.progress).toBeNull();
    expect((await guest.query(api.progress.projects, {}))[1].progress?.status).toBe('in_progress');
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await harness();
    expect(await errorCode(anonymous.query(api.progress.projects, {}))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.progress.projects, {}))).toBe('forbidden');
  });
});

describe('progress.projectLevels and setProjectStatus', () => {
  it('starts, completes, keeps the start date, and advances concepts at level 1 to 2', async () => {
    const { t, owner } = await harness();
    await seedProjects(t);
    await t.run(async (ctx) => {
      await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'replication', level: '1' });
    });

    expect(await owner.query(api.progress.projectLevels, { project_id: 'p-2' })).toEqual({
      project: { id: 'p-2', title: 'Build a KV store' },
      concepts: [
        { concept_id: 'partitioning', level: '0' },
        { concept_id: 'replication', level: '1' },
      ],
    });

    await owner.mutation(api.progress.setProjectStatus, { project_id: 'p-2', status: 'in_progress', advance: [] });
    const done = await owner.mutation(api.progress.setProjectStatus, {
      project_id: 'p-2',
      status: 'completed',
      advance: [{ concept_id: 'replication', from: '1', to: '2' }],
    });
    expect(done).toEqual({ advanced: ['replication'] });

    const stored = await t.run(async (ctx) => ({
      progress: await ctx.db.query('project_progress').collect(),
      concept: await ctx.db.query('concept_progress').collect(),
      history: await ctx.db.query('mastery_history').collect(),
    }));
    expect(stored.progress).toHaveLength(1);
    expect(stored.progress[0]).toMatchObject({ user_id: OWNER.id, status: 'completed' });
    expect(stored.progress[0].started_at).not.toBeNull();
    expect(stored.progress[0].completed_at).not.toBeNull();
    expect(stored.concept[0]).toMatchObject({ level: '2', level_2_project_id: 'p-2' });
    expect(stored.history[0]).toMatchObject({ old_level: '1', new_level: '2', trigger_type: 'project', trigger_id: 'p-2' });
  });

  it('does not apply a change whose starting level moved, and answers null for no project', async () => {
    const { t, owner } = await harness();
    await seedProjects(t);
    const stale = await owner.mutation(api.progress.setProjectStatus, {
      project_id: 'p-2',
      status: 'completed',
      advance: [{ concept_id: 'replication', from: '1', to: '2' }],
    });
    expect(stale).toEqual({ advanced: [] });
    const history = await t.run(async (ctx) => (await ctx.db.query('mastery_history').collect()).length);
    expect(history).toBe(0);
    expect(await owner.query(api.progress.projectLevels, { project_id: 'nope' })).toBeNull();
    expect(await owner.mutation(api.progress.setProjectStatus, { project_id: 'nope', status: 'completed', advance: [] })).toBeNull();
  });

  it('applies only the project rule: completed, a concept of the project, 1 to 2; a forged change moves nothing', async () => {
    const { t, owner } = await harness();
    await seedProjects(t);
    await t.run(async (ctx) => {
      await insertRow(ctx, 'concepts', { id: 'unrelated', name: 'Unrelated', slug: 'unrelated', canonical_definition: 'U.', phase: '2' });
      for (const [concept_id, level] of [['replication', '1'], ['partitioning', '2'], ['unrelated', '1']] as const) {
        await insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id, level });
      }
    });
    const forged = await owner.mutation(api.progress.setProjectStatus, {
      project_id: 'p-2',
      status: 'in_progress',
      advance: [{ concept_id: 'replication', from: '1', to: '2' }],
    });
    expect(forged).toEqual({ advanced: [] });
    const done = await owner.mutation(api.progress.setProjectStatus, {
      project_id: 'p-2',
      status: 'completed',
      advance: [
        { concept_id: 'unrelated', from: '1', to: '2' },
        { concept_id: 'partitioning', from: '2', to: '3' },
        { concept_id: 'replication', from: '1', to: '2' },
      ],
    });
    expect(done).toEqual({ advanced: ['replication'] });
    const levels = await t.run(async (ctx) => (await ctx.db.query('concept_progress').collect()).map((p) => [p.concept_id, p.level]).sort());
    expect(levels).toEqual([['partitioning', '2'], ['replication', '2'], ['unrelated', '1']]);
  });

  it('reads and advances only the caller\'s levels', async () => {
    const { t, owner } = await harness();
    await seedProjects(t);
    await t.run(async (ctx) => {
      await insertRow(ctx, 'concept_progress', { user_id: GUEST.id, concept_id: 'replication', level: '1' });
    });
    const mine = await owner.query(api.progress.projectLevels, { project_id: 'p-2' });
    expect(mine?.concepts.find((c) => c.concept_id === 'replication')?.level).toBe('0');
    // The guest's level 1 cannot be advanced from the owner's session.
    const owners = await owner.mutation(api.progress.setProjectStatus, {
      project_id: 'p-2', status: 'completed', advance: [{ concept_id: 'replication', from: '1', to: '2' }],
    });
    expect(owners).toEqual({ advanced: [] });
    const guests = await t.run(async (ctx) => (await ctx.db.query('concept_progress').collect()).map((p) => [p.user_id, p.level]));
    expect(guests).toEqual([[GUEST.id, '1']]);
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await harness();
    const args = { project_id: 'p-2', status: 'completed' as const, advance: [] };
    expect(await errorCode(anonymous.query(api.progress.projectLevels, { project_id: 'p-2' }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.progress.projectLevels, { project_id: 'p-2' }))).toBe('forbidden');
    expect(await errorCode(anonymous.mutation(api.progress.setProjectStatus, args))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.progress.setProjectStatus, args))).toBe('forbidden');
  });
});

describe('data.progress on Convex (port, adapter and functions together)', () => {
  it('every method reaches its function', async () => {
    const h = await harness();
    await seedProjects(h.t);
    await seedLessons(h.t);
    process.env.JARRE_SERVICE_KEY = SERVICE_KEY;
    const transport: Transport = {
      query: (ref, args) => h.owner.query(ref, args as never),
      mutation: (ref, args) => h.owner.mutation(ref, args as never),
      action: (ref, args) => h.owner.action(ref, args as never),
    };
    const data = dataForUser('owner', transport);

    await data.progress.saveLearn(LEARN);
    expect((await data.progress.learn('ddia-ch1'))?.completed_sections).toEqual([0]);
    expect(await data.progress.submitExercise(EXERCISE)).toEqual({ attempt_number: 1 });
    expect((await data.progress.projects()).map((p) => p.project.id)).toEqual(['p-1-5', 'p-2', 'p-11']);
    expect((await data.progress.projectLevels('p-2'))?.project.title).toBe('Build a KV store');
    expect(await data.progress.setProjectStatus({ project_id: 'p-2', status: 'in_progress', advance: [] })).toEqual({
      advanced: [],
    });
  });
});

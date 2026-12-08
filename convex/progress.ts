/**
 * The "progress" domain (plan 5.3, front D): where the user is in a lesson
 * (`learn_progress`), the exercises they answered (`exercise_results`) and
 * their projects (`project_progress`, with the mastery a finished project
 * gives).
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md): every table here is family A.
 * Reads go by an index that starts with `user_id` = ctx.user.id; inserts take
 * `user_id` from the session (`ownInsert`); updates touch only the row that
 * index found for ctx.user. There is no delete: no policy allowed one.
 * `projects` and `project_concepts` are family C: read by any user, written by
 * no function here.
 *
 * Mastery: the rule that decides a level (src/lib/mastery.ts) stays in src/lib;
 * see convex/evaluations.ts for why and for how a change is applied.
 */

import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { assertCanReadResource, ownInsert } from './lib/access';
import { userMutation, userQuery } from './lib/functions';
import { storedLevel } from './evaluations';
import { getRow, nowIso, patchRow, toRow } from './lib/rows';
import { conceptProgressOf, setConceptLevel, type MasteryLevel } from './model/mastery';
import { awardedSince, awardXp } from './model/xp';
import { masteryLevel, projectStatus, studyPhaseValues } from './tables/validators';
import { XP_REWARDS } from '../src/lib/constants';
import { assertFew, assertSmallState, MAX_IDS } from './lib/limits';

/** The projects one read lists: 11 in production on 2026-12-07. */
const MAX_PROJECTS = 500;

type ReadCtx = Pick<QueryCtx, 'db'>;

// ============================================================================
// Lessons
// ============================================================================

async function learnRow(ctx: ReadCtx, user_id: string, resource_id: string): Promise<Doc<'learn_progress'> | null> {
  return await ctx.db
    .query('learn_progress')
    .withIndex('by_user_resource', (q) => q.eq('user_id', user_id).eq('resource_id', resource_id))
    .unique();
}

/** The user's saved place in a lesson, or null if they never saved one. */
export const learn = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const row = await learnRow(ctx, ctx.user.id, resource_id);
    return row ? toRow(row) : null;
  },
});

/**
 * Save the user's place in a lesson (the upsert on user and resource), and
 * award the section XP for every section this save completes, in the same
 * transaction.
 *
 * The section XP is the server's: XP_REWARDS.SECTION_COMPLETE, paid once per
 * section ever (an `xp_events` row with the section as source, whatever the
 * stored list says later), and only for an index that is a section of the
 * lesson (0 to `section_count` - 1). Clearing the list and sending it again
 * pays nothing. The lesson must be one the user may read.
 */
export const saveLearn = userMutation({
  args: {
    resource_id: v.string(),
    current_step: v.string(),
    active_section: v.number(),
    completed_sections: v.array(v.number()),
    section_state: v.any(),
    review_state: v.any(),
  },
  handler: async (ctx, args) => {
    assertFew(args.completed_sections, 'completed sections');
    assertSmallState(args.section_state, 'section_state');
    assertSmallState(args.review_state, 'review_state');
    const resource = assertCanReadResource(await getRow(ctx, 'resources', args.resource_id), ctx.user);
    const values = {
      current_step: args.current_step,
      active_section: args.active_section,
      completed_sections: args.completed_sections,
      section_state: args.section_state,
      review_state: args.review_state,
    };
    const existing = await learnRow(ctx, ctx.user.id, args.resource_id);
    if (existing) {
      await patchRow(ctx, 'learn_progress', existing, { ...values, updated_at: nowIso() });
    } else {
      await ownInsert(ctx, 'learn_progress', ctx.user, { resource_id: args.resource_id, ...values });
    }

    for (const index of new Set(args.completed_sections)) {
      if (!Number.isInteger(index) || index < 0 || index >= resource.section_count) continue;
      const source_id = `${args.resource_id}:${index}`;
      if (await awardedSince(ctx, ctx.user.id, 'section_complete', source_id)) continue;
      await awardXp(ctx, ctx.user.id, XP_REWARDS.SECTION_COMPLETE, 'section_complete', source_id);
    }
    return null;
  },
});

// ============================================================================
// Exercises
// ============================================================================

/** Record one answer to an exercise. Its attempt number is one more than the user's earlier answers to it. */
export const submitExercise = userMutation({
  args: {
    exercise_id: v.string(),
    exercise_type: v.string(),
    section_id: v.union(v.string(), v.null()),
    concept_id: v.union(v.string(), v.null()),
    score: v.number(),
    is_correct: v.boolean(),
    details: v.any(),
    time_spent_seconds: v.union(v.number(), v.null()),
  },
  handler: async (ctx, args) => {
    const earlier = await ctx.db
      .query('exercise_results')
      .withIndex('by_user_exercise', (q) => q.eq('user_id', ctx.user.id).eq('exercise_id', args.exercise_id))
      .collect();
    const attempt_number = earlier.length + 1;
    await ownInsert(ctx, 'exercise_results', ctx.user, { ...args, attempt_number });
    return { attempt_number };
  },
});

// ============================================================================
// Projects
// ============================================================================

/** Postgres ordered `study_phase` by the enum's declaration, which studyPhaseValues keeps. */
function phaseRank(phase: Doc<'projects'>['phase']): number {
  return studyPhaseValues.indexOf(phase);
}

/**
 * Every project, by phase, with its concepts (name resolved) and the user's
 * progress on it.
 */
export const projects = userQuery({
  args: {},
  handler: async (ctx) => {
    // 11 projects and 40 links in production on 2026-12-07: content, read up to a bound.
    const all = await ctx.db.query('projects').take(MAX_PROJECTS);
    all.sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase));

    const names = new Map<string, string>();
    const result = [];
    for (const project of all) {
      const links = await ctx.db
        .query('project_concepts')
        .withIndex('by_project', (q) => q.eq('project_id', project.id))
        .collect();
      const concepts = [];
      for (const { concept_id } of links) {
        if (!names.has(concept_id)) {
          names.set(concept_id, (await getRow(ctx, 'concepts', concept_id))?.name ?? concept_id);
        }
        concepts.push({ id: concept_id, name: names.get(concept_id) ?? concept_id });
      }
      const progress = await ctx.db
        .query('project_progress')
        .withIndex('by_user_project', (q) => q.eq('user_id', ctx.user.id).eq('project_id', project.id))
        .unique();
      result.push({
        project: toRow(project),
        progress: progress
          ? { status: progress.status, started_at: progress.started_at, completed_at: progress.completed_at }
          : null,
        concepts,
      });
    }
    return result;
  },
});

/**
 * A project and the user's current level of each concept it maps to: what the
 * server needs to decide which concepts a finished project advances. Null if
 * the project does not exist.
 */
export const projectLevels = userQuery({
  args: { project_id: v.string() },
  handler: async (ctx, { project_id }) => {
    const project = await getRow(ctx, 'projects', project_id);
    if (!project) return null;
    const links = await ctx.db
      .query('project_concepts')
      .withIndex('by_project', (q) => q.eq('project_id', project_id))
      .collect();
    const concepts: { concept_id: string; level: MasteryLevel }[] = [];
    for (const { concept_id } of links) {
      concepts.push({ concept_id, level: await storedLevel(ctx, ctx.user.id, concept_id) });
    }
    return { project: { id: project.id, title: project.title }, concepts };
  },
});

/**
 * Set the user's status on a project (the upsert on user and project:
 * starting sets `started_at`, finishing sets `completed_at`, the other dates
 * are kept), and apply the mastery changes the route computed. A change is
 * applied only by the rule of src/lib/mastery.ts `computeNewLevelFromProject`,
 * checked here and not taken from the caller: the project is being completed,
 * the concept is one the project teaches (`project_concepts`), and it moves
 * from a stored level 1 to 2. Any other change is skipped; `advanced` lists
 * the concepts that moved. What it cannot check is that the project was
 * actually done: completing it is the learner's own word, as it was before.
 */
export const setProjectStatus = userMutation({
  args: {
    project_id: v.string(),
    status: projectStatus,
    advance: v.array(v.object({ concept_id: v.string(), from: masteryLevel, to: masteryLevel })),
  },
  handler: async (ctx, { project_id, status, advance }) => {
    assertFew(advance, 'mastery changes');
    const project = await getRow(ctx, 'projects', project_id);
    if (!project) return null;

    const now = nowIso();
    const dates = {
      ...(status === 'in_progress' ? { started_at: now } : {}),
      ...(status === 'completed' ? { completed_at: now } : {}),
    };
    const existing = await ctx.db
      .query('project_progress')
      .withIndex('by_user_project', (q) => q.eq('user_id', ctx.user.id).eq('project_id', project_id))
      .unique();
    if (existing) {
      await patchRow(ctx, 'project_progress', existing, { status, ...dates });
    } else {
      await ownInsert(ctx, 'project_progress', ctx.user, { project_id, status, ...dates });
    }

    const advanced: string[] = [];
    if (status !== 'completed') return { advanced };
    const taught = new Set(
      (
        await ctx.db
          .query('project_concepts')
          .withIndex('by_project', (q) => q.eq('project_id', project_id))
          .take(MAX_IDS)
      ).map((link) => link.concept_id),
    );
    for (const change of advance.slice(0, MAX_IDS)) {
      if (!taught.has(change.concept_id) || change.from !== '1' || change.to !== '2') continue;
      const stored = (await conceptProgressOf(ctx, ctx.user.id, change.concept_id))?.level ?? '0';
      if (stored !== change.from) continue;
      await setConceptLevel(ctx, ctx.user.id, change.concept_id, change.to, { type: 'project', id: project_id }, {
        level_2_project_id: project_id,
      });
      advanced.push(change.concept_id);
    }
    return { advanced };
  },
});

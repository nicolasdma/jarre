/**
 * The "screens" domain: one function per composite screen (plan 3.1.4, one
 * read per screen), each replacing the parallel queries the page ran on
 * Supabase. They read only: what the page does with the data (unlock rules,
 * phases of a user resource, stats) stays in the page.
 *
 *   library    src/app/library/page.tsx     (was 10 queries)
 *   miSistema  src/app/mi-sistema/page.tsx  (was 6 queries; the language comes
 *                                            from the profile the header reads)
 *
 * Access, table by table (docs/plan/2026-12-07-mapa-rls.md): content tables
 * (concepts, concept_prerequisites, resource_concepts, resource_sections,
 * lesson_drills, projects, project_concepts) are family C, read by any
 * userQuery; `resources` is family D and only base resources (created_by
 * null) are listed; the progress tables, evaluations, user_resources and the
 * usage totals are read by an index that starts with `user_id` = ctx.user.id;
 * user_resource_concepts (family B) only for user resources read that way.
 *
 * Neither function reads `resource_bodies`: the cards never show a lesson's
 * interview or activate data (plan 3.6.1).
 */

import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { userQuery } from './lib/functions';
import { getRow } from './lib/rows';
import { studyPhaseValues } from './tables/validators';
import { monthTotals } from './usage';
import { visibleConcepts } from './model/concepts';

/** The prerequisite edges one read takes: the curriculum has about 360. */
const MAX_PREREQUISITES = 8000;

type Ctx = Pick<QueryCtx, 'db'>;

/** Postgres sorted `study_phase` by the enum's order ('1', '1.5', '2', …, '11', '0'); as text '10' < '2'. */
const PHASE_RANK = new Map<string, number>(studyPhaseValues.map((phase, rank) => [phase, rank]));
const phaseRank = (phase: string) => PHASE_RANK.get(phase) ?? Number.MAX_SAFE_INTEGER;

/** Concept documents by id, each read once per call. */
function conceptReader(ctx: Ctx) {
  const seen = new Map<string, Promise<Doc<'concepts'> | null>>();
  return (id: string) => {
    let doc = seen.get(id);
    if (!doc) {
      doc = getRow(ctx, 'concepts', id);
      seen.set(id, doc);
    }
    return doc;
  };
}

const LISTED_USER_RESOURCE_STATUSES = new Set(['completed', 'processing']);

/**
 * Everything the library shows for one track, for the signed-in user:
 *
 * - `resources`: the base, unarchived core resources of the track that teach
 *   or require at least one concept (the `!inner` join), in phase order and
 *   then `sort_order`, each with its concept links, whether it has sections
 *   and drills, and where the user left it;
 * - `conceptLevels`: the user's level on each prerequisite of those resources
 *   whose concept belongs to the track (the only levels the unlock rule reads);
 * - `evaluations`: the user's completed evaluations, newest first;
 * - `projects`: the track's projects with their concepts and the user's status;
 * - `userResources` (completed or processing, newest first) and their concept links;
 * - `usage`: the tokens and voice seconds of `month`, when asked (managed mode).
 */
export const library = userQuery({
  args: { track: v.string(), month: v.union(v.string(), v.null()) },
  handler: async (ctx, { track, month }) => readLibrary(ctx, ctx.user.id, track, month),
});

/** The read behind `library`, for the user the session names (exported for the tests that watch what it reads). */
export async function readLibrary(ctx: Ctx, userId: string, track: string, month: string | null) {
  const concept = conceptReader(ctx);

  const base = (
    await ctx.db
      .query('resources')
      .withIndex('by_owner_track_phase', (q) => q.eq('created_by', null).eq('track', track))
      .collect()
  )
    .filter((r) => !r.is_archived && r.curriculum_source === 'core')
    .sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase) || a.sort_order - b.sort_order);

  const resources = (
    await Promise.all(
      base.map(async (r) => {
        const links = await ctx.db
          .query('resource_concepts')
          .withIndex('by_resource', (q) => q.eq('resource_id', r.id))
          .collect();
        if (links.length === 0) return null;
        // Whether it has sections and drills comes from the resource's own counts
        // (convex/model/content.ts), not from reading one of each.
        const progress = await ctx.db
          .query('learn_progress')
          .withIndex('by_user_resource', (q) => q.eq('user_id', userId).eq('resource_id', r.id))
          .first();
        return {
          id: r.id,
          title: r.title,
          type: r.type,
          phase: r.phase,
          author: r.author,
          description: r.description,
          url: r.url,
          estimated_hours: r.estimated_hours,
          sort_order: r.sort_order,
          resource_concepts: links.map((l) => ({ concept_id: l.concept_id, is_prerequisite: l.is_prerequisite })),
          hasSections: r.section_count > 0,
          hasDrills: r.drill_count > 0,
          progress: progress
            ? { active_section: progress.active_section, completed_sections: progress.completed_sections }
            : null,
        };
      }),
    )
  ).filter((r) => r !== null);

  const prerequisiteIds = [
    ...new Set(resources.flatMap((r) => r.resource_concepts.filter((l) => l.is_prerequisite).map((l) => l.concept_id))),
  ];
  const conceptLevels: Record<string, Doc<'concept_progress'>['level']> = {};
  await Promise.all(
    prerequisiteIds.map(async (conceptId) => {
      const progress = await ctx.db
        .query('concept_progress')
        .withIndex('by_user_concept', (q) => q.eq('user_id', userId).eq('concept_id', conceptId))
        .first();
      if (progress && (await concept(conceptId))?.track === track) conceptLevels[conceptId] = progress.level;
    }),
  );

  const evaluations = (
    await ctx.db
      .query('evaluations')
      .withIndex('by_user_status_completed', (q) => q.eq('user_id', userId).eq('status', 'completed'))
      .order('desc')
      .collect()
  ).map((e) => ({ resource_id: e.resource_id, overall_score: e.overall_score, completed_at: e.completed_at }));

  const statusByProject = new Map(
    (
      await ctx.db
        .query('project_progress')
        .withIndex('by_user_project', (q) => q.eq('user_id', userId))
        .collect()
    ).map((p) => [p.project_id, p.status]),
  );
  const projects = await Promise.all(
    (await ctx.db.query('projects').withIndex('by_track_phase', (q) => q.eq('track', track)).collect()).map(
      async (p) => {
        const links = await ctx.db
          .query('project_concepts')
          .withIndex('by_project', (q) => q.eq('project_id', p.id))
          .collect();
        return {
          id: p.id,
          title: p.title,
          phase: p.phase,
          description: p.description,
          deliverables: p.deliverables,
          status: statusByProject.get(p.id) ?? null,
          concepts: await Promise.all(
            links.map(async (l) => ({ id: l.concept_id, name: (await concept(l.concept_id))?.name ?? l.concept_id })),
          ),
        };
      },
    ),
  );

  const userResources = (
    await ctx.db
      .query('user_resources')
      .withIndex('by_user_created', (q) => q.eq('user_id', userId))
      .order('desc')
      .collect()
  )
    .filter((r) => LISTED_USER_RESOURCE_STATUSES.has(r.status))
    .map((r) => ({
      id: r.id,
      title: r.title,
      type: r.type,
      status: r.status,
      summary: r.summary,
      coverage_score: r.coverage_score,
      created_at: r.created_at,
      url: r.url,
    }));
  const userResourceLinks = (
    await Promise.all(
      userResources.map(async (ur) => {
        const links = await ctx.db
          .query('user_resource_concepts')
          .withIndex('by_user_resource', (q) => q.eq('user_resource_id', ur.id))
          .collect();
        return Promise.all(
          links.map(async (l) => {
            const c = await concept(l.concept_id);
            return {
              concept_id: l.concept_id,
              user_resource_id: l.user_resource_id,
              concept: c ? { phase: c.phase, track: c.track } : null,
            };
          }),
        );
      }),
    )
  ).flat();

  return {
    resources,
    conceptLevels,
    evaluations,
    projects,
    userResources,
    userResourceLinks,
    usage: month === null ? null : await monthTotals(ctx, userId, month),
  };
}

/**
 * The knowledge graph of "Mi sistema": every concept (phase order) with its
 * definition, the prerequisite edges, the user's level per concept, the
 * user's completed resources, and the concept links the ingestion made for
 * the user's resources (any status: the page draws the ones it has nodes for).
 */
export const miSistema = userQuery({
  args: {},
  handler: async (ctx) => readMiSistema(ctx, ctx.user.id),
});

/** The read behind `miSistema`, for the user the session names. */
export async function readMiSistema(ctx: Ctx, userId: string) {
  const visible = await visibleConcepts(ctx, userId, 'creation');
  const visibleIds = new Set(visible.map((c) => c.id));
  const concepts = visible
    .map((c, index) => ({ c, index }))
    .sort((a, b) => phaseRank(a.c.phase) - phaseRank(b.c.phase) || a.index - b.index)
    .map(({ c }) => ({ id: c.id, name: c.name, phase: c.phase, canonical_definition: c.canonical_definition }));
  // The edges between concepts the user may read (a course's concepts have none today).
  const prerequisites = (await ctx.db.query('concept_prerequisites').take(MAX_PREREQUISITES))
    .filter((p) => visibleIds.has(p.concept_id) && visibleIds.has(p.prerequisite_id))
    .map((p) => ({ concept_id: p.concept_id, prerequisite_id: p.prerequisite_id }));
  const progress = (
    await ctx.db
      .query('concept_progress')
      .withIndex('by_user_concept', (q) => q.eq('user_id', userId))
      .collect()
  ).map((p) => ({ concept_id: p.concept_id, level: p.level }));
  const own = await ctx.db
    .query('user_resources')
    .withIndex('by_user_created', (q) => q.eq('user_id', userId))
    .collect();
  const resources = own
    .filter((r) => r.status === 'completed')
    .map((r) => ({ id: r.id, title: r.title, type: r.type, url: r.url }));
  const resourceLinks = (
    await Promise.all(
      own.map((r) =>
        ctx.db
          .query('user_resource_concepts')
          .withIndex('by_user_resource', (q) => q.eq('user_resource_id', r.id).eq('source', 'ingestion'))
          .collect(),
      ),
    )
  )
    .flat()
    .map((l) => ({
      user_resource_id: l.user_resource_id,
      concept_id: l.concept_id,
      relevance_score: l.relevance_score,
      relationship: l.relationship,
    }));
  return { concepts, prerequisites, progress, resources, resourceLinks };
}

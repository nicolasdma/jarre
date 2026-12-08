/**
 * The "pipeline" domain: a source (a YouTube video, a PDF) turned into a
 * course. The orchestrator (src/lib/pipeline/orchestrator.ts) runs the stages
 * in Next and keeps its state here.
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md):
 *   pipeline_jobs           family A. The user reads only an own job (`job`);
 *                           the pipeline itself, which ran on the admin client,
 *                           writes as the service for the user it names.
 *   pipeline_stage_outputs  family B through pipeline_jobs; service only, as the
 *                           orchestrator is its only reader and writer.
 *   resources and the content tables  a course is content (families C and D):
 *                           the user reads what `canReadResource` allows; only
 *                           the service writes, and every write bumps the
 *                           lesson's `content_version` (model/content.ts).
 *
 * Stage outputs (plan 3.6.3): a stage output reaches 4.1 MB and a document
 * holds 1 MiB, so each one is a JSON file in Convex storage, one per job and
 * stage, with a row in `pipeline_stage_outputs` that points at it. Storing a
 * file takes an action; its row is written by an internal mutation the action
 * calls, so no public function writes it without the service key.
 *
 * A course is written in batches (`courseBegin`, `courseSections`,
 * `courseQuizzes`, `courseVideoSegments`): each one is a mutation well under
 * the transaction limits, and src/data/convex/pipeline.ts cuts the payload.
 */

import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from './_generated/server';
import { canReadResource } from './lib/access';
import { fail } from './lib/errors';
import { serviceAction, serviceMutation, serviceQuery, userQuery } from './lib/functions';
import { deleteRow, getRow, insertRow, nowIso, patchRow, requireRow, toRow, type Row } from './lib/rows';
import {
  bumpVersion,
  countLessonParts,
  curriculumSourceFor,
  releaseSectionLearnerRows,
  sectionHeldByEvaluation,
} from './model/content';
import { nullable, resourceType, studyPhase } from './tables/validators';

type ReadCtx = Pick<QueryCtx, 'db'>;
type WriteCtx = Pick<MutationCtx, 'db'>;
type Phase = Row<'concepts'>['phase'];

/** The stages whose output is kept for resuming a job (the keys `stage_outputs` had). */
const stageName = v.union(
  v.literal('resolve'),
  v.literal('segment'),
  v.literal('content'),
  v.literal('videoMap'),
  v.literal('concepts'),
  v.literal('quizzes'),
);

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

/** The signed-in user's job, or null (someone else's looks the same as none). */
export const job = userQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const doc = await getRow(ctx, 'pipeline_jobs', id);
    return doc && doc.user_id === ctx.user.id ? toRow(doc) : null;
  },
});

/** A job for the server (the orchestrator, the scripts that poll it). */
export const jobOf = serviceQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const doc = await getRow(ctx, 'pipeline_jobs', id);
    return doc ? toRow(doc) : null;
  },
});

export const createJob = serviceMutation({
  args: {
    id: v.string(),
    user_id: v.string(),
    url: v.string(),
    title: nullable(v.string()),
    language: v.string(),
    total_stages: v.number(),
  },
  handler: async (ctx, args) => {
    if (await getRow(ctx, 'pipeline_jobs', args.id)) fail('invalid', `pipeline job ${args.id} already exists`);
    await insertRow(ctx, 'pipeline_jobs', { ...args, status: 'queued' });
    return args.id;
  },
});

const jobPatch = v.object({
  status: v.optional(v.string()),
  current_stage: v.optional(nullable(v.string())),
  stages_completed: v.optional(v.number()),
  video_id: v.optional(nullable(v.string())),
  title: v.optional(nullable(v.string())),
  language: v.optional(nullable(v.string())),
  resource_id: v.optional(nullable(v.string())),
  error: v.optional(nullable(v.string())),
  failed_stage: v.optional(nullable(v.string())),
  tokens_used: v.optional(v.number()),
});

/** Change a job's state; `updated_at` becomes now. A job that does not exist is left alone, as the UPDATE was. */
export const updateJob = serviceMutation({
  args: { id: v.string(), patch: jobPatch },
  handler: async (ctx, { id, patch }) => {
    const doc = await getRow(ctx, 'pipeline_jobs', id);
    if (!doc) return false;
    await patchRow(ctx, 'pipeline_jobs', doc, { ...patch, updated_at: nowIso() });
    return true;
  },
});

/** Ids of the newest completed jobs of a video, newest first (the orchestrator reuses their resolve and segment). */
export const completedJobsForVideo = serviceQuery({
  args: { video_id: v.string(), exclude_job_id: v.string(), limit: v.number() },
  handler: async (ctx, { video_id, exclude_job_id, limit }) => {
    const ids: string[] = [];
    const jobs = ctx.db
      .query('pipeline_jobs')
      .withIndex('by_status_video', (q) => q.eq('status', 'completed').eq('video_id', video_id))
      .order('desc');
    for await (const doc of jobs) {
      if (doc.id === exclude_job_id) continue;
      ids.push(doc.id);
      if (ids.length >= limit) break;
    }
    return ids;
  },
});

// ---------------------------------------------------------------------------
// Stage outputs: JSON files in storage
// ---------------------------------------------------------------------------

async function stageRow(ctx: ReadCtx, job_id: string, stage: string): Promise<Doc<'pipeline_stage_outputs'> | null> {
  return await ctx.db
    .query('pipeline_stage_outputs')
    .withIndex('by_job_stage', (q) => q.eq('job_id', job_id).eq('stage', stage))
    .unique();
}

/** Point a job's stage at a stored file; the file it held before is deleted. Internal: only `saveStageOutput` calls it. */
export const recordStageOutput = internalMutation({
  args: { job_id: v.string(), stage: stageName, storage_id: v.id('_storage'), bytes: v.number() },
  handler: async (ctx, { job_id, stage, storage_id, bytes }) => {
    if (!(await getRow(ctx, 'pipeline_jobs', job_id))) fail('not_found', `pipeline job ${job_id}`);
    const existing = await stageRow(ctx, job_id, stage);
    if (existing) {
      const previous = existing.storage_id;
      await patchRow(ctx, 'pipeline_stage_outputs', existing, { storage_id, bytes, created_at: nowIso() });
      if (previous !== storage_id) await ctx.storage.delete(previous);
    } else {
      await insertRow(ctx, 'pipeline_stage_outputs', { job_id, stage, storage_id, bytes });
    }
    return null;
  },
});

/** The stored files of a job's stages. Internal: only `stageOutputs` calls it. */
export const stageOutputFiles = internalQuery({
  args: { job_id: v.string(), stages: v.array(stageName) },
  handler: async (ctx, { job_id, stages }) => {
    const out: { stage: string; storage_id: Doc<'pipeline_stage_outputs'>['storage_id'] }[] = [];
    for (const stage of stages) {
      const row = await stageRow(ctx, job_id, stage);
      if (row) out.push({ stage, storage_id: row.storage_id });
    }
    return out;
  },
});

/** Keep the output of a job's stage (its JSON text, up to several MB). Replaces the previous one. */
export const saveStageOutput = serviceAction({
  args: { job_id: v.string(), stage: stageName, json: v.string() },
  handler: async (ctx, { job_id, stage, json }) => {
    const blob = new Blob([json], { type: 'application/json' });
    const storage_id = await ctx.storage.store(blob);
    try {
      await ctx.runMutation(internal.pipeline.recordStageOutput, { job_id, stage, storage_id, bytes: blob.size });
    } catch (error) {
      // No row points at the file: it would be kept for nothing.
      await ctx.storage.delete(storage_id);
      throw error;
    }
    return null;
  },
});

/** The JSON text of the stages asked for that a job has stored. */
export const stageOutputs = serviceAction({
  args: { job_id: v.string(), stages: v.array(stageName) },
  handler: async (ctx, { job_id, stages }): Promise<{ stage: string; json: string }[]> => {
    const files = await ctx.runQuery(internal.pipeline.stageOutputFiles, { job_id, stages });
    const out: { stage: string; json: string }[] = [];
    for (const { stage, storage_id } of files) {
      const blob = await ctx.storage.get(storage_id);
      if (blob) out.push({ stage, json: await blob.text() });
    }
    return out;
  },
});

// ---------------------------------------------------------------------------
// Reads for the route and the concept stage
// ---------------------------------------------------------------------------

/** A resource the user may regenerate (base or own), with what the route needs; null otherwise. */
export const regenerationTarget = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const doc = await getRow(ctx, 'resources', resource_id);
    if (!doc || !canReadResource(doc, ctx.user)) return null;
    return { id: doc.id, title: doc.title, url: doc.url, created_by: doc.created_by };
  },
});

/**
 * Whether a course is already built: null if the resource does not exist (or
 * the user may not read it), else its section count up to 2 (the route only
 * asks "at least two").
 */
export const courseState = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const doc = await getRow(ctx, 'resources', resource_id);
    if (!doc || !canReadResource(doc, ctx.user)) return null;
    const sections = await ctx.db
      .query('resource_sections')
      .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
      .take(2);
    return { sections: sections.length };
  },
});

/**
 * The curriculum concepts by name, optionally only those of some phases
 * (link-to-curriculum.ts). Only the curriculum's (`created_by` null): a
 * concept another user's course created is that user's, and a new course is
 * never linked to it.
 */
export const curriculumConcepts = serviceQuery({
  args: { phases: v.optional(v.array(v.string())) },
  handler: async (ctx, { phases }) => {
    const wanted = phases && phases.length > 0 ? new Set(phases) : null;
    const out: { id: string; name: string; canonical_definition: string }[] = [];
    for await (const concept of ctx.db.query('concepts').withIndex('by_owner_name', (q) => q.eq('created_by', null))) {
      if (wanted && !wanted.has(concept.phase)) continue;
      out.push({ id: concept.id, name: concept.name, canonical_definition: concept.canonical_definition });
    }
    return out;
  },
});

/** The most frequent phase among some concepts, ignoring '0'; ties go to the lowest phase. */
function choosePhaseByFrequency(phases: string[]): string | null {
  const frequencies = new Map<string, number>();
  for (const phase of phases) {
    if (!phase || phase === '0') continue;
    frequencies.set(phase, (frequencies.get(phase) ?? 0) + 1);
  }
  if (frequencies.size === 0) return null;
  return [...frequencies.entries()].sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : Number(a[0]) - Number(b[0])))[0][0];
}

/** The phase a course belongs in: the one of its linked concepts, else the user's current phase, else '0'. */
async function inferPhase(ctx: ReadCtx, concept_ids: readonly string[], user_id: string): Promise<Phase> {
  const phases: string[] = [];
  for (const id of new Set(concept_ids)) {
    const concept = await getRow(ctx, 'concepts', id);
    if (concept) phases.push(concept.phase);
  }
  const fromConcepts = choosePhaseByFrequency(phases);
  if (fromConcepts) return fromConcepts as Phase;
  const profile = await getRow(ctx, 'user_profiles', user_id);
  return profile?.current_phase ?? '0';
}

export const targetPhase = serviceQuery({
  args: { concept_ids: v.array(v.string()), user_id: v.string() },
  handler: async (ctx, { concept_ids, user_id }) => await inferPhase(ctx, concept_ids, user_id),
});

/**
 * The concepts a course adds that the curriculum did not have
 * (link-concepts.ts): one that exists by id or by slug (slugs are unique) is
 * reused; the rest are created in `phase`, owned by `created_by` (the user
 * the course is for: their definitions describe that user's content, so
 * nobody else reads them, model/concepts.ts). Returns each with whether it is new.
 */
export const ensureConcepts = serviceMutation({
  args: {
    phase: studyPhase,
    created_by: v.string(),
    concepts: v.array(v.object({ id: v.string(), name: v.string(), slug: v.string(), canonical_definition: v.string() })),
  },
  handler: async (ctx, { phase, created_by, concepts }) => {
    const out: { id: string; name: string; slug: string; isNew: boolean }[] = [];
    for (const wanted of concepts) {
      const existing = (await getRow(ctx, 'concepts', wanted.id)) ?? (await conceptBySlug(ctx, wanted.slug));
      if (existing) {
        out.push({ id: existing.id, name: existing.name, slug: existing.slug, isNew: false });
        continue;
      }
      await insertRow(ctx, 'concepts', { ...wanted, phase, created_by });
      out.push({ id: wanted.id, name: wanted.name, slug: wanted.slug, isNew: true });
    }
    return out;
  },
});

async function conceptBySlug(ctx: ReadCtx, slug: string): Promise<Doc<'concepts'> | null> {
  return await ctx.db
    .query('concepts')
    .withIndex('by_slug', (q) => q.eq('slug', slug))
    .first();
}

// ---------------------------------------------------------------------------
// Writing a course
// ---------------------------------------------------------------------------

async function sectionsOf(ctx: ReadCtx, resource_id: string): Promise<Doc<'resource_sections'>[]> {
  return await ctx.db
    .query('resource_sections')
    .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
    .collect();
}

async function linkResourceConcept(ctx: WriteCtx, resource_id: string, concept_id: string, is_prerequisite: boolean): Promise<void> {
  if (!(await getRow(ctx, 'concepts', concept_id))) return; // the foreign key refused it
  const existing = await ctx.db
    .query('resource_concepts')
    .withIndex('by_resource', (q) => q.eq('resource_id', resource_id).eq('concept_id', concept_id))
    .first();
  if (!existing) await insertRow(ctx, 'resource_concepts', { resource_id, concept_id, is_prerequisite });
}

/**
 * Remove what a regenerated course replaces: quizzes (with their
 * translations) and video segments of its sections, the sections (with their
 * translations) and its concept links, as the DELETEs and their cascades
 * did. With each section go the learners' rows Postgres cascaded: annotations
 * and voice sessions are deleted, exercise results and evidence lose their
 * `section_id` (convex/model/content.ts). A section a question of the bank
 * refers to, or one with a voice session an evaluation refers to, could not
 * be deleted in Postgres (those foreign keys have no ON DELETE), and the one
 * DELETE over the lesson's sections failed whole: then no section is deleted
 * here either.
 */
async function clearCourse(ctx: WriteCtx, resource_id: string): Promise<void> {
  const sections = await sectionsOf(ctx, resource_id);
  for (const section of sections) {
    const quizzes = await ctx.db
      .query('inline_quizzes')
      .withIndex('by_section_sort', (q) => q.eq('section_id', section.id))
      .collect();
    for (const quiz of quizzes) {
      const translations = await ctx.db
        .query('quiz_translations')
        .withIndex('by_quiz_language', (q) => q.eq('quiz_id', quiz.id))
        .collect();
      for (const translation of translations) await deleteRow(ctx, translation);
      await deleteRow(ctx, quiz);
    }
    const segments = await ctx.db
      .query('video_segments')
      .withIndex('by_section_sort', (q) => q.eq('section_id', section.id))
      .collect();
    for (const segment of segments) await deleteRow(ctx, segment);
  }
  let blocked = false;
  for (const section of sections) {
    const question = await ctx.db
      .query('question_bank')
      .withIndex('by_section', (q) => q.eq('resource_section_id', section.id))
      .first();
    if (question || (await sectionHeldByEvaluation(ctx, section.id))) blocked = true;
  }
  if (!blocked) {
    for (const section of sections) {
      const translations = await ctx.db
        .query('section_translations')
        .withIndex('by_section_language', (q) => q.eq('section_id', section.id))
        .collect();
      for (const translation of translations) await deleteRow(ctx, translation);
      await releaseSectionLearnerRows(ctx, section.id);
      await deleteRow(ctx, section);
    }
    await countLessonParts(ctx, resource_id, { sections: -sections.length });
  }
  const links = await ctx.db
    .query('resource_concepts')
    .withIndex('by_resource', (q) => q.eq('resource_id', resource_id))
    .collect();
  for (const link of links) await deleteRow(ctx, link);
}

async function setActivateData(ctx: WriteCtx, resource_id: string, activate_data: unknown): Promise<void> {
  const body = await ctx.db
    .query('resource_bodies')
    .withIndex('by_resource', (q) => q.eq('resource_id', resource_id))
    .unique();
  if (body) await patchRow(ctx, 'resource_bodies', body, { activate_data });
  else await insertRow(ctx, 'resource_bodies', { resource_id, activate_data });
}

/**
 * First batch of a course: the resource (created in the phase its concepts
 * point at, or updated in place, keeping the placement of a regenerated
 * curriculum resource), its activation data, a clean slate of sections, and
 * its concept links. Returns the placement the sections use.
 */
export const courseBegin = serviceMutation({
  args: {
    resource_id: v.string(),
    require_existing: v.boolean(),
    user_id: v.string(),
    title: v.string(),
    source_url: nullable(v.string()),
    new_type: resourceType,
    activate_data: v.any(),
    linked_concept_ids: v.array(v.string()),
    resource_concepts: v.array(v.object({ concept_id: v.string(), is_prerequisite: v.boolean() })),
  },
  handler: async (ctx, args) => {
    const existing = await getRow(ctx, 'resources', args.resource_id);
    if (args.require_existing && !existing) fail('invalid', `Target resource "${args.resource_id}" not found`);

    let phase: Phase;
    let sort_order: number;
    if (args.require_existing && existing) {
      phase = existing.phase;
      sort_order = existing.sort_order;
    } else {
      phase = await inferPhase(ctx, args.linked_concept_ids, args.user_id);
      const last = await ctx.db
        .query('resources')
        .withIndex('by_phase_sort', (q) => q.eq('phase', phase))
        .order('desc')
        .first();
      sort_order = (last?.sort_order ?? 0) + 10;
    }

    if (existing) {
      await clearCourse(ctx, args.resource_id);
      const patch: Partial<Row<'resources'>> = { title: args.title };
      if (!args.require_existing) {
        patch.phase = phase;
        patch.sort_order = sort_order;
      }
      // Keep legacy video entries visible in curriculum cards.
      if (existing.type === 'video') patch.type = 'lecture';
      if (args.source_url && existing.url !== args.source_url) patch.url = args.source_url;
      await patchRow(ctx, 'resources', existing, patch);
    } else {
      await insertRow(ctx, 'resources', {
        id: args.resource_id,
        title: args.title,
        type: args.new_type,
        phase,
        sort_order,
        author: null,
        url: args.source_url,
        is_archived: false,
        created_by: args.user_id,
        curriculum_source: curriculumSourceFor(args.user_id),
      });
    }
    await setActivateData(ctx, args.resource_id, args.activate_data);
    for (const link of args.resource_concepts) {
      await linkResourceConcept(ctx, args.resource_id, link.concept_id, link.is_prerequisite);
    }
    await bumpVersion(ctx, args.resource_id);
    return { phase, sort_order };
  },
});

/**
 * A batch of sections. Every section needs a concept (evaluation, mastery and
 * the voice tutor read it): the linked one if it exists, else the one with its
 * slug, else a new one in the course's phase. Returns each section's id by title.
 */
export const courseSections = serviceMutation({
  args: {
    resource_id: v.string(),
    phase: studyPhase,
    source_title: v.string(),
    sections: v.array(
      v.object({
        title: v.string(),
        concept_name: v.string(),
        concept_slug: v.string(),
        candidate_concept_id: nullable(v.string()),
        content_markdown: v.string(),
        content_original: nullable(v.string()),
        start_page: nullable(v.number()),
        end_page: nullable(v.number()),
        sort_order: v.number(),
      }),
    ),
  },
  // `source_title` is no longer stored: a concept's definition is read by whoever reads the concept.
  handler: async (ctx, { resource_id, phase, sections }) => {
    const resource = await requireRow(ctx, 'resources', resource_id);
    const out: { title: string; id: string }[] = [];
    for (const section of sections) {
      let concept_id: string | null = null;
      if (section.candidate_concept_id && (await getRow(ctx, 'concepts', section.candidate_concept_id))) {
        concept_id = section.candidate_concept_id;
      }
      concept_id ??= (await conceptBySlug(ctx, section.concept_slug))?.id ?? null;
      if (!concept_id) {
        concept_id = section.candidate_concept_id || `auto-${section.concept_slug}`;
        if (!(await getRow(ctx, 'concepts', concept_id))) {
          // Owned like the course: a private course's concept is its user's (model/concepts.ts).
          await insertRow(ctx, 'concepts', {
            id: concept_id,
            name: section.concept_name,
            slug: section.concept_slug,
            canonical_definition: `Key topic: ${section.title}`,
            phase,
            created_by: resource.created_by,
          });
        }
      }
      await linkResourceConcept(ctx, resource_id, concept_id, false);
      const row = await insertRow(ctx, 'resource_sections', {
        resource_id,
        concept_id,
        section_title: section.title,
        content_markdown: section.content_markdown,
        content_original: section.content_original,
        start_page: section.start_page,
        end_page: section.end_page,
        sort_order: section.sort_order,
      });
      out.push({ title: section.title, id: row.id });
    }
    await countLessonParts(ctx, resource_id, { sections: out.length });
    await bumpVersion(ctx, resource_id);
    return out;
  },
});

/** The sections of a course, id and title (the background quiz writer maps titles to ids). */
export const courseSectionIds = serviceQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) =>
    (await sectionsOf(ctx, resource_id)).map(({ id, section_title }) => ({ id, section_title })),
});

/** Sections of this course, by id: a row may only point at one of them. */
async function sectionIdsOf(ctx: ReadCtx, resource_id: string): Promise<Set<string>> {
  return new Set((await sectionsOf(ctx, resource_id)).map((section) => section.id));
}

export const courseQuizzes = serviceMutation({
  args: {
    resource_id: v.string(),
    rows: v.array(
      v.object({
        section_id: v.string(),
        position_after_heading: v.string(),
        sort_order: v.number(),
        format: v.string(),
        question_text: v.string(),
        options: nullable(v.any()),
        correct_answer: v.string(),
        explanation: v.string(),
        justification_hint: nullable(v.string()),
      }),
    ),
  },
  handler: async (ctx, { resource_id, rows }) => {
    const sections = await sectionIdsOf(ctx, resource_id);
    let inserted = 0;
    for (const row of rows) {
      if (!sections.has(row.section_id)) continue;
      await insertRow(ctx, 'inline_quizzes', { ...row, resource_id });
      inserted++;
    }
    if (inserted > 0) await bumpVersion(ctx, resource_id);
    return inserted;
  },
});

export const courseVideoSegments = serviceMutation({
  args: {
    resource_id: v.string(),
    rows: v.array(
      v.object({
        section_id: v.string(),
        position_after_heading: v.string(),
        sort_order: v.number(),
        youtube_video_id: v.string(),
        start_seconds: v.number(),
        end_seconds: v.number(),
        label: nullable(v.string()),
      }),
    ),
  },
  handler: async (ctx, { resource_id, rows }) => {
    const sections = await sectionIdsOf(ctx, resource_id);
    let inserted = 0;
    for (const row of rows) {
      if (!sections.has(row.section_id)) continue;
      await insertRow(ctx, 'video_segments', { ...row, resource_id });
      inserted++;
    }
    if (inserted > 0) await bumpVersion(ctx, resource_id);
    return inserted;
  },
});

// ---------------------------------------------------------------------------
// scripts/run-pipeline-resource.ts
// ---------------------------------------------------------------------------

/** A resource as the script copies it, and the user a job runs for when none is named (the most recently active profile). */
export const scriptSource = serviceQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const resource = await getRow(ctx, 'resources', resource_id);
    const profiles = await ctx.db.query('user_profiles').collect();
    profiles.sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));
    return {
      resource: resource ? toRow(resource) : null,
      latest_user_id: profiles[0]?.id ?? null,
    };
  },
});

/** Create or update the curriculum resource a script regenerates into. */
export const upsertTargetResource = serviceMutation({
  args: {
    id: v.string(),
    title: v.string(),
    url: v.string(),
    type: resourceType,
    phase: studyPhase,
    sort_order: v.number(),
    estimated_hours: nullable(v.number()),
    author: nullable(v.string()),
    description: nullable(v.string()),
    created_by: v.string(),
    language: v.string(),
  },
  handler: async (ctx, args) => {
    const fields = {
      ...args,
      is_archived: false,
      curriculum_source: curriculumSourceFor(args.created_by),
    };
    const existing = await getRow(ctx, 'resources', args.id);
    if (existing) await patchRow(ctx, 'resources', existing, fields);
    else await insertRow(ctx, 'resources', fields);
    await bumpVersion(ctx, args.id);
    return null;
  },
});

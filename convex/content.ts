/**
 * The "content" domain: what a lesson, the feed, the interview and practice
 * routes and the curriculum template read (plan 5.3, front A). Each screen or
 * route reads in one function, so what it sees is one consistent snapshot
 * (plan 3.1.4).
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md):
 *   - the tables here are family C: any signed-in, allow-listed user reads
 *     (userQuery) and nobody writes from here (the writes are contentWrite's
 *     service mutations);
 *   - except `resources` and `resource_bodies`, family D: a resource is
 *     readable when it is a base one (`created_by` null) or the caller's own.
 *     A function that names a resource the caller cannot read answers as if
 *     it did not exist (null), as RLS did.
 *
 * Audio URLs of drills are resolved here (`lesson_audio`, family C), so a
 * lesson is still one read. Convex file URLs do not expire (plan 3.5).
 */

import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { canReadResource, type SessionUser } from './lib/access';
import { serviceQuery, userQuery } from './lib/functions';
import { getRow } from './lib/rows';
import { studyPhase, studyPhaseValues } from './tables/validators';
import { canReadConcept } from './model/concepts';
import { assertFew, MAX_IDS } from './lib/limits';

type Ctx = Pick<QueryCtx, 'db' | 'storage'>;

/** How many base resources the curriculum copilot gets as context (as before the migration). */
const COPILOT_CATALOG_LIMIT = 60;

function assertFewIds(ids: string[]): void {
  assertFew(ids, 'ids', MAX_IDS);
}

/** Postgres ordered `study_phase` by the enum's declaration order ('0' last), not as text. */
function phaseRank(phase: Doc<'resources'>['phase']): number {
  return studyPhaseValues.indexOf(phase);
}

/** Family D: the resource, or null when it does not exist or the caller may not read it. */
async function readableResource(ctx: Ctx, resource_id: string, user: SessionUser): Promise<Doc<'resources'> | null> {
  const resource = await getRow(ctx, 'resources', resource_id);
  return resource && canReadResource(resource, user) ? resource : null;
}

/** The heavy columns of a resource (plan 3.6.1). Read only after its resource passed family D. */
async function bodyOf(ctx: Ctx, resource_id: string): Promise<Doc<'resource_bodies'> | null> {
  return await ctx.db
    .query('resource_bodies')
    .withIndex('by_resource', (q) => q.eq('resource_id', resource_id))
    .unique();
}

async function sectionsOf(ctx: Ctx, resource_id: string) {
  const sections = await ctx.db
    .query('resource_sections')
    .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
    .collect();
  return sections.map((s) => ({
    id: s.id,
    resource_id: s.resource_id,
    concept_id: s.concept_id,
    section_title: s.section_title,
    content_markdown: s.content_markdown,
    sort_order: s.sort_order,
  }));
}

/** The resource's concept links, each with its concept (what the PostgREST embed returned). */
async function conceptsOf(ctx: Ctx, resource_id: string) {
  const links = await ctx.db
    .query('resource_concepts')
    .withIndex('by_resource', (q) => q.eq('resource_id', resource_id))
    .collect();
  return await Promise.all(
    links.map(async (link) => {
      const concept = await getRow(ctx, 'concepts', link.concept_id);
      return {
        concept_id: link.concept_id,
        is_prerequisite: link.is_prerequisite,
        concepts: concept
          ? { id: concept.id, name: concept.name, canonical_definition: concept.canonical_definition }
          : null,
      };
    }),
  );
}

/** Active inline quizzes of the lesson, by sort_order. */
async function activeQuizzesOf(ctx: Ctx, resource_id: string) {
  const quizzes = await ctx.db
    .query('inline_quizzes')
    .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
    .collect();
  return quizzes
    .filter((q) => q.is_active === true)
    .map((q) => ({
      id: q.id,
      section_id: q.section_id,
      position_after_heading: q.position_after_heading,
      sort_order: q.sort_order,
      format: q.format,
      question_text: q.question_text,
      options: q.options,
      correct_answer: q.correct_answer,
      explanation: q.explanation,
      justification_hint: q.justification_hint,
    }));
}

async function videoSegmentsOf(ctx: Ctx, resource_id: string) {
  const segments = await ctx.db
    .query('video_segments')
    .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
    .collect();
  return segments.map((s) => ({
    id: s.id,
    section_id: s.section_id,
    position_after_heading: s.position_after_heading,
    sort_order: s.sort_order,
    youtube_video_id: s.youtube_video_id,
    start_seconds: s.start_seconds,
    end_seconds: s.end_seconds,
    label: s.label,
  }));
}

/** The URL of each stored audio path. A path with no stored file has none. */
async function audioUrls(ctx: Ctx, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  await Promise.all(
    [...new Set(paths)].map(async (path) => {
      const file = await ctx.db
        .query('lesson_audio')
        .withIndex('by_path', (q) => q.eq('path', path))
        .first();
      const url = file ? await ctx.storage.getUrl(file.storage_id) : null;
      if (url) out.set(path, url);
    }),
  );
  return out;
}

/** The lesson's drills by priority then slug, each with the URL of its audio. */
async function drillsOf(ctx: Ctx, resource_id: string) {
  const drills = await ctx.db
    .query('lesson_drills')
    .withIndex('by_resource_priority', (q) => q.eq('resource_id', resource_id))
    .collect();
  const urls = await audioUrls(
    ctx,
    drills.map((d) => d.audio_path).filter((p): p is string => p !== null),
  );
  return drills.map((d) => ({
    slug: d.slug,
    title: d.title,
    priority: d.priority,
    text_en: d.text_en,
    text_es: d.text_es,
    audio_path: d.audio_path,
    concept_id: d.concept_id,
    segments: d.segments,
    audio_url: d.audio_path ? (urls.get(d.audio_path) ?? null) : null,
  }));
}

/**
 * What a lesson page shows that is the same for every learner: the resource
 * with its interview block, sections, concepts, active quizzes, video segments
 * and drills, plus the version src/lib/lessons/lesson-content.ts caches on.
 * Null when the resource does not exist or the caller may not read it.
 */
export const lesson = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const resource = await readableResource(ctx, resource_id, ctx.user);
    if (!resource) return null;
    const [body, sections, concepts, quizzes, videoSegments, drillRows] = await Promise.all([
      bodyOf(ctx, resource_id),
      sectionsOf(ctx, resource_id),
      conceptsOf(ctx, resource_id),
      activeQuizzesOf(ctx, resource_id),
      videoSegmentsOf(ctx, resource_id),
      drillsOf(ctx, resource_id),
    ]);
    return {
      version: resource.content_version,
      resource: {
        title: resource.title,
        type: resource.type,
        url: resource.url,
        interview: body?.interview ?? null,
        // The lesson's own summary and section blurbs, shown on its first step.
        activate: body?.activate_data ?? null,
      },
      sections,
      concepts,
      quizzes,
      videoSegments,
      drillRows,
    };
  },
});

/** The lesson's content version (plan 3.6.5): one document read. Null when unreadable. */
export const lessonVersion = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const resource = await readableResource(ctx, resource_id, ctx.user);
    return resource ? resource.content_version : null;
  },
});

/**
 * The feed of a lesson (src/app/learn/[resourceId]/feed): the concepts it
 * teaches, its sections, drills and active quizzes, and the active recall
 * cards of the taught concepts. Null when unreadable.
 */
export const feed = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const resource = await readableResource(ctx, resource_id, ctx.user);
    if (!resource) return null;
    const [body, sections, concepts, quizzes, drillRows] = await Promise.all([
      bodyOf(ctx, resource_id),
      sectionsOf(ctx, resource_id),
      conceptsOf(ctx, resource_id),
      activeQuizzesOf(ctx, resource_id),
      drillsOf(ctx, resource_id),
    ]);
    const taught = concepts
      .filter((link) => !link.is_prerequisite)
      .map((link) => link.concepts)
      .filter((concept) => concept !== null);
    const cards = (
      await Promise.all(
        taught.map((concept) =>
          ctx.db
            .query('concept_cards')
            .withIndex('by_concept_active', (q) => q.eq('concept_id', concept.id).eq('is_active', true))
            .collect(),
        ),
      )
    )
      .flat()
      .filter((card) => card.card_type === 'recall')
      .map((card) => ({
        id: card.id,
        concept_id: card.concept_id,
        front_content: card.front_content,
        back_content: card.back_content,
      }));
    return { interview: body?.interview ?? null, taught, sections, quizzes, drillRows, cards };
  },
});

/** Which of these resources have practice drills. */
export const resourcesWithDrills = userQuery({
  args: { resource_ids: v.array(v.string()) },
  handler: async (ctx, { resource_ids }) => {
    assertFewIds(resource_ids);
    const found = await Promise.all(
      [...new Set(resource_ids)].map(async (resource_id) => {
        const drill = await ctx.db
          .query('lesson_drills')
          .withIndex('by_resource_priority', (q) => q.eq('resource_id', resource_id))
          .first();
        return drill ? resource_id : null;
      }),
    );
    return found.filter((id) => id !== null);
  },
});

/** Name and canonical definition of each concept that exists among these ids. */
export const conceptDefinitions = userQuery({
  args: { concept_ids: v.array(v.string()) },
  handler: async (ctx, { concept_ids }) => {
    assertFewIds(concept_ids);
    const concepts = await Promise.all([...new Set(concept_ids)].map((id) => getRow(ctx, 'concepts', id)));
    // Another user's course concept reads as missing (model/concepts.ts).
    return concepts.flatMap((c) =>
      c !== null && canReadConcept(c, ctx.user.id) ? [{ id: c.id, name: c.name, canonical_definition: c.canonical_definition }] : [],
    );
  },
});

/**
 * What src/lib/curriculum/template.ts builds the core curriculum of a track
 * from: its phase metadata, concepts with their prerequisites, and its core
 * resources (base, not archived, `curriculum_source` core) with their concept
 * links. Only the rows the template uses: the prerequisites of the track's
 * concepts and the links of its core resources.
 */
async function coreCurriculumOf(ctx: Ctx, track: string) {
  const [phases, concepts, resources] = await Promise.all([
    ctx.db
      .query('curriculum_phase_metadata')
      .withIndex('by_track_sort', (q) => q.eq('track', track))
      .collect(),
    // The curriculum's concepts only: a course's own concepts are its user's (model/concepts.ts).
    ctx.db
      .query('concepts')
      .withIndex('by_owner_track_phase', (q) => q.eq('created_by', null).eq('track', track))
      .collect(),
    ctx.db
      .query('resources')
      .withIndex('by_owner_track_phase', (q) => q.eq('created_by', null).eq('track', track))
      .collect(),
  ]);
  const core = resources
    .filter((r) => !r.is_archived && r.curriculum_source === 'core')
    .sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase) || a.sort_order - b.sort_order);
  const [prerequisites, resourceConcepts] = await Promise.all([
    Promise.all(
      concepts.map((c) =>
        ctx.db
          .query('concept_prerequisites')
          .withIndex('by_concept', (q) => q.eq('concept_id', c.id))
          .collect(),
      ),
    ),
    Promise.all(
      core.map((r) =>
        ctx.db
          .query('resource_concepts')
          .withIndex('by_resource', (q) => q.eq('resource_id', r.id))
          .collect(),
      ),
    ),
  ]);
  return {
    phases: phases.map((p) => ({
      phase: p.phase,
      sort_order: p.sort_order,
      is_primary: p.is_primary,
      title_es: p.title_es,
      title_en: p.title_en,
      objective_es: p.objective_es,
      objective_en: p.objective_en,
      outcomes_es: p.outcomes_es,
      outcomes_en: p.outcomes_en,
    })),
    concepts: concepts.map((c) => ({
      id: c.id,
      name: c.name,
      phase: c.phase,
      canonical_definition: c.canonical_definition,
    })),
    prerequisites: prerequisites
      .flat()
      .map((p) => ({ concept_id: p.concept_id, prerequisite_id: p.prerequisite_id })),
    resources: core.map((r) => ({
      id: r.id,
      title: r.title,
      phase: r.phase,
      type: r.type,
      url: r.url,
      estimated_hours: r.estimated_hours,
      sort_order: r.sort_order,
    })),
    resourceConcepts: resourceConcepts
      .flat()
      .map((rc) => ({ resource_id: rc.resource_id, concept_id: rc.concept_id, is_prerequisite: rc.is_prerequisite })),
  };
}

/** The core curriculum of a track, for a signed-in user (GET /api/curriculum/template). */
export const coreCurriculum = userQuery({
  args: { track: v.string() },
  handler: async (ctx, { track }) => coreCurriculumOf(ctx, track),
});

/** The same, for the scripts (audit-curriculum, export-curriculum-template), which have no user. */
export const coreCurriculumForService = serviceQuery({
  args: { track: v.string() },
  handler: async (ctx, { track }) => coreCurriculumOf(ctx, track),
});

/**
 * Base resources of these phases that are not archived, by phase then
 * sort_order, at most 60: the catalog the curriculum copilot grounds on.
 * Every track, as before the migration.
 */
export const copilotCatalog = userQuery({
  args: { phases: v.array(studyPhase) },
  handler: async (ctx, { phases }) => {
    const perPhase = await Promise.all(
      [...new Set(phases)].map((phase) =>
        ctx.db
          .query('resources')
          .withIndex('by_phase_sort', (q) => q.eq('phase', phase))
          .collect(),
      ),
    );
    return perPhase
      .flat()
      .filter((r) => r.created_by === null && !r.is_archived)
      .sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase) || a.sort_order - b.sort_order)
      .slice(0, COPILOT_CATALOG_LIMIT)
      .map((r) => ({
        id: r.id,
        title: r.title,
        phase: r.phase,
        type: r.type,
        url: r.url,
        description: r.description,
        sort_order: r.sort_order,
      }));
  },
});

/**
 * What the interview routes read from a lesson (report and coding-report):
 * its interview block and, when asked, its drills (by priority)
 * and its sections (by sort_order). Null when unreadable.
 */
export const interview = userQuery({
  args: { resource_id: v.string(), drills: v.boolean(), sections: v.boolean() },
  handler: async (ctx, { resource_id, drills, sections }) => {
    const resource = await readableResource(ctx, resource_id, ctx.user);
    if (!resource) return null;
    const [body, drillRows, sectionRows] = await Promise.all([
      bodyOf(ctx, resource_id),
      drills
        ? ctx.db
            .query('lesson_drills')
            .withIndex('by_resource_priority', (q) => q.eq('resource_id', resource_id))
            .collect()
        : Promise.resolve([]),
      sections ? sectionsOf(ctx, resource_id) : Promise.resolve([]),
    ]);
    return {
      interview: body?.interview ?? null,
      drills: drillRows.map((d) => ({ slug: d.slug, title: d.title, text_en: d.text_en })),
      sections: sectionRows.map((s) => ({ section_title: s.section_title, content_markdown: s.content_markdown, concept_id: s.concept_id })),
    };
  },
});

/**
 * One drill and the lesson's interview block (POST /api/practice/recall-eval).
 * Null when the resource is unreadable or has no drill with this slug.
 */
export const recallDrill = userQuery({
  args: { resource_id: v.string(), slug: v.string() },
  handler: async (ctx, { resource_id, slug }) => {
    const resource = await readableResource(ctx, resource_id, ctx.user);
    if (!resource) return null;
    const [body, drill] = await Promise.all([
      bodyOf(ctx, resource_id),
      ctx.db
        .query('lesson_drills')
        .withIndex('by_resource_slug', (q) => q.eq('resource_id', resource_id).eq('slug', slug))
        .unique(),
    ]);
    if (!drill) return null;
    return { interview: body?.interview ?? null, drill: { title: drill.title, text_en: drill.text_en } };
  },
});

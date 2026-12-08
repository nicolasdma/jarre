/**
 * The "contentWrite" domain: loading lessons into the content tables, for
 * scripts/seed-lesson.ts and the other content scripts (plan 5.3, front B).
 *
 * Every table written here is family C (content: any user reads, nobody but
 * the service writes) or D (`resources`), so every function is a service
 * function. The two that touch a user's rows (`enrolledCards`, `enrollOwner`)
 * take the `user_id` as an argument, as the service does (lib/functions.ts).
 *
 * A lesson is written in several mutations, each within Convex's limits (the
 * adapter splits the rows into batches), and each one that changes what the
 * reader of a lesson sees bumps `resources.content_version`
 * (model/content.ts): sections, quizzes, drills, concepts and the resource,
 * the parts the SQL `lesson_content_version` hashed.
 *
 * What Postgres did on its own and is explicit here: a stale section takes
 * its quizzes (and their translations), its video segments and its
 * translations with it (ON DELETE CASCADE), and question_bank rows that
 * pointed at it are detached first (the seed did that by hand).
 */

import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { fail } from './lib/errors';
import { serviceMutation, serviceQuery } from './lib/functions';
import {
  bumpVersion,
  countLessonParts,
  curriculumSourceFor,
  releaseSectionLearnerRows,
  sectionHeldByEvaluation,
} from './model/content';
import { conceptProgressOf, setConceptLevel } from './model/mastery';
import { enrollCards } from './model/review';
import { deleteRow, getRow, insertRow, nowIso, patchRow, requireRow, toRow, upsertRow } from './lib/rows';
import {
  conceptCardsFields as card,
  conceptsFields as concept,
  inlineQuizzesFields as quiz,
  lessonDrillsFields as drill,
  questionBankFields as question,
  resourceSectionsFields as section,
  resourcesFields as resource,
} from './tables/content';
import { nullable } from './tables/validators';

/** Rows per call the adapter never exceeds (it also splits by size). */
export const MAX_ROWS_PER_CALL = 200;

type Ctx = MutationCtx;

function assertBatch(rows: readonly unknown[]): void {
  if (rows.length > MAX_ROWS_PER_CALL) fail('invalid', `at most ${MAX_ROWS_PER_CALL} rows per call`);
}

async function requireResource(ctx: Ctx, resource_id: string): Promise<Doc<'resources'>> {
  return await requireRow(ctx, 'resources', resource_id);
}

async function requireSectionOf(ctx: Ctx, resource_id: string, section_id: string): Promise<void> {
  const row = await requireRow(ctx, 'resource_sections', section_id);
  if (row.resource_id !== resource_id) fail('invalid', `section ${section_id} is not in ${resource_id}`);
}

async function requireConcepts(ctx: Ctx, ids: Iterable<string | null>): Promise<void> {
  for (const id of new Set(ids)) if (id !== null) await requireRow(ctx, 'concepts', id);
}

// ---------------------------------------------------------------------------
// Reads the scripts need before writing
// ---------------------------------------------------------------------------

/**
 * Who `seed-lesson.ts` enrolls when no `--user` is given: the profiles, most
 * recently active first (never active last), with what the script prints.
 */
export const ownerCandidates = serviceQuery({
  args: { limit: v.number() },
  handler: async (ctx, { limit }) => {
    // One profile per account on an allow-listed app: reading them all is reading a handful.
    const profiles = await ctx.db.query('user_profiles').take(1000);
    return profiles
      .map((p) => ({
        id: p.id,
        display_name: p.display_name,
        last_active_at: p.last_active_at,
        total_evaluations: p.total_evaluations,
      }))
      .sort((a, b) => (b.last_active_at ?? '').localeCompare(a.last_active_at ?? ''))
      .slice(0, Math.max(0, limit));
  },
});

/**
 * Where a lesson goes in its phase: the sort order it already has, and the
 * first one of the core lessons of that track and phase
 * (src/lib/lessons/lesson-format.ts `lessonSortOrder` decides).
 */
export const placement = serviceQuery({
  args: { resource_id: v.string(), track: v.string(), phase: resource.phase },
  handler: async (ctx, { resource_id, track, phase }) => {
    const existing = await getRow(ctx, 'resources', resource_id);
    const first = await ctx.db
      .query('resources')
      .withIndex('by_owner_track_phase', (q) => q.eq('created_by', null).eq('track', track).eq('phase', phase))
      .first();
    return { sort_order: existing?.sort_order ?? null, phase_first: first?.sort_order ?? null };
  },
});

/** Which of these concepts exist. */
export const existingConcepts = serviceQuery({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, { ids }) => {
    assertBatch(ids);
    const found: string[] = [];
    for (const id of new Set(ids)) if (await getRow(ctx, 'concepts', id)) found.push(id);
    return found;
  },
});

/** Which of these concepts already have at least one card, active or not. */
export const conceptsWithCards = serviceQuery({
  args: { concept_ids: v.array(v.string()) },
  handler: async (ctx, { concept_ids }) => {
    assertBatch(concept_ids);
    const found: string[] = [];
    for (const concept_id of new Set(concept_ids)) {
      const one = await ctx.db
        .query('concept_cards')
        .withIndex('by_concept_active', (q) => q.eq('concept_id', concept_id))
        .first();
      if (one) found.push(concept_id);
    }
    return found;
  },
});

/**
 * One page of the cards a user has in review: the card ids, and the content
 * of each card still stored (the seed's duplicate check, `selectCardsToEnroll`).
 */
export const enrolledCards = serviceQuery({
  args: { user_id: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { user_id, paginationOpts }) => {
    const page = await ctx.db
      .query('review_schedule')
      .withIndex('by_user_card', (q) => q.eq('user_id', user_id))
      .paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, MAX_ROWS_PER_CALL) });
    const ids: string[] = [];
    const cards: { id: string; card_type: string; front_content: unknown; back_content: unknown }[] = [];
    for (const row of page.page) {
      if (!row.card_id) continue; // question reviews have no card
      ids.push(row.card_id);
      const doc = await getRow(ctx, 'concept_cards', row.card_id);
      if (doc) cards.push({ id: doc.id, card_type: doc.card_type, front_content: doc.front_content, back_content: doc.back_content });
    }
    return { ids, cards, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/** A lesson as stored: the resource with its body, its sections and its drills, in order. Null if none. */
export const lesson = serviceQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const doc = await getRow(ctx, 'resources', resource_id);
    if (!doc) return null;
    const body = await ctx.db
      .query('resource_bodies')
      .withIndex('by_resource', (q) => q.eq('resource_id', resource_id))
      .unique();
    const sections = await ctx.db
      .query('resource_sections')
      .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
      .collect();
    const drills = await ctx.db
      .query('lesson_drills')
      .withIndex('by_resource_priority', (q) => q.eq('resource_id', resource_id))
      .collect();
    return {
      resource: { ...toRow(doc), interview: body?.interview ?? null, activate_data: body?.activate_data ?? null },
      sections: sections.map(toRow),
      drills: drills.map(toRow),
    };
  },
});

// ---------------------------------------------------------------------------
// Writes of a lesson, in the order the seed calls them
// ---------------------------------------------------------------------------

const conceptInput = v.object({
  id: concept.id,
  name: concept.name,
  slug: concept.slug,
  canonical_definition: concept.canonical_definition,
  phase: concept.phase,
  track: concept.track,
});

/** Concepts by id (insert or update). Bumps the lesson's version when it exists already. */
export const writeConcepts = serviceMutation({
  args: { resource_id: v.string(), concepts: v.array(conceptInput) },
  handler: async (ctx, { resource_id, concepts }) => {
    assertBatch(concepts);
    for (const c of concepts) await upsertRow(ctx, 'concepts', c);
    await bumpVersion(ctx, resource_id);
    return concepts.length;
  },
});

/**
 * The lesson's resource row, its body (`interview` and `activate_data`, plan
 * 3.6.1) and its concept links. A core lesson: no creator, no source URL.
 * `interview` left out keeps the stored one (a lesson without the key never
 * erases it); `activate_data` is always what the lesson says.
 */
export const writeResource = serviceMutation({
  args: {
    resource: v.object({
      id: resource.id,
      title: resource.title,
      type: resource.type,
      phase: resource.phase,
      track: resource.track,
      description: resource.description,
      language: resource.language,
      estimated_hours: resource.estimated_hours,
      sort_order: resource.sort_order,
    }),
    activate_data: nullable(v.any()),
    interview: v.optional(v.any()),
    concept_ids: v.array(v.string()),
  },
  handler: async (ctx, { resource: r, activate_data, interview, concept_ids }) => {
    assertBatch(concept_ids);
    await requireConcepts(ctx, concept_ids);
    await upsertRow(ctx, 'resources', {
      ...r,
      url: null,
      author: null,
      is_archived: false,
      created_by: null,
      curriculum_source: curriculumSourceFor(null),
    });

    const body = await ctx.db
      .query('resource_bodies')
      .withIndex('by_resource', (q) => q.eq('resource_id', r.id))
      .unique();
    const bodyPatch = { activate_data, ...(interview !== undefined ? { interview } : {}) };
    if (body) await patchRow(ctx, 'resource_bodies', body, bodyPatch);
    else await insertRow(ctx, 'resource_bodies', { resource_id: r.id, ...bodyPatch });

    for (const concept_id of new Set(concept_ids)) {
      const link = await ctx.db
        .query('resource_concepts')
        .withIndex('by_resource', (q) => q.eq('resource_id', r.id).eq('concept_id', concept_id))
        .unique();
      if (!link) await insertRow(ctx, 'resource_concepts', { resource_id: r.id, concept_id, is_prerequisite: false });
      else if (link.is_prerequisite) await patchRow(ctx, 'resource_concepts', link, { is_prerequisite: false });
    }
    await bumpVersion(ctx, r.id);
    return null;
  },
});

const sectionInput = v.object({
  id: section.id,
  concept_id: section.concept_id,
  section_title: section.section_title,
  sort_order: section.sort_order,
  content_markdown: section.content_markdown,
});

/** Sections by id, marked as reviewed by hand (a lesson is written, not segmented). */
export const writeSections = serviceMutation({
  args: { resource_id: v.string(), sections: v.array(sectionInput) },
  handler: async (ctx, { resource_id, sections }) => {
    assertBatch(sections);
    await requireResource(ctx, resource_id);
    await requireConcepts(ctx, sections.map((s) => s.concept_id));
    let added = 0;
    for (const s of sections) {
      const existing = await getRow(ctx, 'resource_sections', s.id);
      // A section that changes lesson leaves the one it was in.
      if (existing && existing.resource_id !== resource_id) {
        await countLessonParts(ctx, existing.resource_id, { sections: -1 });
      }
      if (!existing || existing.resource_id !== resource_id) added++;
      await upsertRow(ctx, 'resource_sections', { ...s, resource_id, manually_reviewed: true });
    }
    await countLessonParts(ctx, resource_id, { sections: added });
    await bumpVersion(ctx, resource_id);
    return sections.length;
  },
});

const quizInput = v.object({
  id: quiz.id,
  section_id: quiz.section_id,
  position_after_heading: quiz.position_after_heading,
  sort_order: quiz.sort_order,
  format: quiz.format,
  question_text: quiz.question_text,
  options: quiz.options,
  correct_answer: quiz.correct_answer,
  explanation: quiz.explanation,
  justification_hint: quiz.justification_hint,
});

/** Inline quizzes by id, active, each in a section of this lesson. */
export const writeQuizzes = serviceMutation({
  args: { resource_id: v.string(), quizzes: v.array(quizInput) },
  handler: async (ctx, { resource_id, quizzes }) => {
    assertBatch(quizzes);
    for (const section_id of new Set(quizzes.map((q) => q.section_id))) await requireSectionOf(ctx, resource_id, section_id);
    for (const q of quizzes) await upsertRow(ctx, 'inline_quizzes', { ...q, resource_id, is_active: true });
    await bumpVersion(ctx, resource_id);
    return quizzes.length;
  },
});

const questionInput = v.object({
  id: question.id,
  concept_id: question.concept_id,
  type: question.type,
  format: question.format,
  question_text: question.question_text,
  expected_answer: question.expected_answer,
  difficulty: question.difficulty,
  resource_section_id: question.resource_section_id,
});

/** Open questions of the question bank by id, active. */
export const writeQuestions = serviceMutation({
  args: { resource_id: v.string(), questions: v.array(questionInput) },
  handler: async (ctx, { resource_id, questions }) => {
    assertBatch(questions);
    await requireConcepts(ctx, questions.map((q) => q.concept_id));
    for (const section_id of new Set(questions.map((q) => q.resource_section_id))) {
      if (section_id !== null) await requireSectionOf(ctx, resource_id, section_id);
    }
    for (const q of questions) await upsertRow(ctx, 'question_bank', { ...q, is_active: true });
    return questions.length;
  },
});

const cardInput = v.object({
  id: card.id,
  concept_id: card.concept_id,
  card_type: card.card_type,
  front_content: card.front_content,
  back_content: card.back_content,
  difficulty: card.difficulty,
});

/** Concept cards by id, active. Review progress keys on the id, so it survives. */
export const writeCards = serviceMutation({
  args: { cards: v.array(cardInput) },
  handler: async (ctx, { cards }) => {
    assertBatch(cards);
    await requireConcepts(ctx, cards.map((c) => c.concept_id));
    for (const c of cards) await upsertRow(ctx, 'concept_cards', { ...c, is_active: true });
    return cards.length;
  },
});

const drillInput = v.object({
  slug: drill.slug,
  priority: drill.priority,
  title: drill.title,
  text_en: drill.text_en,
  text_es: drill.text_es,
  audio_path: drill.audio_path,
  concept_id: drill.concept_id,
  segments: drill.segments,
});

/** Drills by (lesson, slug): the key the lesson file gives them. */
export const writeDrills = serviceMutation({
  args: { resource_id: v.string(), drills: v.array(drillInput) },
  handler: async (ctx, { resource_id, drills }) => {
    assertBatch(drills);
    await requireResource(ctx, resource_id);
    await requireConcepts(ctx, drills.map((d) => d.concept_id));
    let added = 0;
    for (const d of drills) {
      const existing = await ctx.db
        .query('lesson_drills')
        .withIndex('by_resource_slug', (q) => q.eq('resource_id', resource_id).eq('slug', d.slug))
        .unique();
      if (existing) await patchRow(ctx, 'lesson_drills', existing, { ...d, updated_at: nowIso() });
      else {
        await insertRow(ctx, 'lesson_drills', { ...d, resource_id });
        added++;
      }
    }
    await countLessonParts(ctx, resource_id, { drills: added });
    await bumpVersion(ctx, resource_id);
    return drills.length;
  },
});

// ---------------------------------------------------------------------------
// What the lesson no longer has
// ---------------------------------------------------------------------------

/**
 * Deactivate the active rows of a scope the lesson no longer has: quizzes of
 * these sections, or questions or cards of these concepts. Review progress
 * on a deactivated card stays. Returns how many were deactivated.
 */
export const deactivateMissing = serviceMutation({
  args: {
    resource_id: v.string(),
    kind: v.union(v.literal('quizzes'), v.literal('questions'), v.literal('cards')),
    scope: v.array(v.string()),
    keep: v.array(v.string()),
  },
  handler: async (ctx, { resource_id, kind, scope, keep }) => {
    assertBatch(scope);
    const keepSet = new Set(keep);
    let count = 0;
    for (const key of new Set(scope)) {
      const rows =
        kind === 'quizzes'
          ? await ctx.db
              .query('inline_quizzes')
              .withIndex('by_section_sort', (q) => q.eq('section_id', key))
              .collect()
          : kind === 'questions'
            ? await ctx.db
                .query('question_bank')
                .withIndex('by_concept_active', (q) => q.eq('concept_id', key).eq('is_active', true))
                .collect()
            : await ctx.db
                .query('concept_cards')
                .withIndex('by_concept_active', (q) => q.eq('concept_id', key).eq('is_active', true))
                .collect();
      for (const row of rows) {
        if (row.is_active !== true || keepSet.has(row.id)) continue;
        if (kind === 'quizzes') await patchRow(ctx, 'inline_quizzes', row as Doc<'inline_quizzes'>, { is_active: false });
        else if (kind === 'questions') await patchRow(ctx, 'question_bank', row as Doc<'question_bank'>, { is_active: false });
        else await patchRow(ctx, 'concept_cards', row as Doc<'concept_cards'>, { is_active: false });
        count++;
      }
    }
    if (count > 0 && kind === 'quizzes') await bumpVersion(ctx, resource_id);
    return count;
  },
});

/**
 * A section and what Postgres deleted with it (ON DELETE CASCADE), the
 * questions detached from it and the learners' rows of it
 * (convex/model/content.ts). As in Postgres, a section with a voice session
 * that an evaluation refers to is not deleted: the write fails.
 */
async function deleteSection(ctx: Ctx, doc: Doc<'resource_sections'>): Promise<void> {
  if (await sectionHeldByEvaluation(ctx, doc.id)) {
    fail('invalid', `section ${doc.id} has a voice session an evaluation refers to`);
  }
  const questions = await ctx.db
    .query('question_bank')
    .withIndex('by_section', (q) => q.eq('resource_section_id', doc.id))
    .collect();
  for (const q of questions) await patchRow(ctx, 'question_bank', q, { resource_section_id: null });

  const quizzes = await ctx.db
    .query('inline_quizzes')
    .withIndex('by_section_sort', (q) => q.eq('section_id', doc.id))
    .collect();
  for (const quizDoc of quizzes) {
    const translations = await ctx.db
      .query('quiz_translations')
      .withIndex('by_quiz_language', (q) => q.eq('quiz_id', quizDoc.id))
      .collect();
    for (const t of translations) await deleteRow(ctx, t);
    await deleteRow(ctx, quizDoc);
  }
  const segments = await ctx.db
    .query('video_segments')
    .withIndex('by_section_sort', (q) => q.eq('section_id', doc.id))
    .collect();
  for (const s of segments) await deleteRow(ctx, s);
  const translations = await ctx.db
    .query('section_translations')
    .withIndex('by_section_language', (q) => q.eq('section_id', doc.id))
    .collect();
  for (const t of translations) await deleteRow(ctx, t);
  await releaseSectionLearnerRows(ctx, doc.id);
  await deleteRow(ctx, doc);
}

/**
 * Delete the sections (by id) or drills (by slug) of a lesson that are not in
 * `keep`. Returns how many were deleted.
 */
export const deleteMissing = serviceMutation({
  args: {
    resource_id: v.string(),
    kind: v.union(v.literal('sections'), v.literal('drills')),
    keep: v.array(v.string()),
  },
  handler: async (ctx, { resource_id, kind, keep }) => {
    const keepSet = new Set(keep);
    let count = 0;
    if (kind === 'sections') {
      const rows = await ctx.db
        .query('resource_sections')
        .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
        .collect();
      for (const row of rows) {
        if (keepSet.has(row.id)) continue;
        await deleteSection(ctx, row);
        count++;
      }
    } else {
      const rows = await ctx.db
        .query('lesson_drills')
        .withIndex('by_resource_slug', (q) => q.eq('resource_id', resource_id))
        .collect();
      for (const row of rows) {
        if (keepSet.has(row.slug)) continue;
        await deleteRow(ctx, row);
        count++;
      }
    }
    await countLessonParts(ctx, resource_id, kind === 'sections' ? { sections: -count } : { drills: -count });
    if (count > 0) await bumpVersion(ctx, resource_id);
    return count;
  },
});

// ---------------------------------------------------------------------------
// The owner
// ---------------------------------------------------------------------------

/**
 * Put a lesson in the owner's review deck: every concept below level 1 goes
 * to 1 (never lowered, with its mastery_history entry), and the cards are
 * enrolled (one already enrolled is left as it is). The seed chose the cards
 * (`selectCardsToEnroll`). Returns what changed.
 */
export const enrollOwner = serviceMutation({
  args: {
    user_id: v.string(),
    resource_id: v.string(),
    concept_ids: v.array(v.string()),
    card_ids: v.array(v.string()),
  },
  handler: async (ctx, { user_id, resource_id, concept_ids, card_ids }) => {
    assertBatch(concept_ids);
    assertBatch(card_ids);
    await requireRow(ctx, 'user_profiles', user_id);
    let raised = 0;
    for (const concept_id of new Set(concept_ids)) {
      await requireRow(ctx, 'concepts', concept_id);
      const progress = await conceptProgressOf(ctx, user_id, concept_id);
      if (progress && Number(progress.level) >= 1) continue;
      await setConceptLevel(ctx, user_id, concept_id, '1', { type: 'manual', id: resource_id });
      raised++;
    }
    for (const card_id of new Set(card_ids)) await requireRow(ctx, 'concept_cards', card_id);
    const enrolled = await enrollCards(ctx, user_id, card_ids);
    return { raised, enrolled };
  },
});

// ---------------------------------------------------------------------------
// Curated card packs (scripts/seed-concept-cards.ts, seed-unlocked-concepts.ts)
// ---------------------------------------------------------------------------

/** Insert cards with a new id each, as the curated packs always did. */
export const insertCards = serviceMutation({
  args: {
    cards: v.array(
      v.object({
        concept_id: card.concept_id,
        card_type: card.card_type,
        front_content: card.front_content,
        back_content: card.back_content,
        difficulty: card.difficulty,
        related_concept_id: v.optional(card.related_concept_id),
      }),
    ),
  },
  handler: async (ctx, { cards }) => {
    assertBatch(cards);
    await requireConcepts(ctx, cards.flatMap((c) => [c.concept_id, c.related_concept_id ?? null]));
    for (const c of cards) await insertRow(ctx, 'concept_cards', { ...c, related_concept_id: c.related_concept_id ?? null });
    return cards.length;
  },
});

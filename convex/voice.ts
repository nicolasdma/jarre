/**
 * The "voice" domain (plan 5.3, front E): voice sessions, their transcripts,
 * the close and the digest that follows it, and what the tutor reads to open.
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md):
 *   voice_sessions     family A: read by an index that starts with `user_id` =
 *                      ctx.user.id (or `ownRow` by id), inserted with
 *                      `ownInsert`, changed after `ownRow`. No delete function:
 *                      there was no DELETE policy.
 *   voice_transcripts  family B: read and inserted only under a session of the
 *                      user (`ownsParent`). No update or delete function.
 *   voice_daily        family F: written only by convex/model/usage.ts, here on
 *                      the first close of a session.
 *
 * The paths that ran on the admin client keep running as the server (plan
 * 3.4): the transcript ingest and the close (Next verifies the session's write
 * token), and the digest (it runs after the response, and writes
 * learner_evidence, which only the server may write). Each takes `user_id` and
 * refuses a session that is not that user's, the check `.eq('user_id', …)` did.
 *
 * What other tables these functions read, each under its own rule: content
 * (family C: any signed-in user), `resources` (family D: `canReadResource`),
 * `user_resources`, `concept_progress`, `consumption_log`,
 * `learner_concept_memory`, `learner_evidence` (own rows only).
 */

import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { canReadResource, ownInsert, ownRow, ownsParent } from './lib/access';
import { fail } from './lib/errors';
import { serviceMutation, serviceQuery, userMutation, userQuery } from './lib/functions';
import { getRow, insertRow, nowIso, patchRow, toRow } from './lib/rows';
import { conceptProgressOf, setConceptLevel } from './model/mastery';
import { recordVoiceSeconds } from './model/usage';
import { awardedSince, awardXp } from './model/xp';
import { masteryLevel, nullable } from './tables/validators';
import { allMemoryOf, lessonEvidenceOf, memoryRowsOf, mergeMemory } from './tutorMemory';
import { XP_REWARDS } from '../src/lib/constants';
import { canReadConcept } from './model/concepts';
import { assertFew } from './lib/limits';

type ReadCtx = Pick<QueryCtx, 'db'>;
type WriteCtx = Pick<MutationCtx, 'db'>;
type Session = Doc<'voice_sessions'>;

/** What one scoring may add to a concept's memory: a model's list, trimmed. */
const MAX_MEMORY_ITEMS = 20;
/** One ingest request carries at most this many transcript rows. */
export const MAX_TRANSCRIPT_ROWS = 100;
/** A session with nothing new for this long is over (the tab was closed or crashed). */
export const STALE_SESSION_MS = 15 * 60 * 1000;
/** A pending digest younger than this belongs to the close that just set it. */
const PENDING_GRACE_MS = 30 * 1000;
/** A digest `running` for this long died with its function. */
const RUNNING_STALE_MS = 5 * 60 * 1000;
/** How many open sessions and unfinished digests one recovery looks at. */
const RECOVER_OPEN_SESSIONS = 20;
const RECOVER_DIGESTS = 10;
const RECENT_ACTIVITY = 10;

const sessionType = v.union(
  v.literal('teaching'),
  v.literal('evaluation'),
  v.literal('practice'),
  v.literal('exploration'),
  v.literal('freeform'),
  v.literal('debate'),
);

// ============================================================================
// Shared reads
// ============================================================================

/** The session with this id if it is this user's, or null (someone else's does not exist). */
async function sessionOf(ctx: ReadCtx, session_id: string, user_id: string): Promise<Session | null> {
  const session = await getRow(ctx, 'voice_sessions', session_id);
  return session && session.user_id === user_id ? session : null;
}

/** The server's view of a user's session, or `not_found`. */
async function requireSessionOf(ctx: ReadCtx, session_id: string, user_id: string): Promise<Session> {
  const session = await sessionOf(ctx, session_id, user_id);
  if (!session) fail('not_found', `voice session ${session_id}`);
  return session;
}

/**
 * A session's transcript in the order every reader has always used: by
 * `timestamp`. Two rows with the same timestamp follow their `client_seq`
 * (Postgres left that tie undefined), then the order they were stored in.
 */
async function transcriptOf(ctx: ReadCtx, session_id: string): Promise<Doc<'voice_transcripts'>[]> {
  const rows = await ctx.db
    .query('voice_transcripts')
    .withIndex('by_session_time', (q) => q.eq('session_id', session_id))
    .collect();
  return rows.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp < b.timestamp ? -1 : 1;
    if (a.client_seq !== null && b.client_seq !== null && a.client_seq !== b.client_seq) {
      return a.client_seq - b.client_seq;
    }
    return a._creationTime - b._creationTime;
  });
}

const turn = ({ role, text, timestamp }: Doc<'voice_transcripts'>) => ({ role, text, timestamp });

// ============================================================================
// Start
// ============================================================================

/**
 * Open a voice session for the signed-in user. The references must exist, as
 * the foreign keys required; a user resource must also be the user's.
 */
export const start = userMutation({
  args: {
    session_type: sessionType,
    section_id: nullable(v.string()),
    resource_id: nullable(v.string()),
    user_resource_id: nullable(v.string()),
  },
  handler: async (ctx, { session_type, section_id, resource_id, user_resource_id }) => {
    // A section or resource of someone else's private course does not exist for this user: a
    // session on it would hand its concepts to scoringInput.
    if (section_id !== null) {
      const section = await getRow(ctx, 'resource_sections', section_id);
      const owner = section ? await getRow(ctx, 'resources', section.resource_id) : null;
      if (!section || !owner || !canReadResource(owner, ctx.user)) fail('invalid', 'section_id does not exist');
    }
    if (resource_id !== null) {
      const resource = await getRow(ctx, 'resources', resource_id);
      if (!resource || !canReadResource(resource, ctx.user)) fail('invalid', 'resource_id does not exist');
    }
    if (user_resource_id !== null) {
      const userResource = await getRow(ctx, 'user_resources', user_resource_id);
      if (!userResource || userResource.user_id !== ctx.user.id) fail('invalid', 'user_resource_id does not exist');
    }
    const session = await ownInsert(ctx, 'voice_sessions', ctx.user, {
      session_type,
      section_id,
      resource_id,
      user_resource_id,
    });
    return { id: session.id };
  },
});

// ============================================================================
// Reading sessions and transcripts
// ============================================================================

/** One session of the signed-in user, or null if it does not exist or is someone else's. */
export const session = userQuery({
  args: { session_id: v.string() },
  handler: async (ctx, { session_id }) => {
    const stored = await sessionOf(ctx, session_id, ctx.user.id);
    return stored ? toRow(stored) : null;
  },
});

/**
 * A page of a session's transcript, oldest first (by `timestamp`). `cursor` is
 * null for the first page; the answer's `cursor` is null after the last one.
 */
export const transcript = userQuery({
  args: { session_id: v.string(), cursor: nullable(v.string()), limit: v.number() },
  handler: async (ctx, { session_id, cursor, limit }) => {
    await ownsParent(ctx, 'voice_sessions', session_id, ctx.user);
    const page = await ctx.db
      .query('voice_transcripts')
      .withIndex('by_session_time', (q) => q.eq('session_id', session_id))
      .paginate({ cursor, numItems: Math.max(1, Math.min(Math.floor(limit), 500)) });
    return { rows: page.page.map(toRow), cursor: page.isDone ? null : page.continueCursor };
  },
});

// ============================================================================
// What the tutor opens with
// ============================================================================

/** The newest stored summary among the user's closed sessions of these sections. */
async function latestSummary(ctx: ReadCtx, user_id: string, section_ids: readonly string[]): Promise<string | null> {
  let newest: Session | null = null;
  for (const section_id of new Set(section_ids)) {
    const candidate = await ctx.db
      .query('voice_sessions')
      .withIndex('by_user_section', (q) => q.eq('user_id', user_id).eq('section_id', section_id))
      .order('desc')
      .filter((q) => q.and(q.neq(q.field('ended_at'), null), q.neq(q.field('cached_summary'), null)))
      .first();
    if (candidate && (!newest || candidate.started_at > newest.started_at)) newest = candidate;
  }
  return newest?.cached_summary ?? null;
}

/** Whether the section belongs to a lesson with drills (hand-written lessons practice English). */
async function sectionPracticesEnglish(ctx: ReadCtx, section_id: string): Promise<boolean> {
  if (!section_id) return false;
  const section = await getRow(ctx, 'resource_sections', section_id);
  if (!section) return false;
  const drill = await ctx.db
    .query('lesson_drills')
    .withIndex('by_resource_slug', (q) => q.eq('resource_id', section.resource_id))
    .first();
  return drill !== null;
}

/**
 * Everything the tutor of a lesson section opens with, in one read: the last
 * summary, the learner's memory of the concepts asked for, whether the lesson
 * practices English, and the learner's evidence for the lesson.
 *
 * The memory is per lesson, not per section: with `resource_id`, the summary is
 * the newest of any section of that lesson and `lesson_memory` is set, unless
 * `section_id` names a section of another lesson (then both fall back to the
 * section alone, and there is no lesson memory).
 */
export const sectionContext = userQuery({
  args: { section_id: v.string(), resource_id: nullable(v.string()), concept_ids: v.array(v.string()) },
  handler: async (ctx, { section_id, resource_id, concept_ids }) => {
    assertFew(concept_ids, 'concept ids');
    let lessonSectionIds: string[] | null = null;
    if (resource_id) {
      const sections = await ctx.db
        .query('resource_sections')
        .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
        .collect();
      lessonSectionIds = sections.map((s) => s.id);
      if (section_id && !lessonSectionIds.includes(section_id)) lessonSectionIds = null;
    }
    return {
      summary: await latestSummary(ctx, ctx.user.id, lessonSectionIds?.length ? lessonSectionIds : [section_id]),
      memory: (await memoryRowsOf(ctx, ctx.user.id, concept_ids)).map(toRow),
      practices_english: await sectionPracticesEnglish(ctx, section_id),
      lesson_memory: lessonSectionIds && resource_id ? await lessonEvidenceOf(ctx, ctx.user.id, resource_id) : null,
    };
  },
});

/**
 * What the tutor of one of the user's own resources opens with: the resource,
 * its links to concepts with each concept's name, definition and the user's
 * level, and the memory of the concepts asked for. A resource that does not
 * exist or is someone else's is null with no links.
 */
export const explorationContext = userQuery({
  args: { user_resource_id: v.string(), concept_ids: v.array(v.string()) },
  handler: async (ctx, { user_resource_id, concept_ids }) => {
    assertFew(concept_ids, 'concept ids');
    const stored = await getRow(ctx, 'user_resources', user_resource_id);
    const own = stored && stored.user_id === ctx.user.id ? stored : null;
    const links = own
      ? await ctx.db
          .query('user_resource_concepts')
          .withIndex('by_user_resource', (q) => q.eq('user_resource_id', user_resource_id))
          .collect()
      : [];
    const concepts: { id: string; name: string; definition: string; level: Doc<'concept_progress'>['level'] }[] = [];
    for (const concept_id of new Set(links.map((l) => l.concept_id))) {
      const concept = await getRow(ctx, 'concepts', concept_id);
      if (!concept) continue;
      const progress = await progressOf(ctx, ctx.user.id, concept_id);
      concepts.push({
        id: concept.id,
        name: concept.name,
        definition: concept.canonical_definition,
        level: progress?.level ?? '0',
      });
    }
    return {
      resource: own
        ? { title: own.title, type: own.type, summary: own.summary, user_notes: own.user_notes }
        : null,
      links: links.map((l) => ({
        extracted_concept_name: l.extracted_concept_name,
        relationship: l.relationship,
        relevance_score: l.relevance_score,
        explanation: l.explanation,
        concept_id: l.concept_id,
      })),
      concepts,
      memory: (await memoryRowsOf(ctx, ctx.user.id, concept_ids)).map(toRow),
    };
  },
});

function progressOf(ctx: ReadCtx, user_id: string, concept_id: string) {
  return ctx.db
    .query('concept_progress')
    .withIndex('by_user_concept', (q) => q.eq('user_id', user_id).eq('concept_id', concept_id))
    .unique();
}

/**
 * What a free conversation opens with: the user's level of every concept they
 * touched, their last activity, all their concept memory, and the names of
 * the concepts and resources those mention.
 */
export const freeformContext = userQuery({
  args: {},
  handler: async (ctx) => {
    const user_id = ctx.user.id;
    const progress = await ctx.db
      .query('concept_progress')
      .withIndex('by_user_concept', (q) => q.eq('user_id', user_id))
      .collect();
    const activity = await ctx.db
      .query('consumption_log')
      .withIndex('by_user_created', (q) => q.eq('user_id', user_id))
      .order('desc')
      .take(RECENT_ACTIVITY);
    const memory = await allMemoryOf(ctx, user_id);

    const conceptIds = new Set<string>(progress.map((p) => p.concept_id));
    for (const entry of activity) for (const id of entry.concepts_touched ?? []) conceptIds.add(id);
    const concepts: { id: string; name: string; phase: string }[] = [];
    for (const id of conceptIds) {
      const concept = await getRow(ctx, 'concepts', id);
      if (concept) concepts.push({ id: concept.id, name: concept.name, phase: concept.phase });
    }

    const resources: { id: string; title: string }[] = [];
    for (const id of new Set(activity.map((e) => e.resource_id).filter((r): r is string => !!r))) {
      const resource = await getRow(ctx, 'resources', id);
      if (resource && canReadResource(resource, ctx.user)) resources.push({ id: resource.id, title: resource.title });
    }
    const user_resources: { id: string; title: string; type: string }[] = [];
    for (const id of new Set(activity.map((e) => e.user_resource_id).filter((r): r is string => !!r))) {
      const resource = await getRow(ctx, 'user_resources', id);
      if (resource && resource.user_id === user_id) {
        user_resources.push({ id: resource.id, title: resource.title, type: resource.type });
      }
    }

    return {
      progress: progress.map((p) => ({ concept_id: p.concept_id, level: p.level })),
      activity: activity.map(toRow),
      memory: memory.map(toRow),
      concepts,
      resources,
      user_resources,
    };
  },
});

// ============================================================================
// Practice and scoring
// ============================================================================

/**
 * The stored result of the user's last practice of a resource, or null. "Last"
 * is by `ended_at`, newest first, with a session still open before the closed
 * ones: the order Postgres gave (`ORDER BY ended_at DESC` puts NULL first).
 */
export const practiceResult = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => {
    const practices = (ended: 'open' | 'closed') =>
      ctx.db
        .query('voice_sessions')
        .withIndex('by_user_resource_type', (q) => {
          const base = q.eq('user_id', ctx.user.id).eq('resource_id', resource_id).eq('session_type', 'practice');
          return ended === 'open' ? base.eq('ended_at', null) : base.gt('ended_at', null);
        })
        .order('desc')
        .filter((q) => q.neq(q.field('practice_result'), null))
        .first();
    const found = (await practices('open')) ?? (await practices('closed'));
    return found ? { practice_result: found.practice_result, ended_at: found.ended_at } : null;
  },
});

/** Store the result of a practice on its session. */
export const setPracticeResult = userMutation({
  args: { session_id: v.string(), practice_result: v.any() },
  handler: async (ctx, { session_id, practice_result }) => {
    const stored = await ownRow(ctx, 'voice_sessions', session_id, ctx.user);
    await patchRow(ctx, 'voice_sessions', stored, { practice_result });
    return null;
  },
});

/**
 * Keep the written report of an interview mock with the reading it was made
 * from (POST /api/interview/report). Only on a session of the signed-in user.
 */
export const saveInterviewReport = userMutation({
  args: {
    session_id: v.string(),
    resource_id: v.string(),
    style: v.string(),
    persona_id: v.string(),
    depth: v.number(),
    prompt_version: v.string(),
    model: v.string(),
    reading: v.any(),
    report: v.any(),
  },
  handler: async (ctx, args) => {
    await ownsParent(ctx, 'voice_sessions', args.session_id, ctx.user);
    const row = await ownInsert(ctx, 'interview_reports', ctx.user, args);
    return { id: row.id };
  },
});

/**
 * What scoring a voice session reads, in one round: the session (null if it
 * does not exist or is someone else's), its transcript in order, and either
 * the concepts its resource teaches (no `concept_id`) or one concept with the
 * user's level of it (`concept_id`: a teach session).
 *
 * The resource's concepts come in the order they were stored, the order the
 * scoring answers are matched against.
 */
export const scoringInput = userQuery({
  args: { session_id: v.string(), concept_id: v.optional(v.string()) },
  handler: async (ctx, { session_id, concept_id }) => {
    const stored = await sessionOf(ctx, session_id, ctx.user.id);
    if (!stored) return { session: null, transcripts: [], concepts: [], concept: null, level: null };

    const concepts: { id: string; name: string; definition: string }[] = [];
    if (concept_id === undefined && stored.resource_id) {
      const resource_id = stored.resource_id;
      const links = await ctx.db
        .query('resource_concepts')
        .withIndex('by_resource', (q) => q.eq('resource_id', resource_id))
        .collect();
      links.sort((a, b) => a._creationTime - b._creationTime);
      for (const link of links) {
        if (link.is_prerequisite) continue;
        const concept = await getRow(ctx, 'concepts', link.concept_id);
        if (concept) concepts.push({ id: concept.id, name: concept.name, definition: concept.canonical_definition });
      }
    }

    const found = concept_id === undefined ? null : await getRow(ctx, 'concepts', concept_id);
    const concept = found && canReadConcept(found, ctx.user.id) ? found : null;
    const level = concept_id === undefined ? null : ((await progressOf(ctx, ctx.user.id, concept_id))?.level ?? '0');

    return {
      session: {
        id: stored.id,
        resource_id: stored.resource_id,
        session_type: stored.session_type,
        duration_seconds: stored.duration_seconds,
      },
      transcripts: (await transcriptOf(ctx, session_id)).map(turn),
      concepts,
      concept: concept ? { id: concept.id, name: concept.name, definition: concept.canonical_definition } : null,
      level,
    };
  },
});

/** A teach session is scored only with at least this many turns of the learner (the route's MIN_USER_TURNS). */
export const MIN_TEACH_USER_TURNS = 3;

/**
 * Everything a scored teach session writes, all or nothing: the mastery
 * advance (with its history entry and its XP) when the score earned one, what
 * the scoring found for the learner's memory, and the XP of the session.
 * Returns the last XP award, which includes the earlier one.
 *
 * The server decides what it can: a teach session only ever moves a concept
 * from 3 to 4 (src/lib/mastery.ts `computeNewLevelFromTeaching`), so
 * `advance_to` is '4' or null, and it applies only when the stored level is
 * 3; the session must be the user's and hold at least MIN_TEACH_USER_TURNS
 * turns of the learner; the amounts are XP_REWARDS constants, and the
 * session's XP is paid once per session (scoring it again pays nothing). What
 * it cannot check is the score itself, which comes from a model call in Next:
 * a user calling this directly can claim the 3→4 step for a concept at 3.
 */
export const saveTeachResult = userMutation({
  args: {
    session_id: v.string(),
    concept_id: v.string(),
    advance_to: nullable(masteryLevel),
    memory: nullable(v.object({ misconceptions: v.array(v.string()), strengths: v.array(v.string()) })),
  },
  handler: async (ctx, { session_id, concept_id, advance_to, memory }) => {
    const user_id = ctx.user.id;
    await ownRow(ctx, 'voice_sessions', session_id, ctx.user);
    if (!(await getRow(ctx, 'concepts', concept_id))) fail('not_found', `concept ${concept_id}`);
    if (advance_to !== null && advance_to !== '4') fail('invalid', 'a teach session only advances a concept to level 4');
    const learnerTurns = (
      await ctx.db
        .query('voice_transcripts')
        .withIndex('by_session_time', (q) => q.eq('session_id', session_id))
        .filter((q) => q.eq(q.field('role'), 'user'))
        .take(MIN_TEACH_USER_TURNS)
    ).length;
    if (learnerTurns < MIN_TEACH_USER_TURNS) fail('invalid', `a teach session needs ${MIN_TEACH_USER_TURNS} turns of the learner`);

    let advanced = false;
    if (advance_to !== null) {
      const current = (await conceptProgressOf(ctx, user_id, concept_id))?.level ?? '0';
      if (current === '3') {
        await setConceptLevel(
          ctx,
          user_id,
          concept_id,
          advance_to,
          { type: 'teach_session', id: session_id },
          { last_evaluated_at: nowIso() },
        );
        await awardXp(ctx, user_id, XP_REWARDS.MASTERY_ADVANCE, 'mastery_advance', concept_id);
        advanced = true;
      }
    }
    if (memory) {
      await mergeMemory(ctx, user_id, {
        concept_id,
        misconceptions: memory.misconceptions.slice(0, MAX_MEMORY_ITEMS),
        strengths: memory.strengths.slice(0, MAX_MEMORY_ITEMS),
        escalation_level: 'teach',
      });
    }
    const xp = (await awardedSince(ctx, user_id, 'teach_session_complete', session_id))
      ? null
      : await awardXp(ctx, user_id, XP_REWARDS.VOICE_EVAL_COMPLETE, 'teach_session_complete', session_id);
    return { advanced, xp };
  },
});

// ============================================================================
// Transcript ingest (server, after verifying the session's write token)
// ============================================================================

const transcriptInput = v.object({
  role: v.union(v.literal('user'), v.literal('model')),
  text: v.string(),
  timestamp: v.string(),
  client_turn_id: v.string(),
  client_seq: nullable(v.number()),
});

/**
 * Store a batch of transcript rows once each: a row whose `client_turn_id`
 * this session already has is skipped, also inside the batch (the first
 * wins), so a retried batch stores nothing new. The session's
 * `last_activity_at` moves in the same transaction. Returns how many rows
 * were new.
 */
export const appendTranscript = serviceMutation({
  args: { session_id: v.string(), user_id: v.string(), rows: v.array(transcriptInput) },
  handler: async (ctx, { session_id, user_id, rows }) => {
    if (rows.length > MAX_TRANSCRIPT_ROWS) fail('invalid', `more than ${MAX_TRANSCRIPT_ROWS} transcript rows`);
    const stored = await requireSessionOf(ctx, session_id, user_id);
    const seen = new Set<string>();
    let fresh = 0;
    for (const row of rows) {
      if (seen.has(row.client_turn_id)) continue;
      seen.add(row.client_turn_id);
      const existing = await ctx.db
        .query('voice_transcripts')
        .withIndex('by_session_turn', (q) => q.eq('session_id', session_id).eq('client_turn_id', row.client_turn_id))
        .first();
      if (existing) continue;
      await insertRow(ctx, 'voice_transcripts', { session_id, ...row });
      fresh++;
    }
    await patchRow(ctx, 'voice_sessions', stored, { last_activity_at: nowIso() });
    return { stored: fresh };
  },
});

// ============================================================================
// Close and digest (server)
// ============================================================================

/**
 * Close a session. Idempotent: an `ended_at` already set is kept, and the
 * seconds are added to the user's day (`voice_daily`) only by the close that
 * set it. A session with conversation (and not an exploration) gets its digest
 * marked `pending`, unless one is already running or done: `end` can arrive
 * twice. Returns whether there is a digest to run now.
 */
async function closeSession(
  ctx: WriteCtx,
  stored: Session,
  options: { ended_at?: string; diag?: unknown },
): Promise<{ digest: boolean }> {
  const turns = await ctx.db
    .query('voice_transcripts')
    .withIndex('by_session_time', (q) => q.eq('session_id', stored.id))
    .collect();
  const now = nowIso();
  const ended_at = stored.ended_at ?? options.ended_at ?? now;
  const duration_seconds = Math.max(0, Math.floor((Date.parse(ended_at) - Date.parse(stored.started_at)) / 1000));
  const wantsDigest = turns.length > 0 && stored.session_type !== 'exploration';
  const digest = wantsDigest && ['none', 'pending', 'failed'].includes(stored.digest_status);

  await patchRow(ctx, 'voice_sessions', stored, {
    ended_at,
    duration_seconds,
    turn_count: turns.length,
    ...(options.diag ? { client_diag: options.diag } : {}),
    ...(digest ? { digest_status: 'pending', digest_updated_at: now } : {}),
  });
  if (stored.ended_at === null) await recordVoiceSeconds(ctx, stored.user_id, stored.started_at, duration_seconds);
  return { digest };
}

/** Close a user's session: ended_at, duration, turn count, the client's diagnostics. */
export const finalize = serviceMutation({
  args: {
    session_id: v.string(),
    user_id: v.string(),
    /** When it ended; now by default. A stale session ends at its last activity. */
    ended_at: v.optional(v.string()),
    diag: v.optional(v.any()),
  },
  handler: async (ctx, { session_id, user_id, ended_at, diag }) => {
    const stored = await requireSessionOf(ctx, session_id, user_id);
    return await closeSession(ctx, stored, { ended_at, diag });
  },
});

/**
 * Claim a pending digest so two runners never do it twice: it becomes
 * `running` with one more attempt. Null when there is nothing to claim.
 */
export const claimDigest = serviceMutation({
  args: { session_id: v.string(), user_id: v.string() },
  handler: async (ctx, { session_id, user_id }) => {
    const stored = await requireSessionOf(ctx, session_id, user_id);
    if (stored.digest_status !== 'pending') return null;
    const attempts = stored.digest_attempts + 1;
    await patchRow(ctx, 'voice_sessions', stored, {
      digest_status: 'running',
      digest_attempts: attempts,
      digest_updated_at: nowIso(),
    });
    return { attempts };
  },
});

/**
 * What a digest reads: the session, its transcript in order, its section's
 * title and lesson, and (for a teaching session of a lesson) the lesson's
 * sections in order, which the evidence step numbers.
 */
export const digestInput = serviceQuery({
  args: { session_id: v.string(), user_id: v.string() },
  handler: async (ctx, { session_id, user_id }) => {
    const stored = await requireSessionOf(ctx, session_id, user_id);
    const section = stored.section_id ? await getRow(ctx, 'resource_sections', stored.section_id) : null;
    const resource_id = stored.resource_id ?? section?.resource_id ?? null;
    const lessonSections =
      stored.session_type === 'teaching' && resource_id
        ? await ctx.db
            .query('resource_sections')
            .withIndex('by_resource_sort', (q) => q.eq('resource_id', resource_id))
            .collect()
        : [];
    return {
      session: {
        section_id: stored.section_id,
        resource_id: stored.resource_id,
        session_type: stored.session_type,
        started_at: stored.started_at,
      },
      section: section ? { section_title: section.section_title, resource_id: section.resource_id } : null,
      lesson_sections: lessonSections.map((s) => ({ id: s.id, concept_id: s.concept_id, section_title: s.section_title })),
      transcripts: (await transcriptOf(ctx, session_id)).map(({ role, text, timestamp, client_seq }) => ({
        role,
        text,
        timestamp,
        client_seq,
      })),
    };
  },
});

/** Limits of a session's trace row: a Convex document holds 1 MiB. */
export const TRACE_INSTRUCTION_MAX = 200_000;
export const TRACE_NOTE_MAX = 12_000;
export const TRACE_NOTES_TOTAL_MAX = 500_000;

const traceNote = v.object({ at: v.string(), kind: v.string(), text: v.string() });

/**
 * Keep what a session ran with and what the page told the model, as text
 * (voice_session_traces): the first call creates the session's row, the next
 * ones fill what they bring and append their notes. A note that does not fit
 * is counted, not stored. On the session of the verified user only.
 */
export const saveTrace = serviceMutation({
  args: {
    session_id: v.string(),
    user_id: v.string(),
    setup: v.optional(v.any()),
    instruction: v.optional(v.string()),
    instruction_hash: v.optional(v.string()),
    notes: v.optional(v.array(traceNote)),
  },
  handler: async (ctx, { session_id, user_id, setup, instruction, instruction_hash, notes }) => {
    await requireSessionOf(ctx, session_id, user_id);
    if (instruction !== undefined && instruction.length > TRACE_INSTRUCTION_MAX) fail('invalid', 'instruction too long');
    const existing = await ctx.db
      .query('voice_session_traces')
      .withIndex('by_session', (q) => q.eq('session_id', session_id))
      .first();
    const kept = (existing?.notes ?? []) as { at: string; kind: string; text: string }[];
    let size = kept.reduce((n, note) => n + note.text.length, 0);
    let dropped = existing?.notes_dropped ?? 0;
    const next = [...kept];
    for (const note of notes ?? []) {
      const text = note.text.slice(0, TRACE_NOTE_MAX);
      if (size + text.length > TRACE_NOTES_TOTAL_MAX) {
        dropped += 1;
        continue;
      }
      size += text.length;
      next.push({ at: note.at, kind: note.kind.slice(0, 40), text });
    }
    const patch = {
      ...(setup === undefined ? {} : { setup }),
      ...(instruction === undefined ? {} : { instruction }),
      ...(instruction_hash === undefined ? {} : { instruction_hash }),
      notes: next,
      notes_dropped: dropped,
      updated_at: nowIso(),
    };
    if (existing) await patchRow(ctx, 'voice_session_traces', existing, patch);
    else await insertRow(ctx, 'voice_session_traces', { session_id, user_id, ...patch });
    return { notes: next.length, dropped };
  },
});

/**
 * One session whole, for the owner's command line (scripts/print-voice-session.ts
 * and src/lib/voice/session-trace.ts): the row with what the client saw
 * (`client_diag`), the transcript in order, what it ran with and was told
 * (`voice_session_traces`) and, for an interview mock, its reports with their
 * readings. Service only: it reads by id, for no user.
 */
export const sessionTrace = serviceQuery({
  args: { session_id: v.string() },
  handler: async (ctx, { session_id }) => {
    const stored = await getRow(ctx, 'voice_sessions', session_id);
    if (!stored) fail('not_found', `voice session ${session_id}`);
    const reports = await ctx.db
      .query('interview_reports')
      .withIndex('by_session', (q) => q.eq('session_id', session_id))
      .collect();
    const trace = await ctx.db
      .query('voice_session_traces')
      .withIndex('by_session', (q) => q.eq('session_id', session_id))
      .first();
    return {
      trace: trace
        ? {
            setup: trace.setup as unknown,
            instruction: trace.instruction,
            instruction_hash: trace.instruction_hash,
            notes: trace.notes as { at: string; kind: string; text: string }[],
            notes_dropped: trace.notes_dropped,
          }
        : null,
      session: {
        id: stored.id,
        user_id: stored.user_id,
        session_type: stored.session_type,
        resource_id: stored.resource_id,
        started_at: stored.started_at,
        ended_at: stored.ended_at,
        duration_seconds: stored.duration_seconds,
        turn_count: stored.turn_count,
        client_diag: stored.client_diag as unknown,
      },
      transcripts: (await transcriptOf(ctx, session_id)).map(({ role, text, timestamp, client_seq }) => ({ role, text, timestamp, client_seq })),
      reports: reports.map(({ created_at, style, persona_id, depth, prompt_version, model, reading, report }) => ({
        created_at,
        style,
        persona_id,
        depth,
        prompt_version,
        model,
        reading: reading as unknown,
        report: report as unknown,
      })),
    };
  },
});

/** Store the prose summary of a session, the tutor's memory of it. */
export const saveSummary = serviceMutation({
  args: { session_id: v.string(), user_id: v.string(), summary: v.string() },
  handler: async (ctx, { session_id, user_id, summary }) => {
    const stored = await requireSessionOf(ctx, session_id, user_id);
    await patchRow(ctx, 'voice_sessions', stored, { cached_summary: summary });
    return null;
  },
});

/** How a digest run ended: done, back to pending for a retry, or failed for good. */
export const settleDigest = serviceMutation({
  args: {
    session_id: v.string(),
    user_id: v.string(),
    status: v.union(v.literal('done'), v.literal('pending'), v.literal('failed')),
  },
  handler: async (ctx, { session_id, user_id, status }) => {
    const stored = await requireSessionOf(ctx, session_id, user_id);
    await patchRow(ctx, 'voice_sessions', stored, { digest_status: status, digest_updated_at: nowIso() });
    return null;
  },
});

/**
 * Close the user's sessions that went quiet without an `end` (no activity for
 * STALE_SESSION_MS; each ends at its last activity) and return the sessions
 * whose digest should run now: the ones just closed, the ones pending past
 * the grace, and the ones `running` long enough to be dead, which go back to
 * pending. One transaction.
 */
export const recover = serviceMutation({
  args: { user_id: v.string(), now: v.optional(v.number()) },
  handler: async (ctx, { user_id, now: given }) => {
    const now = given ?? Date.now();
    const closed: string[] = [];
    const digest: string[] = [];

    const open = await ctx.db
      .query('voice_sessions')
      .withIndex('by_user_ended', (q) => q.eq('user_id', user_id).eq('ended_at', null))
      .take(RECOVER_OPEN_SESSIONS);
    for (const stored of open) {
      const last = await ctx.db
        .query('voice_transcripts')
        .withIndex('by_session_time', (q) => q.eq('session_id', stored.id))
        .order('desc')
        .first();
      const lastAt = Math.max(
        Date.parse(stored.started_at),
        stored.last_activity_at ? Date.parse(stored.last_activity_at) : 0,
        last ? Date.parse(last.timestamp) : 0,
      );
      if (now - lastAt < STALE_SESSION_MS) continue;
      const result = await closeSession(ctx, stored, { ended_at: new Date(lastAt).toISOString() });
      closed.push(stored.id);
      if (result.digest) digest.push(stored.id);
    }

    const unfinished: Session[] = [];
    for (const status of ['pending', 'running']) {
      unfinished.push(
        ...(await ctx.db
          .query('voice_sessions')
          .withIndex('by_user_digest', (q) => q.eq('user_id', user_id).eq('digest_status', status))
          .take(RECOVER_DIGESTS)),
      );
    }
    for (const stored of unfinished.slice(0, RECOVER_DIGESTS)) {
      const age = now - (stored.digest_updated_at ? Date.parse(stored.digest_updated_at) : 0);
      if (stored.digest_status === 'pending' && age < PENDING_GRACE_MS) continue;
      if (stored.digest_status === 'running') {
        if (age < RUNNING_STALE_MS) continue;
        // Its function died mid-run: give it back.
        await patchRow(ctx, 'voice_sessions', stored, {
          digest_status: 'pending',
          digest_updated_at: new Date(now).toISOString(),
        });
      }
      if (!digest.includes(stored.id)) digest.push(stored.id);
    }
    return { closed, digest };
  },
});

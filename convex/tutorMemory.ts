/**
 * The "tutorMemory" domain (plan 5.3, front E): what the tutor remembers of
 * the learner. Two tables:
 *
 *   learner_concept_memory  one row per user and concept: misconceptions and
 *                           strengths a scoring found (they accumulate), and
 *                           the state the evidence gives (mastery, last seen,
 *                           questions already asked).
 *   learner_evidence        one row per thing the learner showed in a voice
 *                           session, written by the session digest.
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md):
 *   learner_concept_memory  family A ("Users manage own memory"): read by the
 *                           `user_id` index, written with the session's
 *                           `user_id` only. The digest writes the derived
 *                           state as the server (`replaceSessionEvidence`).
 *   learner_evidence        family F: the user reads own rows (`lessonEvidence`)
 *                           and may erase one (`deleteEvidence`); only the
 *                           server inserts (`replaceSessionEvidence`).
 *
 * The rule that turns evidence into a mastery level is src/lib/tutor/mastery.ts,
 * the same file the browser reads: it runs here, inside the mutation, so the
 * rows and the state they give change together.
 */

import { v, type Infer } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { assertOwner } from './lib/access';
import { fail } from './lib/errors';
import { serviceMutation, userMutation, userQuery } from './lib/functions';
import { deleteRow, getRow, insertRow, nowIso, patchRow, toRow } from './lib/rows';
import { nullable } from './tables/validators';
import { masteryOf } from '../src/lib/tutor/mastery';
import { assertFew, MAX_ITEMS, MAX_MEMORY_STRINGS } from './lib/limits';

type ReadCtx = Pick<QueryCtx, 'db'>;
type WriteCtx = Pick<MutationCtx, 'db'>;

/** The evidence of one lesson the tutor opens with, and the preferences stated anywhere. */
export const MAX_LESSON_EVIDENCE = 150;
export const MAX_PREFERENCES = 10;
/** How far back a concept's state looks, and how many asked questions it keeps. */
const STATE_EVIDENCE = 200;
const ASKED_QUESTIONS = 10;

// ============================================================================
// Concept memory
// ============================================================================

export const memoryEntry = v.object({
  concept_id: v.string(),
  misconceptions: v.optional(v.array(v.string())),
  strengths: v.optional(v.array(v.string())),
  escalation_level: v.optional(v.string()),
  analogies: v.optional(v.array(v.string())),
  open_questions: v.optional(v.array(v.string())),
  personal_examples: v.optional(v.array(v.string())),
  connections_made: v.optional(v.array(v.string())),
});
export type MemoryEntry = Infer<typeof memoryEntry>;

function memoryOfConcept(ctx: ReadCtx, user_id: string, concept_id: string) {
  return ctx.db
    .query('learner_concept_memory')
    .withIndex('by_user_concept', (q) => q.eq('user_id', user_id).eq('concept_id', concept_id))
    .unique();
}

/** A user's memory of these concepts (family A: by the `user_id` index). */
export async function memoryRowsOf(
  ctx: ReadCtx,
  user_id: string,
  concept_ids: readonly string[],
): Promise<Doc<'learner_concept_memory'>[]> {
  const rows: Doc<'learner_concept_memory'>[] = [];
  for (const concept_id of new Set(concept_ids)) {
    const row = await memoryOfConcept(ctx, user_id, concept_id);
    if (row) rows.push(row);
  }
  return rows;
}

/** All of a user's concept memory. */
export async function allMemoryOf(ctx: ReadCtx, user_id: string): Promise<Doc<'learner_concept_memory'>[]> {
  return await ctx.db
    .query('learner_concept_memory')
    .withIndex('by_user_concept', (q) => q.eq('user_id', user_id))
    .collect();
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** The first of each text wins, compared without case or outer spaces. */
function deduplicate(items: string[]): string[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const normalized = item.toLowerCase().trim();
    if (seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

/**
 * Add what a scoring found to a concept's memory. The lists accumulate
 * (deduplicated), never replace; the escalation level changes only when given.
 */
export async function mergeMemory(ctx: WriteCtx, user_id: string, entry: MemoryEntry): Promise<void> {
  const existing = await memoryOfConcept(ctx, user_id, entry.concept_id);
  const merged = {
    misconceptions: deduplicate([...strings(existing?.misconceptions), ...(entry.misconceptions ?? [])]),
    strengths: deduplicate([...strings(existing?.strengths), ...(entry.strengths ?? [])]),
    escalation_level: entry.escalation_level ?? existing?.escalation_level ?? 'pump',
    analogies: deduplicate([...strings(existing?.analogies), ...(entry.analogies ?? [])]),
    open_questions: deduplicate([...strings(existing?.open_questions), ...(entry.open_questions ?? [])]),
    personal_examples: deduplicate([...strings(existing?.personal_examples), ...(entry.personal_examples ?? [])]),
    connections_made: deduplicate([...strings(existing?.connections_made), ...(entry.connections_made ?? [])]),
    updated_at: nowIso(),
  };
  if (existing) await patchRow(ctx, 'learner_concept_memory', existing, merged);
  else await insertRow(ctx, 'learner_concept_memory', { user_id, concept_id: entry.concept_id, ...merged });
}

/** Refuse an entry that adds more than MAX_MEMORY_STRINGS strings to any one list. */
function assertFewMemoryStrings(entry: Record<string, unknown>): void {
  for (const [field, value] of Object.entries(entry)) {
    if (Array.isArray(value)) assertFew(value, field, MAX_MEMORY_STRINGS);
  }
}

/** The signed-in user's memory of these concepts. */
export const get = userQuery({
  args: { concept_ids: v.array(v.string()) },
  handler: async (ctx, { concept_ids }) => {
    assertFew(concept_ids, 'concept ids');
    return (await memoryRowsOf(ctx, ctx.user.id, concept_ids)).map(toRow);
  },
});

/** Add what a scoring found to the signed-in user's memory, all entries or none. */
export const merge = userMutation({
  args: { entries: v.array(memoryEntry) },
  handler: async (ctx, { entries }) => {
    assertFew(entries, 'memory entries', MAX_ITEMS);
    for (const entry of entries) assertFewMemoryStrings(entry);
    for (const entry of entries) await mergeMemory(ctx, ctx.user.id, entry);
    return null;
  },
});

// ============================================================================
// Evidence
// ============================================================================

function evidenceForTutor(doc: Doc<'learner_evidence'>) {
  const { id, session_id, section_id, concept_id, kind, verdict, resolved, statement, quote, at } = doc;
  return { id, session_id, section_id, concept_id, kind, verdict, resolved, statement, quote, at };
}

/**
 * A user's evidence for one lesson, newest first, and the preferences they
 * stated anywhere (family F: own rows, by the `user_id` indexes).
 */
export async function lessonEvidenceOf(ctx: ReadCtx, user_id: string, resource_id: string) {
  const evidence = await ctx.db
    .query('learner_evidence')
    .withIndex('by_user_resource_at', (q) => q.eq('user_id', user_id).eq('resource_id', resource_id))
    .order('desc')
    .take(MAX_LESSON_EVIDENCE);
  const preferences = await ctx.db
    .query('learner_evidence')
    .withIndex('by_user_kind_at', (q) => q.eq('user_id', user_id).eq('kind', 'preference'))
    .order('desc')
    .take(MAX_PREFERENCES);
  return { evidence: evidence.map(evidenceForTutor), preferences: preferences.map(evidenceForTutor) };
}

/** The signed-in user's evidence for a lesson and their stated preferences. */
export const lessonEvidence = userQuery({
  args: { resource_id: v.string() },
  handler: async (ctx, { resource_id }) => await lessonEvidenceOf(ctx, ctx.user.id, resource_id),
});

/** Erase one row of the signed-in user's evidence ("Own evidence delete"). */
export const deleteEvidence = userMutation({
  args: { id: v.number() },
  handler: async (ctx, { id }) => {
    const stored = await ctx.db
      .query('learner_evidence')
      .withIndex('by_id_key', (q) => q.eq('id', id))
      .unique();
    await deleteRow(ctx, assertOwner(stored, ctx.user));
    return null;
  },
});

export const evidenceInput = v.object({
  resource_id: v.string(),
  section_id: nullable(v.string()),
  concept_id: nullable(v.string()),
  transcript_seq: nullable(v.number()),
  source: v.union(v.literal('voice'), v.literal('quiz'), v.literal('exercise'), v.literal('drill'), v.literal('eval')),
  kind: v.union(
    v.literal('explained'),
    v.literal('misconception'),
    v.literal('gap'),
    v.literal('asked_help'),
    v.literal('tutor_question'),
    v.literal('preference'),
    v.literal('english'),
  ),
  verdict: nullable(v.union(v.literal('correct'), v.literal('partial'), v.literal('wrong'), v.literal('unknown'))),
  resolved: nullable(v.boolean()),
  statement: v.string(),
  quote: nullable(v.string()),
  at: v.string(),
  digest_version: nullable(v.number()),
});
export type EvidenceInput = Infer<typeof evidenceInput>;

/** The limits the Postgres table checked. */
const MAX_STATEMENT = 300;
const MAX_QUOTE = 200;

/** `learner_evidence.id` was a bigserial: the next one after the highest stored. */
async function nextEvidenceId(ctx: ReadCtx): Promise<number> {
  const last = await ctx.db.query('learner_evidence').withIndex('by_id_key').order('desc').first();
  return (last?.id ?? 0) + 1;
}

type MasteryInput = Parameters<typeof masteryOf>[0];

/** Mastery, last seen and the questions already asked, from the concept's evidence. */
async function recomputeConceptState(ctx: WriteCtx, user_id: string, concept_id: string): Promise<void> {
  const rows = await ctx.db
    .query('learner_evidence')
    .withIndex('by_user_concept_at', (q) => q.eq('user_id', user_id).eq('concept_id', concept_id))
    .order('desc')
    .take(STATE_EVIDENCE);
  const forRules = rows.map((r) => ({
    kind: r.kind,
    verdict: r.verdict,
    resolved: r.resolved,
    at: r.at,
    sessionId: r.session_id,
  })) as MasteryInput;
  const state = {
    mastery: masteryOf(forRules),
    last_seen_at: rows[0]?.at ?? nowIso(),
    asked_questions: rows
      .filter((r) => r.kind === 'tutor_question')
      .slice(0, ASKED_QUESTIONS)
      .map((r) => r.statement),
    updated_at: nowIso(),
  };
  const existing = await memoryOfConcept(ctx, user_id, concept_id);
  if (existing) await patchRow(ctx, 'learner_concept_memory', existing, state);
  else await insertRow(ctx, 'learner_concept_memory', { user_id, concept_id, ...state });
}

/**
 * The digest's write: the evidence of one voice session replaces whatever that
 * session had (a re-run stores the same rows once), and the state of every
 * concept it touches is recomputed, all in one transaction. The session must
 * be the user's.
 */
export const replaceSessionEvidence = serviceMutation({
  args: { user_id: v.string(), session_id: v.string(), rows: v.array(evidenceInput) },
  handler: async (ctx, { user_id, session_id, rows }) => {
    const session = await getRow(ctx, 'voice_sessions', session_id);
    if (!session || session.user_id !== user_id) fail('not_found');
    for (const row of rows) {
      if (row.statement.length > MAX_STATEMENT) fail('invalid', `statement over ${MAX_STATEMENT} characters`);
      if (row.quote !== null && row.quote.length > MAX_QUOTE) fail('invalid', `quote over ${MAX_QUOTE} characters`);
    }

    const earlier = await ctx.db
      .query('learner_evidence')
      .withIndex('by_session', (q) => q.eq('session_id', session_id))
      .collect();
    for (const row of earlier) {
      if (row.user_id === user_id) await deleteRow(ctx, row);
    }

    let id = await nextEvidenceId(ctx);
    for (const row of rows) {
      await insertRow(ctx, 'learner_evidence', { ...row, id: id++, user_id, session_id });
    }

    const concepts = [...new Set(rows.map((r) => r.concept_id).filter((c): c is string => !!c))];
    for (const concept_id of concepts) await recomputeConceptState(ctx, user_id, concept_id);
    return { stored: rows.length, concepts };
  },
});

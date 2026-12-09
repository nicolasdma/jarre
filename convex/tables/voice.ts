/**
 * Tables of the "voice" domain (plan 1.1). Field names, ids and ISO dates are the
 * ones the Postgres rows had (plan 3.1.2): a nullable column is `nullable(T)`.
 * Every index names who reads through it.
 *
 * Shared file: closed in phase 0. A front that needs a field or an index asks
 * the orchestrator (plan 5.1).
 */

import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { nullable } from './validators';

export const voiceSessionsFields = {
  id: v.string(),
  user_id: v.string(),
  section_id: nullable(v.string()),
  started_at: v.string(),
  ended_at: nullable(v.string()),
  duration_seconds: nullable(v.number()),
  turn_count: nullable(v.number()),
  cached_summary: nullable(v.string()),
  session_type: v.string(),
  resource_id: nullable(v.string()),
  user_resource_id: nullable(v.string()),
  practice_result: nullable(v.any()),
  last_activity_at: nullable(v.string()),
  client_diag: nullable(v.any()),
  digest_status: v.string(),
  digest_attempts: v.number(),
  digest_updated_at: nullable(v.string()),
};

export const voiceTranscriptsFields = {
  id: v.string(),
  session_id: v.string(),
  role: v.string(),
  text: v.string(),
  timestamp: v.string(),
  client_turn_id: nullable(v.string()),
  client_seq: nullable(v.number()),
};

export const learnerConceptMemoryFields = {
  id: v.string(),
  user_id: v.string(),
  concept_id: v.string(),
  misconceptions: v.any(),
  strengths: v.any(),
  escalation_level: nullable(v.string()),
  updated_at: v.string(),
  analogies: nullable(v.any()),
  open_questions: nullable(v.any()),
  personal_examples: nullable(v.any()),
  connections_made: nullable(v.any()),
  mastery: nullable(v.number()),
  last_seen_at: nullable(v.string()),
  asked_questions: v.any(),
};

export const learnerEvidenceFields = {
  id: v.number(),
  user_id: v.string(),
  resource_id: v.string(),
  section_id: nullable(v.string()),
  concept_id: nullable(v.string()),
  session_id: nullable(v.string()),
  transcript_seq: nullable(v.number()),
  source: v.string(),
  kind: v.string(),
  verdict: nullable(v.string()),
  resolved: nullable(v.boolean()),
  statement: v.string(),
  quote: nullable(v.string()),
  at: v.string(),
  digest_version: nullable(v.number()),
};
/** 3.6.6: seconds of voice per user and UTC day, for the limits of src/lib/api/rate-limit.ts. */
export const voiceDailyFields = {
  user_id: v.string(),
  // YYYY-MM-DD, UTC.
  day: v.string(),
  seconds: v.number(),
  sessions: v.number(),
};

/**
 * The written report of an interview mock (POST /api/interview/report), kept so
 * a report can be audited and run again: the reading of the call (step A after
 * code, src/lib/interview/call-reading.ts) and the report (step D,
 * src/lib/interview/report.ts), with the choices the report was made under.
 * New with the Convex backend: it has no Postgres row.
 */
export const interviewReportsFields = {
  id: v.string(),
  user_id: v.string(),
  session_id: v.string(),
  resource_id: v.string(),
  style: v.string(),
  persona_id: v.string(),
  depth: v.number(),
  prompt_version: v.string(),
  model: v.string(),
  reading: v.any(),
  report: v.any(),
  created_at: v.string(),
};

/**
 * What a voice session ran with and what the page told the model during it,
 * as text (src/app/api/voice/session/trace): the system instruction whole, the
 * setup that was chosen and every context note the runtime sent (the
 * interviewer's agenda, a refused closing, the coding mock's editor and clock
 * notes), each with its moment. `voice_sessions.client_diag` keeps codes and
 * numbers and arrives when the session ends; this row is written while the
 * call goes on, so a page that dies keeps it. One row per session, service
 * only. New with the Convex backend: it has no Postgres row.
 */
export const voiceSessionTracesFields = {
  id: v.string(),
  session_id: v.string(),
  user_id: v.string(),
  /** Short facts of the setup (persona, style, depth, prompt version, model). */
  setup: v.any(),
  instruction: nullable(v.string()),
  instruction_hash: nullable(v.string()),
  /** `{ at: ISO time, kind, text }`, in the order they were sent. */
  notes: v.any(),
  /** Notes that did not fit (the row has a size limit). */
  notes_dropped: v.number(),
  created_at: v.string(),
  updated_at: v.string(),
};

export const voiceTables = {
  voice_sessions: defineTable(voiceSessionsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/lib/api/rate-limit.ts, src/app/api/billing/status, src/app/library/page.tsx
    .index('by_user_started', ['user_id', 'started_at'])
    // src/app/api/voice/practice-result
    .index('by_user_resource_type', ['user_id', 'resource_id', 'session_type', 'ended_at'])
    // migration idx_voice_sessions_user_section; src/app/api/voice/session/context
    .index('by_user_section', ['user_id', 'section_id', 'started_at'])
    // src/lib/voice/session-digest.ts
    .index('by_user_digest', ['user_id', 'digest_status'])
    // open sessions (ended_at null) and past ones: src/lib/voice/session-digest.ts, src/app/api/voice/session/context
    .index('by_user_ended', ['user_id', 'ended_at'])
    // ON DELETE CASCADE from resource_sections; convex/model/content.ts
    .index('by_section', ['section_id'])
    // convex/userResources.ts (a resource with voice sessions is not deleted)
    .index('by_user_resource', ['user_resource_id']),
  voice_transcripts: defineTable(voiceTranscriptsFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // family B; src/app/api/evaluate/voice-*; src/lib/voice/session-digest.ts
    .index('by_session_time', ['session_id', 'timestamp'])
    // unique; src/lib/voice/transcript-store.ts (idempotent ingest)
    .index('by_session_turn', ['session_id', 'client_turn_id'])
    // migration idx_voice_transcripts_session_seq
    .index('by_session_seq', ['session_id', 'client_seq']),
  learner_concept_memory: defineTable(learnerConceptMemoryFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // unique; src/lib/learner-memory.ts, src/lib/tutor/evidence-digest.ts
    .index('by_user_concept', ['user_id', 'concept_id']),
  learner_evidence: defineTable(learnerEvidenceFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // src/app/api/voice/session/context
    .index('by_user_resource_at', ['user_id', 'resource_id', 'at'])
    // src/app/api/voice/session/context
    .index('by_user_kind_at', ['user_id', 'kind', 'at'])
    // src/lib/tutor/evidence-digest.ts
    .index('by_user_concept_at', ['user_id', 'concept_id', 'at'])
    // src/lib/tutor/evidence-digest.ts (count and delete by session)
    .index('by_session', ['session_id'])
    // ON DELETE SET NULL from resource_sections; convex/model/content.ts
    .index('by_section', ['section_id']),
  interview_reports: defineTable(interviewReportsFields)
    // The domain key (plan 3.3).
    .index('by_id_key', ['id'])
    // convex/voice.ts saveInterviewReport (the reports of a session)
    .index('by_session', ['session_id', 'created_at']),
  voice_session_traces: defineTable(voiceSessionTracesFields)
    // The domain key (plan 3.3).
    .index('by_id_key', ['id'])
    // unique; convex/voice.ts saveTrace and sessionTrace
    .index('by_session', ['session_id']),
  voice_daily: defineTable(voiceDailyFields)
    // src/lib/api/rate-limit.ts, src/app/api/billing/status (was a sum over voice_sessions)
    .index('by_user_day', ['user_id', 'day']),
};

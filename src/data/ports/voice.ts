/**
 * The "voice" port (plan 5.3, front E): voice sessions and their transcripts,
 * what the tutor reads to open, what a scoring reads and writes, and the
 * close and digest of a session. Rows are `Row<'table'>` from ../types;
 * nothing here names the backend.
 *
 * Two kinds of method. The ones without `user_id` act for the signed-in user.
 * The ones that take `user_id` are the server's (the transcript ingest, the
 * close, the digest): Next has already proven who the session belongs to, with
 * the session's write token or the request's own session, and the backend
 * refuses a session that is not that user's.
 */

import type { Row } from '../types';
import type { ConceptMemory, LessonEvidence } from './tutorMemory';
import type { XPResult } from '../../types';
import type { SessionTraceInput } from '@/lib/voice/session-trace';

export type VoiceSession = Row<'voice_sessions'>;
export type TranscriptLine = Row<'voice_transcripts'>;
export type MasteryLevel = Row<'concept_progress'>['level'];
export type VoiceSessionType = 'teaching' | 'evaluation' | 'practice' | 'exploration' | 'freeform' | 'debate';

/** One turn of a conversation, as a scoring or a digest reads it. */
export interface Turn {
  role: string;
  text: string;
  timestamp: string;
}

export interface NewVoiceSession {
  session_type: VoiceSessionType;
  section_id: string | null;
  resource_id: string | null;
  user_resource_id: string | null;
}

/** A transcript row as the ingest stores it. `client_turn_id` makes it idempotent. */
export interface TranscriptRowToStore {
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  client_turn_id: string;
  client_seq: number | null;
}

export interface SectionContext {
  /** The last summary of the section, or of any section of its lesson. */
  summary: string | null;
  memory: ConceptMemory[];
  /** The section's lesson has drills: the tutor works each idea in Spanish, then in English. */
  practices_english: boolean;
  /** Set when a lesson was named and the section belongs to it. */
  lesson_memory: LessonEvidence | null;
}

export interface ExplorationContext {
  /** Null when the resource does not exist or is someone else's. */
  resource: Pick<Row<'user_resources'>, 'title' | 'type' | 'summary' | 'user_notes'> | null;
  links: Pick<
    Row<'user_resource_concepts'>,
    'extracted_concept_name' | 'relationship' | 'relevance_score' | 'explanation' | 'concept_id'
  >[];
  /** The linked concepts that exist, with the user's level of each ('0' if never touched). */
  concepts: { id: string; name: string; definition: string; level: MasteryLevel }[];
  memory: ConceptMemory[];
}

export interface FreeformContext {
  progress: { concept_id: string; level: MasteryLevel }[];
  /** The user's last 10 consumption log entries, newest first. */
  activity: Row<'consumption_log'>[];
  memory: ConceptMemory[];
  /** The concepts `progress` and `activity` mention. */
  concepts: { id: string; name: string; phase: string }[];
  /** The resources `activity` mentions that the user may read. */
  resources: { id: string; title: string }[];
  user_resources: { id: string; title: string; type: string }[];
}

export interface ScoringConcept {
  id: string;
  name: string;
  definition: string;
}

export interface ScoringInput {
  /** Null when the session does not exist or is someone else's. */
  session: Pick<VoiceSession, 'id' | 'resource_id' | 'session_type' | 'duration_seconds'> | null;
  /** In order of `timestamp`. */
  transcripts: Turn[];
  /** Without `concept_id`: the concepts the session's resource teaches (not its prerequisites). */
  concepts: ScoringConcept[];
  /** With `concept_id`: that concept (null if it does not exist) and the user's level of it. */
  concept: ScoringConcept | null;
  level: MasteryLevel | null;
}

export interface TeachResult {
  session_id: string;
  concept_id: string;
  /** The level the score earned, or null when it earned none. */
  advance_to: MasteryLevel | null;
  /** What the scoring found, for the learner's memory of the concept. */
  memory: { misconceptions: string[]; strengths: string[] } | null;
}

export interface DigestInput {
  session: Pick<VoiceSession, 'section_id' | 'resource_id' | 'session_type' | 'started_at'>;
  /** The session's section, when it has one. */
  section: { section_title: string; resource_id: string } | null;
  /** For a teaching session of a lesson: the lesson's sections in order. */
  lesson_sections: { id: string; concept_id: string; section_title: string }[];
  /** In order of `timestamp`. */
  transcripts: (Turn & { client_seq: number | null })[];
}

/** An interview mock's report as stored (src/app/api/interview/report). */
export type InterviewReportToStore = Omit<Row<'interview_reports'>, 'id' | 'user_id' | 'created_at'>;

export interface VoicePort {
  // ---- The signed-in user ----

  /** Open a session. Fails `invalid` when a reference does not exist. */
  start(session: NewVoiceSession): Promise<{ id: string }>;
  /** One session of the user, or null if it does not exist or is someone else's. */
  session(session_id: string): Promise<VoiceSession | null>;
  /**
   * A page of a session's transcript, oldest first. The answer's `cursor` asks
   * for the next page and is null after the last. Fails `not_found` for a
   * session that is not the user's.
   */
  transcript(
    session_id: string,
    page?: { cursor?: string | null; limit?: number },
  ): Promise<{ rows: TranscriptLine[]; cursor: string | null }>;
  /** What the tutor of a lesson section opens with, in one read. */
  sectionContext(input: { section_id: string; resource_id: string | null; concept_ids: string[] }): Promise<SectionContext>;
  /** What the tutor of one of the user's own resources opens with, in one read. */
  explorationContext(input: { user_resource_id: string; concept_ids: string[] }): Promise<ExplorationContext>;
  /** What a free conversation opens with, in one read. */
  freeformContext(): Promise<FreeformContext>;
  /** The stored result of the user's last practice of a resource, or null. */
  practiceResult(resource_id: string): Promise<Pick<VoiceSession, 'practice_result' | 'ended_at'> | null>;
  /** Store a practice's result on its session. Fails `not_found` if it is not the user's. */
  setPracticeResult(session_id: string, practice_result: unknown): Promise<void>;
  /** Keep an interview mock's written report with its reading. Fails `not_found` if the session is not the user's. */
  saveInterviewReport(report: InterviewReportToStore): Promise<void>;
  /** What scoring a session reads, in one round. */
  scoringInput(session_id: string, options?: { concept_id?: string }): Promise<ScoringInput>;
  /**
   * Everything a scored teach session writes, all or nothing: the mastery
   * advance with its XP, the learner's memory and the session's XP.
   */
  saveTeachResult(result: TeachResult): Promise<{ advanced: boolean; xp: XPResult | null }>;

  // ---- The server, for a user it has verified ----

  /**
   * Store transcript rows once each (by `client_turn_id`, at most 100 a call)
   * and move the session's `last_activity_at`. Returns how many were new.
   */
  appendTranscript(session_id: string, user_id: string, rows: TranscriptRowToStore[]): Promise<{ stored: number }>;
  /**
   * Close a session: ended_at (the first one wins), duration, turn count, the
   * client's diagnostics, and the seconds on the user's day. `digest` says
   * there is a digest to run now.
   */
  end(input: { session_id: string; user_id: string; ended_at?: string; diag?: unknown }): Promise<{ digest: boolean }>;
  /** Claim a pending digest (it becomes `running`). Null when there is none to claim. */
  claimDigest(session_id: string, user_id: string): Promise<{ attempts: number } | null>;
  digestInput(session_id: string, user_id: string): Promise<DigestInput>;
  /** Store the prose summary of a session. */
  saveDigest(session_id: string, user_id: string, summary: string): Promise<void>;
  /** How a digest run ended: done, pending again for a retry, or failed for good. */
  settleDigest(session_id: string, user_id: string, status: 'done' | 'pending' | 'failed'): Promise<void>;
  /**
   * Close the user's sessions that went quiet without an end and return the
   * sessions whose digest should run now.
   */
  recover(user_id: string, now?: number): Promise<{ closed: string[]; digest: string[] }>;
  /**
   * One session whole, by id, for the owner's command line
   * (scripts/print-voice-session.ts): the row with the client's diagnostics,
   * the transcript in order and the interview reports. Fails `not_found`.
   */
  sessionTrace(session_id: string): Promise<SessionTraceInput>;
  /**
   * Keep what a session ran with (setup, system instruction) and append the
   * context notes the page sent the model (voice_session_traces). Fails
   * `not_found` when the session is not the user's.
   */
  saveTrace(input: {
    session_id: string;
    user_id: string;
    setup?: Record<string, string | number | boolean>;
    instruction?: string;
    instruction_hash?: string;
    notes?: { at: string; kind: string; text: string }[];
  }): Promise<{ notes: number; dropped: number }>;
}

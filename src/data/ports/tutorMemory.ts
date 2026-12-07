/**
 * The "tutorMemory" port (plan 5.3, front E): what the tutor remembers of the
 * learner. Per concept, the misconceptions and strengths the scorings found
 * and the state the evidence gives; per voice session, the evidence its digest
 * extracted. Rows are `Row<'table'>` from ../types; nothing here names the
 * backend.
 */

import type { Row } from '../types';

export type ConceptMemory = Row<'learner_concept_memory'>;

/** What a scoring found about one concept. Lists are added to what is stored, never replace it. */
export interface ConceptMemoryUpdate {
  concept_id: string;
  misconceptions?: string[];
  strengths?: string[];
  escalation_level?: string;
  analogies?: string[];
  open_questions?: string[];
  personal_examples?: string[];
  connections_made?: string[];
}

/** One thing the learner showed, as the tutor reads it. */
export type Evidence = Pick<
  Row<'learner_evidence'>,
  'id' | 'session_id' | 'section_id' | 'concept_id' | 'kind' | 'verdict' | 'resolved' | 'statement' | 'quote' | 'at'
>;

export interface LessonEvidence {
  /** The learner's evidence for the lesson, newest first (at most 150). */
  evidence: Evidence[];
  /** How the learner said they want to work, in any lesson, newest first (at most 10). */
  preferences: Evidence[];
}

/** A row the digest of a session stores. The session and its user are named once, by the call. */
export interface EvidenceToStore {
  resource_id: string;
  section_id: string | null;
  concept_id: string | null;
  transcript_seq: number | null;
  source: 'voice' | 'quiz' | 'exercise' | 'drill' | 'eval';
  kind: 'explained' | 'misconception' | 'gap' | 'asked_help' | 'tutor_question' | 'preference' | 'english';
  verdict: 'correct' | 'partial' | 'wrong' | 'unknown' | null;
  resolved: boolean | null;
  /** At most 300 characters. */
  statement: string;
  /** At most 200 characters. */
  quote: string | null;
  at: string;
  digest_version: number | null;
}

export interface TutorMemoryPort {
  /** The signed-in user's memory of these concepts (only the ones that have any). */
  get(concept_ids: string[]): Promise<ConceptMemory[]>;
  /** Add what a scoring found to the signed-in user's memory: all the concepts or none. */
  merge(updates: ConceptMemoryUpdate[]): Promise<void>;
  /** The signed-in user's evidence for a lesson and their stated preferences. */
  lessonEvidence(resource_id: string): Promise<LessonEvidence>;
  /** Erase one row of the signed-in user's evidence. Fails `not_found` if it is not theirs. */
  deleteEvidence(id: number): Promise<void>;
  /**
   * The server, after a digest: the evidence of one voice session replaces
   * what that session had, and the state of each concept it touches (mastery,
   * last seen, questions asked) is recomputed, in one transaction. Fails
   * `not_found` if the session is not that user's.
   */
  replaceSessionEvidence(input: {
    user_id: string;
    session_id: string;
    rows: EvidenceToStore[];
  }): Promise<{ stored: number; concepts: string[] }>;
}

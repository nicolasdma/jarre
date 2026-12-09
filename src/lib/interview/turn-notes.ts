/**
 * Interview mock, real-call style: what each interviewer turn was, and the
 * file the owner downloads after the call.
 *
 * The owner uses the real-call mock to make test data for a live teleprompter
 * that shows his prepared answers when an interviewer asks something, so each
 * interviewer turn is labeled: a question, a statement that expects a
 * confirmation, a statement that only informs, small talk, logistics or the
 * closing; its topic; and what it wants from the candidate.
 *
 * The labels come from the reading of the call that the report makes after it
 * (src/lib/interview/call-reading.ts): one classification per call, shared by
 * the report (which scores only questions) and these notes. The interviewer
 * does not label its turns with a tool call during the call: measured on
 * Gemini 3.8 Live, a tool call in the middle of the voice ends the answer at
 * that word (44 of 44 cases) and a silent tool response before the first word
 * leaves the turn mute (docs/tutor/02-arquitectura.md §2, from the owner's
 * landing), so a tool per turn would cut exactly the long turns this style
 * wants. The text and the times of every note come from the transcript, never
 * from the model.
 */

import type { InterviewSetup } from './personas';
import { interviewerTurns, type CallReading, type TimedTranscriptLine, type TurnKind } from './call-reading';

export interface TurnNote {
  /** 1-based number of the interviewer turn, in order. */
  turn: number;
  /** Index of the line in the exported transcript. */
  line: number;
  started_at: string | null;
  ended_at: string | null;
  /** The interviewer's words, exactly as Jarre transcribed them. */
  text: string;
  /** Null when the reading returned no valid kind for this turn. */
  kind: TurnKind | null;
  topic: string;
  /** What the turn wants from the candidate, one short phrase; empty when nothing. */
  asks_for: string;
}

/** One note per interviewer turn, from the reading; text and times are the transcript's. */
export function turnNotesFromReading(reading: CallReading): TurnNote[] {
  return reading.turns.map((t) => ({
    turn: t.turn,
    line: t.line,
    started_at: t.started_at,
    ended_at: t.ended_at,
    text: t.text,
    kind: t.kind,
    topic: t.topic,
    asks_for: t.asks_for,
  }));
}

/** The notes of a call with no reading: every interviewer turn, unlabeled. */
function unlabeledNotes(transcript: readonly TimedTranscriptLine[]): TurnNote[] {
  return interviewerTurns(transcript).map(({ turn, line, entry }) => ({
    turn,
    line,
    started_at: entry.startedAt ?? null,
    ended_at: entry.endedAt ?? null,
    text: entry.text,
    kind: null,
    topic: '',
    asks_for: '',
  }));
}

export const TURN_NOTES_FORMAT = 'jarre.interview-turn-notes';

export interface TurnNotesExport {
  format: typeof TURN_NOTES_FORMAT;
  version: 2;
  exported_at: string;
  /** How the labels were made; the text and times always come from the transcript. */
  labeled_by: 'after-call-reading';
  /** Why there are no labels, when the reading failed. */
  labels_error: string | null;
  session_id: string | null;
  lesson: { id: string; title: string };
  style: InterviewSetup['style'];
  depth: InterviewSetup['depth'];
  interviewer: { id: string; name: string; role: string };
  notes: TurnNote[];
  transcript: { line: number; role: 'interviewer' | 'candidate'; started_at: string | null; ended_at: string | null; text: string }[];
}

/** The JSON file the owner downloads after the call. */
export function buildTurnNotesExport(params: {
  setup: InterviewSetup;
  lesson: { id: string; title: string };
  sessionId: string | null;
  transcript: readonly TimedTranscriptLine[];
  /** Null when there are no labels (the reading failed or has not returned). */
  notes: TurnNote[] | null;
  labelsError?: string | null;
  now?: Date;
}): TurnNotesExport {
  const { setup, lesson, sessionId, transcript, notes } = params;
  return {
    format: TURN_NOTES_FORMAT,
    version: 2,
    exported_at: (params.now ?? new Date()).toISOString(),
    labeled_by: 'after-call-reading',
    labels_error: notes ? null : (params.labelsError ?? 'no labels'),
    session_id: sessionId,
    lesson,
    style: setup.style,
    depth: setup.depth,
    interviewer: { id: setup.persona.id, name: setup.persona.name, role: setup.persona.role },
    notes: notes ?? unlabeledNotes(transcript),
    transcript: transcript.map((l, line) => ({
      line,
      role: l.role === 'model' ? 'interviewer' : 'candidate',
      started_at: l.startedAt ?? null,
      ended_at: l.endedAt ?? null,
      text: l.text,
    })),
  };
}

/** File name for the download: lesson, persona and the call's first time. */
export function turnNotesFileName(lessonId: string, personaId: string, transcript: readonly TimedTranscriptLine[]): string {
  const first = transcript.find((l) => l.startedAt)?.startedAt ?? new Date().toISOString();
  const stamp = first.replace(/[:.]/g, '-').replace(/Z$/, '');
  return `turn-notes_${lessonId}_${personaId}_${stamp}.json`;
}

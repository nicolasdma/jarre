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
 * The labels are written AFTER the call, from Jarre's own transcript of the
 * interviewer, by one small model call (POST /api/interview/turn-notes). The
 * interviewer does not label its turns with a tool call during the call:
 * measured on Gemini 3.8 Live, a tool call in the middle of the voice ends the
 * answer at that word (44 of 44 cases) and a silent tool response before the
 * first word leaves the turn mute (docs/tutor/02-arquitectura.md §2, from the
 * owner's landing), so a tool per turn would cut exactly the long turns this
 * style wants. The text and the times of every note come from the transcript,
 * never from the labeling model: it only returns labels by turn number.
 */

import { z } from 'zod';
import type { InterviewSetup } from './personas';

export const TURN_KINDS = [
  'question',
  'statement_expects_confirmation',
  'statement_informs',
  'small_talk',
  'logistics',
  'closing',
] as const;

export type TurnKind = (typeof TURN_KINDS)[number];

export interface TimedTranscriptLine {
  role: 'user' | 'model';
  text: string;
  /** When the first transcription fragment of the line arrived (ISO, ms). */
  startedAt?: string;
  /** When its latest fragment arrived (ISO, ms). */
  endedAt?: string;
}

export interface TurnNote {
  /** 1-based number of the interviewer turn, in order. */
  turn: number;
  /** Index of the line in the exported transcript. */
  line: number;
  started_at: string | null;
  ended_at: string | null;
  /** The interviewer's words, exactly as Jarre transcribed them. */
  text: string;
  /** Null when the labeling model returned nothing for this turn. */
  kind: TurnKind | null;
  topic: string;
  /** What the turn wants from the candidate, one short phrase; empty when nothing. */
  asks_for: string;
}

/** The interviewer's lines, numbered from 1, with their index in the transcript. */
export function interviewerTurns(transcript: TimedTranscriptLine[]): { turn: number; line: number; entry: TimedTranscriptLine }[] {
  const turns: { turn: number; line: number; entry: TimedTranscriptLine }[] = [];
  transcript.forEach((entry, line) => {
    if (entry.role === 'model' && entry.text.trim()) turns.push({ turn: turns.length + 1, line, entry });
  });
  return turns;
}

export function buildTurnNotesMessages(params: {
  setup: InterviewSetup;
  transcript: TimedTranscriptLine[];
}): { system: string; user: string } {
  const { setup, transcript } = params;
  const interviewer = setup.persona.name;
  const turnOf = new Map(interviewerTurns(transcript).map((t) => [t.line, t.turn]));

  const system = `You label the turns of an interviewer in the transcript of a job interview call: ${interviewer}, ${setup.persona.role}. For every turn marked [T<number>], say what that turn was. The transcript is speech recognition; small recognition errors do not matter.

Return JSON only:
{"notes": [{"turn": <number>, "kind": "<kind>", "topic": "<a few words>", "asks_for": "<one short phrase, or empty>"}]}

Kinds (one per turn):
- "question": the turn asks the candidate something they have to answer with content (an explanation, a fact about them, an opinion, a number).
- "statement_expects_confirmation": the turn tells the candidate something and expects them to agree or confirm it before going on (a condition, a date, an amount, a requirement), whether or not it is phrased as a question.
- "statement_informs": the turn tells the candidate something and expects nothing back but listening (the company, the client, the role, the process, the benefits, an answer to the candidate's question).
- "small_talk": talk that is not about the job (greetings, how they are, the weather, where they are).
- "logistics": practical arrangements of the call or of the next steps (who joins, how long, scheduling, sending something) said without a question to answer with content.
- "closing": the end of the call (next steps said as a goodbye, thanks, farewell).
When one turn does several things, the kind is what it asks of the candidate at its end: a turn that informs at length and ends with a question is "question"; one that ends asking for a yes to a condition is "statement_expects_confirmation".

"topic": what the turn is about, in 2 to 6 English words.
"asks_for": what the turn wants from the candidate, in one short English phrase; "" for "statement_informs", "small_talk" and "closing" unless they also ask for something.
Give exactly one note per [T<number>] turn, in order, and no other notes.`;

  const lines = transcript.map((l, i) => {
    const turn = turnOf.get(i);
    return turn ? `[T${turn}] ${interviewer.toUpperCase()}: ${l.text}` : `CANDIDATE: ${l.text}`;
  });
  const user = `${setup.context ? `THE JOB: ${setup.context}\n\n` : ''}TRANSCRIPT:\n${lines.join('\n')}`;
  return { system, user };
}

const RawNotesSchema = z.object({
  notes: z
    .array(
      z.object({
        turn: z.coerce.number().int().min(1),
        kind: z.string().default(''),
        topic: z.string().default(''),
        asks_for: z.string().default(''),
      }),
    )
    .default([]),
});

/**
 * One note per interviewer turn, with the transcript's text and times. A turn
 * the model left out, or gave a kind outside TURN_KINDS, keeps `kind: null`.
 */
export function parseTurnNotes(raw: unknown, transcript: TimedTranscriptLine[]): TurnNote[] {
  const parsed = RawNotesSchema.safeParse(raw);
  const byTurn = new Map<number, z.infer<typeof RawNotesSchema>['notes'][number]>();
  for (const n of parsed.success ? parsed.data.notes : []) if (!byTurn.has(n.turn)) byTurn.set(n.turn, n);
  return interviewerTurns(transcript).map(({ turn, line, entry }) => {
    const label = byTurn.get(turn);
    const kind = label && (TURN_KINDS as readonly string[]).includes(label.kind) ? (label.kind as TurnKind) : null;
    return {
      turn,
      line,
      started_at: entry.startedAt ?? null,
      ended_at: entry.endedAt ?? null,
      text: entry.text,
      kind,
      topic: label?.topic.trim() ?? '',
      asks_for: label?.asks_for.trim() ?? '',
    };
  });
}

export const TURN_NOTES_FORMAT = 'jarre.interview-turn-notes';

export interface TurnNotesExport {
  format: typeof TURN_NOTES_FORMAT;
  version: 1;
  exported_at: string;
  /** How the labels were made; the text and times always come from the transcript. */
  labeled_by: 'after-call-transcript';
  /** Why there are no labels, when the labeling call failed. */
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
  transcript: TimedTranscriptLine[];
  /** Null when there are no labels (the call failed or has not returned). */
  notes: TurnNote[] | null;
  labelsError?: string | null;
  now?: Date;
}): TurnNotesExport {
  const { setup, lesson, sessionId, transcript, notes } = params;
  return {
    format: TURN_NOTES_FORMAT,
    version: 1,
    exported_at: (params.now ?? new Date()).toISOString(),
    labeled_by: 'after-call-transcript',
    labels_error: notes ? null : (params.labelsError ?? 'no labels'),
    session_id: sessionId,
    lesson,
    style: setup.style,
    depth: setup.depth,
    interviewer: { id: setup.persona.id, name: setup.persona.name, role: setup.persona.role },
    notes: notes ?? parseTurnNotes(null, transcript),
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
export function turnNotesFileName(lessonId: string, personaId: string, transcript: TimedTranscriptLine[]): string {
  const first = transcript.find((l) => l.startedAt)?.startedAt ?? new Date().toISOString();
  const stamp = first.replace(/[:.]/g, '-').replace(/Z$/, '');
  return `turn-notes_${lessonId}_${personaId}_${stamp}.json`;
}

/**
 * One voice session, whole, as text: what was chosen, what was said, what the
 * runtime did and what the report said, in one timeline.
 *
 * The pieces live in three places (convex/tables/voice.ts): the session row
 * with `client_diag` (the setup, the counters and the client's timeline:
 * sockets, reconnects, closings the end gate refused, the agenda's moves,
 * lines the recognizer lost), `voice_transcripts`, and for an interview mock
 * `interview_reports` (the reading of the call, turn by turn, and the scores).
 * This module only puts them in order; `scripts/print-voice-session.ts` reads
 * them (convex/voice.ts, `sessionTrace`) and prints. Design:
 * docs/research/2026-12-09-entrevistador-y-trazabilidad.md, section 4.4.
 *
 * Times: the client's events are in ms since the mic click; the transcript has
 * wall-clock times. The `session_started` event is the moment the row was
 * created, so it ties the two clocks. Every line shows minutes and seconds
 * since the session started.
 */

export interface TraceSession {
  id: string;
  session_type: string;
  resource_id: string | null;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  turn_count: number | null;
  client_diag: unknown;
}

export interface TraceLine {
  role: string;
  text: string;
  timestamp: string;
  client_seq: number | null;
}

export interface TraceReport {
  created_at: string;
  style: string;
  persona_id: string;
  depth: number;
  prompt_version: string;
  model: string;
  reading: unknown;
  report: unknown;
}

/** What the session ran with and was told, as text (voice_session_traces); null for a session without it. */
export interface TraceText {
  setup: unknown;
  instruction: string | null;
  instruction_hash: string | null;
  notes: { at: string; kind: string; text: string }[];
  notes_dropped: number;
}

export interface SessionTraceInput {
  session: TraceSession;
  /** Absent in rows read before the table existed. */
  trace?: TraceText | null;
  transcripts: readonly TraceLine[];
  reports: readonly TraceReport[];
}

export interface TraceOptions {
  /** Also the events of every turn (first audio, turn complete...). */
  verbose?: boolean;
  /** Label of the model's lines; default TUTOR. */
  modelLabel?: string;
  /** The context notes the page sent the model, each whole, in their place. */
  notes?: boolean;
  /** The system instruction, whole, after the timeline. */
  instruction?: boolean;
}

type Flat = Record<string, number | string | boolean>;

/** What happens every turn: hidden unless asked for. */
const ROUTINE = new Set(['turn_complete', 'first_audio', 'input_first', 'turn_start', 'turn_end', 'interrupted', 'tempo']);
/** Facts of the setup, in the order they are printed; the rest of the counters follow. */
const SETUP_KEYS = ['persona', 'style', 'depth', 'interviewMode', 'promptVersion', 'instructionHash', 'instructionChars', 'model', 'agenda', 'curveballs'];
const COUNTER_KEYS = ['endReason', 'userFragments', 'modelFragments', 'audioChunksSent', 'stored', 'lastError', 'eventsDropped'];

function flat(raw: unknown): Flat {
  const out: Flat = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

function pairs(values: Flat, keys?: readonly string[]): string {
  return (keys ?? Object.keys(values))
    .filter((k) => values[k] !== undefined && values[k] !== '')
    .map((k) => `${k}=${values[k]}`)
    .join(' ');
}

function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function duration(seconds: number): string {
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

interface ReadTurn {
  turn: number;
  line: number;
  kind: string | null;
  topic: string;
  key: string | null;
  scored: boolean;
}

/** The reading's interviewer turns, by transcript line. Anything that is not the stored shape is skipped. */
function readingTurns(reading: unknown): Map<number, ReadTurn> {
  const out = new Map<number, ReadTurn>();
  const turns = (reading as { turns?: unknown } | null)?.turns;
  if (!Array.isArray(turns)) return out;
  for (const raw of turns) {
    if (!raw || typeof raw !== 'object') continue;
    const t = raw as Record<string, unknown>;
    if (typeof t.turn !== 'number' || typeof t.line !== 'number') continue;
    const key = t.key as { question?: { id?: unknown }; match?: unknown } | null | undefined;
    out.set(t.line, {
      turn: t.turn,
      line: t.line,
      kind: typeof t.kind === 'string' ? t.kind : null,
      topic: typeof t.topic === 'string' ? t.topic : '',
      key: key && typeof key.question?.id === 'string' ? `${key.question.id}${typeof key.match === 'string' ? ` (${key.match})` : ''}` : null,
      scored: t.scored === true,
    });
  }
  return out;
}

/** The report's score per interviewer turn. */
function scores(report: unknown): Map<number, number> {
  const out = new Map<number, number>();
  const questions = (report as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(questions)) return out;
  for (const q of questions) {
    const { turn, score } = (q ?? {}) as { turn?: unknown; score?: unknown };
    if (typeof turn === 'number' && typeof score === 'number') out.set(turn, score);
  }
  return out;
}

interface Entry {
  at: number;
  /** Events before words at the same moment, then the order they came in. */
  order: number;
  text: string;
}

/** The whole session as lines of text. */
export function renderSessionTrace(input: SessionTraceInput, options: TraceOptions = {}): string {
  const { session, transcripts, reports } = input;
  const diag = (session.client_diag ?? {}) as { counters?: unknown; events?: unknown; usage?: unknown };
  const counters = flat(diag.counters);
  const usage = flat(diag.usage);
  const events = Array.isArray(diag.events) ? diag.events.map(flat).filter((e) => typeof e.k === 'string' && typeof e.t === 'number') : [];
  const report = reports.length ? reports[reports.length - 1] : null;
  const startedMs = Date.parse(session.started_at);
  const modelLabel = (options.modelLabel ?? (typeof counters.persona === 'string' ? counters.persona : 'TUTOR')).toUpperCase();

  const head: string[] = [];
  const span = session.ended_at ? ` → ${session.ended_at}` : ' (not closed)';
  head.push(`Session  ${session.id} · ${session.session_type}${session.resource_id ? ` · resource ${session.resource_id}` : ''}`);
  head.push(`When     ${session.started_at}${span}${session.duration_seconds !== null ? ` · ${duration(session.duration_seconds)}` : ''}${session.turn_count !== null ? ` · ${session.turn_count} stored lines` : ''}`);
  head.push(`Setup    ${pairs(counters, SETUP_KEYS) || '(nothing stored: a session from before 2026-12-09, or it never sent its diagnostics)'}`);
  const rest = Object.keys(counters).filter((k) => !SETUP_KEYS.includes(k) && !COUNTER_KEYS.includes(k));
  head.push(`Client   ${[pairs(counters, COUNTER_KEYS), pairs(counters, rest)].filter(Boolean).join(' ') || '(no client diagnostics)'}`);
  if (Object.keys(usage).length) head.push(`Tokens   ${pairs(usage)}`);
  if (report) {
    const r = report.report as { total?: unknown; max?: unknown } | null;
    head.push(`Report   ${typeof r?.total === 'number' ? `${r.total}/${r.max}` : 'no score'} · ${report.style} · ${report.persona_id} · depth ${report.depth} · ${report.prompt_version} · ${report.model}${reports.length > 1 ? ` · ${reports.length} reports, the last one shown` : ''}`);
  }

  // The client's clock, tied to the wall clock at the moment the row was created.
  const anchor = events.find((e) => e.k === 'session_started');
  const anchorT = typeof anchor?.t === 'number' ? anchor.t : 0;
  const entries: Entry[] = [];
  events.forEach((e, i) => {
    if (!options.verbose && ROUTINE.has(String(e.k))) return;
    const { k, t, ...data } = e;
    const text = k === 'agenda_move' ? `→ agenda   ${pairs(data)}` : `· ${k}${Object.keys(data).length ? `  ${pairs(data)}` : ''}`;
    entries.push({ at: (t as number) - anchorT, order: i, text });
  });

  const read = report ? readingTurns(report.reading) : new Map<number, ReadTurn>();
  const scored = report ? scores(report.report) : new Map<number, number>();
  transcripts.forEach((row, line) => {
    const who = row.role === 'model' ? modelLabel : 'YOU';
    const turn = row.role === 'model' ? read.get(line) : undefined;
    const label = turn
      ? ` [#${turn.turn} ${turn.kind ?? 'unlabeled'}${turn.topic ? ` · ${turn.topic}` : ''}${turn.key ? ` · key ${turn.key}` : ''}${scored.has(turn.turn) ? ` · score ${scored.get(turn.turn)}/3` : turn.scored ? '' : ' · not scored'}]`
      : '';
    entries.push({ at: Date.parse(row.timestamp) - startedMs, order: 10_000 + line, text: `${who}${label}  ${row.text.replace(/\s+/g, ' ').trim()}` });
  });
  const text = input.trace ?? null;
  if (text) {
    head.push(`Told     ${text.notes.length} context notes${text.notes_dropped ? ` (${text.notes_dropped} more did not fit)` : ''} · instruction ${text.instruction ? `${text.instruction.length} chars` : 'not stored'}${text.instruction_hash ? ` · hash ${text.instruction_hash}` : ''}`);
    text.notes.forEach((note, i) => {
      const body = options.notes ? `\n${note.text.split('\n').map((l) => `         | ${l}`).join('\n')}` : `  ${note.text.replace(/\s+/g, ' ').trim().slice(0, 90)}${note.text.length > 90 ? '…' : ''}`;
      entries.push({ at: Date.parse(note.at) - startedMs, order: 5000 + i, text: `» note ${note.kind}${body}` });
    });
  }
  entries.sort((a, b) => a.at - b.at || a.order - b.order);

  const hidden = events.filter((e) => ROUTINE.has(String(e.k))).length;
  const body = entries.map((e) => `${clock(e.at)}  ${e.text}`);
  const tail = !options.verbose && hidden ? [`(${hidden} per-turn events hidden: --verbose shows them)`] : [];
  const prompt = options.instruction && text?.instruction ? ['', '---- system instruction ----', text.instruction] : [];
  return [...head, '', ...body, ...tail, ...prompt].join('\n');
}

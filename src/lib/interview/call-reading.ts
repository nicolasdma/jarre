/**
 * Interview mock, the report's first half: reading the call.
 *
 * The report (POST /api/interview/report) runs in four steps
 * (docs/research/2026-12-08-evaluador-entrevistas.md §6):
 *
 *   transcript ─▶ [A] reading (model) ─▶ [B] settle (code) ─▶ [C] judgement (model) ─▶ [D] settle (code)
 *
 * This module is A and B. A reads the call once: what every interviewer turn
 * was (a question, small talk, logistics…), which question of the answer key
 * it matches and how closely, which candidate lines answer it, and where the
 * speech recognizer wrote something other than what the candidate said
 * (a project name heard as a common word, "the guard" heard as "Vanguard"). B
 * decides in code what of that stands: a repair is applied only when what was
 * heard is in the line as whole words, what was meant is a name the call
 * carries (the glossary, a fact, a gap), a rehearsed answer's words or another
 * line's, the two sound alike (src/lib/interview/sounds-alike.ts), and the
 * swap cannot change what was said: what was heard is not itself a name of the
 * call, neither contains the other, no negation or number is involved, and it
 * is long enough to tell. Only `question` turns are scored; only keys that
 * exist reach the judgement.
 *
 * The judgement (report.ts) never sees the raw transcript: it reads the text
 * the candidate meant. That is what makes a recognition error never count as
 * a content error, by structure and not by a rule in a prompt.
 *
 * The reading is also the only classification of interviewer turns: the
 * real-call turn notes are built from it (turn-notes.ts).
 */

import { z } from 'zod';
import type { InterviewQuestion, InterviewSetup } from './personas';
import { callVocabulary, normalizeTerm, vocabularyForPrompt, type VocabularyEntry } from './learner';
import { phoneticKey, soundsAlike } from './sounds-alike';

export const TURN_KINDS = [
  'question',
  'statement_expects_confirmation',
  'statement_informs',
  'small_talk',
  'logistics',
  'closing',
] as const;

export type TurnKind = (typeof TURN_KINDS)[number];

/** The only turns the report scores. Small talk, logistics, statements and the closing never are. */
export const SCORED_KINDS: readonly TurnKind[] = ['question'];

export const KEY_MATCHES = ['same_question', 'same_topic'] as const;
export type KeyMatch = (typeof KEY_MATCHES)[number];

export const REPAIR_SOURCES = ['glossary', 'fact', 'rehearsed', 'context'] as const;

/** Longest repair: words heard and words meant. A longer one rewrites an answer instead of fixing a word. */
export const REPAIR_MAX_HEARD_WORDS = 4;
export const REPAIR_MAX_MEANT_WORDS = 5;
/** Shortest phonetic key of what was heard: below it, "a" and "I" sound alike and nothing can be told. */
export const REPAIR_MIN_KEY = 4;
/** At most this many unclear spans per line: past it, a line would be mostly marks. */
export const UNCLEAR_MAX_PER_LINE = 1;

/** Words that change what a sentence says: a repair that touches one is a content change. */
const MEANING_WORDS = new Set([
  'no', 'not', 'never', 'none', 'nothing', 'nobody', 'nor', 'without', 'cannot',
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty',
  'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'thousand', 'million', 'billion',
]);

export interface TimedTranscriptLine {
  role: 'user' | 'model';
  text: string;
  /** When the first transcription fragment of the line arrived (ISO, ms). */
  startedAt?: string;
  /** When its latest fragment arrived (ISO, ms). */
  endedAt?: string;
}

export interface ReadingDrill {
  slug: string;
  title: string;
  text_en: string;
}

/** The interviewer's lines, numbered from 1, with their index in the transcript. */
export function interviewerTurns(transcript: readonly TimedTranscriptLine[]): { turn: number; line: number; entry: TimedTranscriptLine }[] {
  const turns: { turn: number; line: number; entry: TimedTranscriptLine }[] = [];
  transcript.forEach((entry, line) => {
    if (entry.role === 'model' && entry.text.trim()) turns.push({ turn: turns.length + 1, line, entry });
  });
  return turns;
}

function keyQuestions(setup: InterviewSetup): InterviewQuestion[] {
  return [...setup.questions, ...setup.curveballs];
}

// ---------------------------------------------------------------------------
// Step A: the reading (one model call)
// ---------------------------------------------------------------------------

export function buildCallReadingMessages(params: {
  setup: InterviewSetup;
  drills: readonly ReadingDrill[];
  transcript: readonly TimedTranscriptLine[];
}): { system: string; user: string } {
  const { setup, drills, transcript } = params;
  const interviewer = setup.persona.name;
  const presentation = setup.mode === 'presentation';
  const turnOf = new Map(interviewerTurns(transcript).map((t) => [t.line, t.turn]));
  const vocabulary = callVocabulary(setup);
  const talk = presentation ? setup.questions[0] : undefined;

  const system = `You read the transcript of ${presentation ? 'a rehearsal of a short work presentation and the questions after it' : 'a job interview call'}, done in English by a Spanish speaker, with ${interviewer}, ${setup.persona.role}. You do two things: say what every interviewer turn was, and find where the speech recognizer wrote something other than what the candidate said. You do not judge the answers.

Return JSON only:
{"turns": [{"turn": <n>, "kind": "<kind>", "topic": "<2 to 6 English words>", "asks_for": "<one short English phrase, or empty>", "ask": "<the question as asked, short, English, or null>", "key": {"id": "<an id from KEY QUESTIONS>", "match": "same_question" | "same_topic"} | null, "answer_lines": [<L numbers of the candidate lines that answer this turn>], "confirmed": true | false | null}],
 "repairs": [{"line": <L number>, "heard": "<words exactly as written in that line>", "meant": "<what the candidate said>", "why": "glossary" | "fact" | "rehearsed" | "context"}]}

Turns. One entry per [T<n>] turn, in order, and no other. Kinds:
- "question": the turn asks the candidate something they have to answer with content (an explanation, a fact about them, an opinion, a number).
- "statement_expects_confirmation": the turn tells the candidate something and expects them to agree or confirm it before going on (a condition, a date, an amount, a requirement), whether or not it is phrased as a question.
- "statement_informs": the turn tells the candidate something and expects nothing back but listening (the company, the role, the process, an answer to the candidate's question), or only acknowledges ("Okay", "Got it").
- "small_talk": talk that is not about the job (greetings, how they are, how their day is going, the weather, where they are).
- "logistics": practical arrangements of the call or the next steps (who joins, how long, scheduling, sending something) said without a question to answer with content.
- "closing": the end of the call (next steps said as a goodbye, thanks, farewell).
When one turn does several things, the kind is what it asks of the candidate at its end: a turn that informs at length and ends with a question is "question".
"ask": for a "question", what it asks, in one short English sentence; null for the other kinds.
"key": for a "question" only. "same_question" when it asks what a key question asks, even in other words; "same_topic" when it is about the topic of a key question but asks something narrower or different; null when no key question is close.${talk ? ` The first question, the one that asks for the talk, is "${talk.id}" with "same_question".` : ''}
"answer_lines": the CANDIDATE lines that answer this turn (an answer can go on after a short "mm-hm" from the interviewer); [] when nobody answered.
"confirmed": for "statement_expects_confirmation", true when the candidate agreed or confirmed, false when not; null for the other kinds.

Repairs. The transcript is speech recognition of someone speaking a second language: names and short phrases come out as other words (a project name as a common word that sounds like it, "Vanguard" for "the guard"). Before anything, reconstruct what the candidate meant. A repair:
- is a few words: at most ${REPAIR_MAX_HEARD_WORDS} heard and ${REPAIR_MAX_MEANT_WORDS} meant; "heard" copied exactly from that CANDIDATE line;
- goes only toward a name in NAMES ("glossary" or "fact"), toward words of a REHEARSED ANSWER ("rehearsed"), or toward words said in another line of this call ("context");
- fixes what was misheard, never what was said: never improve an answer, complete it, correct a wrong fact or swap one technology for another. When in doubt, no repair.`;

  const keyList = keyQuestions(setup).map((q) => `- ${q.id} [${q.kind}]: ${q.ask}`).join('\n');
  const lines = transcript.map((l, i) => {
    const turn = turnOf.get(i);
    return turn ? `L${i} [T${turn}] ${interviewer.toUpperCase()}: ${l.text}` : `L${i} ${l.role === 'user' ? 'CANDIDATE' : interviewer.toUpperCase()}: ${l.text}`;
  });

  const user = [
    setup.context ? `THE SITUATION: ${setup.context}` : '',
    vocabulary.length ? `NAMES THIS CALL MAY CARRY (the candidate's projects and tools, the job's, and the glossary): ${vocabularyForPrompt(vocabulary)}` : '',
    keyList ? `KEY QUESTIONS:\n${keyList}` : '',
    drills.length ? `REHEARSED ANSWERS (what the candidate prepared: the likeliest words behind a broken phrase):\n${drills.map((d) => `- ${d.slug}: ${d.text_en.replace(/ \/ /g, ' ')}`).join('\n')}` : '',
    `TRANSCRIPT:\n${lines.join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return { system, user };
}

const RawReadingSchema = z.object({
  turns: z
    .array(
      z.object({
        turn: z.coerce.number().int().min(1),
        kind: z.string().default(''),
        topic: z.string().default(''),
        asks_for: z.string().default(''),
        ask: z.string().nullish(),
        key: z.object({ id: z.string(), match: z.string() }).nullish(),
        answer_lines: z.array(z.coerce.number().int().min(0)).default([]),
        confirmed: z.boolean().nullish(),
      }),
    )
    .default([]),
  repairs: z
    .array(
      z.object({
        line: z.coerce.number().int().min(0),
        heard: z.string().default(''),
        meant: z.string().default(''),
        why: z.string().default('context'),
      }),
    )
    .default([]),
});

export type RawReading = z.infer<typeof RawReadingSchema>;

/** Unlabeled interviewer turns a reading may leave before it is a failure: one, the model's slip; more, an unusable reading. */
export const READING_UNLABELED_MAX = 1;

/**
 * Why a raw reading cannot be settled, or null when it can: it is not the
 * JSON asked for, or more than READING_UNLABELED_MAX interviewer turns have no
 * valid kind. A reading like that would leave questions unscored without
 * saying so, so the report fails instead (and is asked for again).
 */
export function readingProblem(raw: unknown, transcript: readonly TimedTranscriptLine[]): string | null {
  const parsed = RawReadingSchema.safeParse(raw);
  if (!parsed.success) return 'the reading is not the JSON asked for';
  const labeled = new Set(parsed.data.turns.filter((t) => (TURN_KINDS as readonly string[]).includes(t.kind)).map((t) => t.turn));
  const missing = interviewerTurns(transcript).filter((t) => !labeled.has(t.turn)).map((t) => t.turn);
  return missing.length > READING_UNLABELED_MAX ? `the reading left ${missing.length} interviewer turns unlabeled (${missing.join(', ')})` : null;
}

// ---------------------------------------------------------------------------
// Step B: what of the reading stands (code)
// ---------------------------------------------------------------------------

export interface SettledTurn {
  /** 1-based number of the interviewer turn. */
  turn: number;
  /** Index of the interviewer's line in the transcript. */
  line: number;
  /** The interviewer's words, exactly as transcribed. */
  text: string;
  started_at: string | null;
  ended_at: string | null;
  /** Null when the reading returned no valid kind for this turn. */
  kind: TurnKind | null;
  topic: string;
  asks_for: string;
  /** The question as asked (short English); the interviewer's line when the reading gave none. */
  ask: string;
  /** The answer key's question this turn matches, when it exists in the lesson. */
  key: { question: InterviewQuestion; match: KeyMatch } | null;
  /** Candidate lines that answer this turn. */
  answer_lines: number[];
  /** Scored in the report: a question with an answer. */
  scored: boolean;
  /** A statement that expected a yes: whether the candidate gave it (null for other kinds). */
  confirmed: boolean | null;
  /** Words of the answer, as meant. */
  words: number;
  /** Seconds of the answer, when the lines carry times. */
  seconds: number | null;
}

export interface Repair {
  line: number;
  heard: string;
  meant: string;
  why: (typeof REPAIR_SOURCES)[number];
  /** The glossary's respelling of what was meant, when it has one. */
  say: string | null;
}

/**
 * Why a proposed repair was refused. `swaps_names`: what was heard is itself a
 * name of the call, or one contains the other (a different product, not a
 * misheard one); `changes_meaning`: a negation or a number is involved;
 * `too_short`: too little sound to tell; `second_unclear`: the line already
 * has its unclear span.
 */
export type RepairRejection = 'not_in_line' | 'not_candidate' | 'too_long' | 'not_alike' | 'swaps_names' | 'changes_meaning' | 'too_short' | 'second_unclear';

export interface CallReading {
  turns: SettledTurn[];
  /** Repairs that passed every check, applied to `meant`. */
  repairs: Repair[];
  /** Spans that sound like a name the call carries but could not be confirmed: they neither add nor subtract. */
  unclear: { line: number; heard: string }[];
  /** Repairs refused, with why (kept for audits). */
  rejected: { line: number; heard: string; meant: string; reason: RepairRejection }[];
  /** Per transcript line: the candidate's text as meant (repairs applied, unclear spans marked); the interviewer's as is. */
  meant: string[];
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `needle` as whole words inside `haystack`, case and accents folded. */
export function containsWords(haystack: string, needle: string): boolean {
  const n = normalizeTerm(needle);
  if (!n) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(n)}($|[^\\p{L}\\p{N}])`, 'u').test(normalizeTerm(haystack));
}

/** `heard` as whole words in the line's own spelling (case folded): what a repair replaces, never inside a word. */
function wholeWords(heard: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(heard)}(?![\\p{L}\\p{N}])`, 'giu');
}

/** Letters and digits only, folded: "PG Vector" and "pgvector" are the same string. */
function squeeze(text: string): string {
  return normalizeTerm(text).replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Whether swapping `heard` for `meant` could change what was said rather
 * than fix how it was heard. Applies to every repair but a glossary hit (the
 * glossary says that exact sound is that exact term).
 */
function swapRisk(heard: string, meant: string, vocabulary: readonly VocabularyEntry[]): RepairRejection | null {
  const words = (t: string) => normalizeTerm(t).split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  const meaningful = (w: string) => MEANING_WORDS.has(w) || /\d/.test(w) || /n't$|n’t$/.test(w);
  if ([...words(heard), ...words(meant)].some(meaningful)) return 'changes_meaning';
  const h = squeeze(heard);
  const m = squeeze(meant);
  if (h === m) return null; // spacing or case only: the same word
  if (h.includes(m) || m.includes(h)) return 'swaps_names';
  // What was heard is already a name of the call (or the start of one): the candidate may have said it.
  if (vocabulary.some((v) => { const t = squeeze(v.term); return t === h || (h.length >= 4 && t.startsWith(h)); })) return 'swaps_names';
  // An acronym is spelled out by the speaker, not invented by a recognizer.
  if (/\p{Lu}{2,}/u.test(heard)) return 'swaps_names';
  if (phoneticKey(heard).length < REPAIR_MIN_KEY) return 'too_short';
  return null;
}

/** Where `meant` comes from, or null when nothing the call carries says it. */
function sourceOf(
  meant: string,
  line: number,
  vocabulary: readonly VocabularyEntry[],
  drills: readonly ReadingDrill[],
  transcript: readonly TimedTranscriptLine[],
): { why: Repair['why']; entry: VocabularyEntry | null } | null {
  const key = normalizeTerm(meant);
  const entry = vocabulary.find((v) => normalizeTerm(v.term) === key);
  if (entry) return { why: entry.from === 'glossary' ? 'glossary' : 'fact', entry };
  if (drills.some((d) => containsWords(d.text_en.replace(/ \/ /g, ' '), meant))) return { why: 'rehearsed', entry: null };
  if (transcript.some((l, i) => i !== line && containsWords(l.text, meant))) return { why: 'context', entry: null };
  return null;
}

/** Every whole-word occurrence of `heard` in the line, case folded: a misheard word is misheard the same way each time. */
function replaceAll(text: string, heard: string, by: string): string {
  return text.replace(wholeWords(heard), () => by);
}

/** The answer's seconds, from the first answer line's start to the last one's end. */
function answerSeconds(lines: readonly TimedTranscriptLine[]): number | null {
  const start = lines[0]?.startedAt;
  const end = lines[lines.length - 1]?.endedAt;
  if (!start || !end) return null;
  const ms = Date.parse(end) - Date.parse(start);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null;
}

/**
 * The words that differ, without the context a model often copies around
 * them: "Vanguard checks every file edit" → "the guard checks every file
 * edit" is the repair "Vanguard" → "the guard". Words compare case and
 * punctuation folded; what is kept is the line's own spelling.
 */
export function trimRepair(heard: string, meant: string): { heard: string; meant: string } {
  const h = heard.trim().split(/\s+/).filter(Boolean);
  const m = meant.trim().split(/\s+/).filter(Boolean);
  const same = (a: string, b: string) => normalizeTerm(a).replace(/[^\p{L}\p{N}]/gu, '') === normalizeTerm(b).replace(/[^\p{L}\p{N}]/gu, '');
  let start = 0;
  while (start < h.length && start < m.length && same(h[start], m[start])) start++;
  let end = 0;
  while (end < h.length - start && end < m.length - start && same(h[h.length - 1 - end], m[m.length - 1 - end])) end++;
  const strip = (w: string[]) => w.slice(start, w.length - end).join(' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  return { heard: strip(h), meant: strip(m) };
}

export function settleReading(
  raw: unknown,
  params: { setup: InterviewSetup; drills: readonly ReadingDrill[]; transcript: readonly TimedTranscriptLine[] },
): CallReading {
  const { setup, drills, transcript } = params;
  const parsed = RawReadingSchema.safeParse(raw);
  const reading: RawReading = parsed.success ? parsed.data : { turns: [], repairs: [] };
  const vocabulary = callVocabulary(setup);
  const questions = new Map(keyQuestions(setup).map((q) => [q.id, q]));

  // Repairs.
  const meant = transcript.map((l) => l.text);
  const repairs: Repair[] = [];
  const unclear: CallReading['unclear'] = [];
  const rejected: CallReading['rejected'] = [];
  for (const r of reading.repairs) {
    const { heard, meant: wanted } = trimRepair(r.heard, r.meant);
    const entry = transcript[r.line];
    if (!heard || !wanted || normalizeTerm(heard) === normalizeTerm(wanted)) continue;
    if (!entry || entry.role !== 'user') {
      rejected.push({ line: r.line, heard, meant: wanted, reason: 'not_candidate' });
      continue;
    }
    if (wordCount(heard) > REPAIR_MAX_HEARD_WORDS || wordCount(wanted) > REPAIR_MAX_MEANT_WORDS) {
      rejected.push({ line: r.line, heard, meant: wanted, reason: 'too_long' });
      continue;
    }
    if (!wholeWords(heard).test(meant[r.line])) {
      rejected.push({ line: r.line, heard, meant: wanted, reason: 'not_in_line' });
      continue;
    }
    const source = sourceOf(wanted, r.line, vocabulary, drills, transcript);
    const glossaryHit = source?.entry?.heardAs.some((h) => normalizeTerm(h) === normalizeTerm(heard)) ?? false;
    const risk = glossaryHit ? null : swapRisk(heard, wanted, vocabulary);
    if (risk) {
      // A swap that could change what was said is never a recognition fix: the line stays as said.
      rejected.push({ line: r.line, heard, meant: wanted, reason: risk });
      continue;
    }
    if (!glossaryHit && !soundsAlike(heard, wanted)) {
      // A swap that does not sound alike is a content change, not a recognition fix: the line stays as said.
      rejected.push({ line: r.line, heard, meant: wanted, reason: 'not_alike' });
      continue;
    }
    if (!source) {
      // It sounds like something, but nothing the call carries says what: it neither adds nor subtracts.
      if (unclear.filter((u) => u.line === r.line).length >= UNCLEAR_MAX_PER_LINE) {
        rejected.push({ line: r.line, heard, meant: wanted, reason: 'second_unclear' });
        continue;
      }
      unclear.push({ line: r.line, heard });
      meant[r.line] = replaceAll(meant[r.line], heard, `[unclear: "${heard}"]`);
      continue;
    }
    repairs.push({ line: r.line, heard, meant: wanted, why: source.why, say: source.entry?.say ?? null });
    meant[r.line] = replaceAll(meant[r.line], heard, wanted);
  }

  // Turns.
  const byTurn = new Map<number, RawReading['turns'][number]>();
  for (const t of reading.turns) if (!byTurn.has(t.turn)) byTurn.set(t.turn, t);
  const turns = interviewerTurns(transcript);
  const taken = new Set<number>();
  const settled: SettledTurn[] = turns.map(({ turn, line, entry }, i) => {
    const label = byTurn.get(turn);
    const kind = label && (TURN_KINDS as readonly string[]).includes(label.kind) ? (label.kind as TurnKind) : null;
    const nextLine = turns[i + 1]?.line ?? transcript.length;
    const isAnswer = (n: number) => transcript[n]?.role === 'user' && n > line && !taken.has(n);
    let answer = (label?.answer_lines ?? []).filter(isAnswer);
    if (answer.length === 0) {
      answer = [];
      for (let n = line + 1; n < nextLine; n++) if (isAnswer(n)) answer.push(n);
    }
    answer = [...new Set(answer)].sort((a, b) => a - b);
    for (const n of answer) taken.add(n);
    const question = label?.key ? questions.get(label.key.id) : undefined;
    const match = label?.key && (KEY_MATCHES as readonly string[]).includes(label.key.match) ? (label.key.match as KeyMatch) : null;
    const key = kind === 'question' && question && match ? { question, match } : null;
    const answerLines = answer.map((n) => transcript[n]);
    return {
      turn,
      line,
      text: entry.text,
      started_at: entry.startedAt ?? null,
      ended_at: entry.endedAt ?? null,
      kind,
      topic: label?.topic.trim() ?? '',
      asks_for: label?.asks_for.trim() ?? '',
      ask: label?.ask?.trim() || entry.text,
      key,
      answer_lines: answer,
      scored: kind !== null && SCORED_KINDS.includes(kind) && answer.length > 0,
      confirmed: kind === 'statement_expects_confirmation' ? (label?.confirmed ?? null) : null,
      words: answer.reduce((n, a) => n + wordCount(meant[a]), 0),
      seconds: answerSeconds(answerLines),
    };
  });

  return { turns: settled, repairs, unclear, rejected, meant };
}

/** The lesson sections the matched keys test, whole: nothing else of the lesson reaches the judgement. */
export function sectionsForReading<S extends { concept_id: string | null }>(reading: CallReading, sections: readonly S[]): S[] {
  const concepts = new Set(reading.turns.filter((t) => t.scored && t.key).map((t) => t.key!.question.tests));
  return sections.filter((s) => s.concept_id !== null && concepts.has(s.concept_id));
}

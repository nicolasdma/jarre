/**
 * The interviewer's agenda: the runtime keeps the count the voice model
 * cannot keep, and tells it which kind of question comes next.
 *
 * 2026-12-09, session 836f99c5 (guided, Level 3): eleven questions, one
 * follow-up, ten different topics, and the candidate's gap (AWS) asked once and
 * left. The prompt asked for follow-ups; nothing counted them. A Live audio
 * model has no counter, and after the ten-minute socket change it has only the
 * talk as text. So the page keeps the book, as the coding mock keeps the clock
 * (src/lib/coding/mock-runtime.ts), and after each question sends a short
 * private note with the next move and the facts behind it. A move, never a
 * line to say: the interviewer chooses the words.
 *
 * Everything is read from the transcript on each call, so it survives a
 * reconnect, and it is read by words: cheap, late by one answer (the move is
 * planned while the question still sounds, before its answer exists) and
 * sometimes wrong. That is why it decides the structure of the interview (a
 * follow-up, the gap, a curveball, a new topic) and never the content, and why
 * every note leaves the interviewer its own judgement of a vague answer.
 * Design and what is measured: docs/research/2026-12-09-entrevistador-y-trazabilidad.md.
 *
 * Pure and tested (src/lib/interview/__tests__/agenda.test.ts); the component
 * only wires it (src/components/practice/interview-mode.tsx).
 */

import { containsWords } from './call-reading';
import { INTERVIEW_DEPTHS, type InterviewDepth, type InterviewSetup } from './personas';

export const AGENDA_VERSION = 'agenda-1';

export type AgendaMove = 'new_topic' | 'follow_up' | 'gap' | 'return_to_gap' | 'curveball' | 'close';

/** Why the move was chosen: the rule that fired, as a code for the session's timeline. */
export type AgendaWhy =
  | 'opened_topic'
  | 'opened_gap'
  | 'long_answer'
  | 'gap_dodged'
  | 'gap_untouched'
  | 'curveball_due'
  | 'topic_done'
  | 'questions_done';

/** Something the interview can touch: a question of the bank or a gap of the candidate. */
export interface AgendaItem {
  id: string;
  /** How the note names it. */
  label: string;
  /** Words that mean the interviewer is on it. */
  terms: string[];
}

export interface AgendaConfig {
  depth: InterviewDepth;
  /** Questions this interview has (INTERVIEW_DEPTHS). */
  questions: number;
  curveballs: number;
  topics: AgendaItem[];
  gaps: AgendaItem[];
}

export interface AgendaCounts {
  /** Interviewer questions so far, the one just asked included. */
  asked: number;
  followUps: number;
  curveballs: number;
  gapsAsked: number;
  gapReturns: number;
}

export interface PlannedMove {
  /** The question this move is for (1-based): the one after the answer that is about to come. */
  forQuestion: number;
  move: AgendaMove;
  why: AgendaWhy;
  /** The gap or topic the move is about, when it has one. */
  target: string | null;
  counts: AgendaCounts;
  /** What the interviewer is told. English, private, never read aloud. */
  note: string;
}

/** Follow-ups in a row on one topic, by depth. Level 3 takes the second only on an answer with material. */
const FOLLOW_UPS_PER_TOPIC: Record<InterviewDepth, number> = { 1: 0, 2: 1, 3: 2 };
/** Gaps the interviewer opens on its own, and gaps it comes back to when dodged, by depth. */
const GAPS_OPENED: Record<InterviewDepth, number> = { 1: 0, 2: 1, 3: Infinity };
const GAP_RETURNS: Record<InterviewDepth, number> = { 1: 0, 2: 1, 3: Infinity };
/** An answer with this many words has something to dig a second time into. */
const LONG_ANSWER_WORDS = 40;
/** Questions past the depth's count the agenda may spend coming back to a dodged gap. */
const OVERRUN_FOR_GAP = 2;

const STOP_WORDS = new Set(
  'about above after again their there these those which while would could should where when what your with from have this that they them then than into over under between because through during before being both each few more most other some such only very just also tell walk describe explain give does did how why you the and for are was were can will had has not but one two any all out our its his her she him who use used using work worked working team time'.split(
    ' ',
  ),
);

/** The candidate says they have not done it: an honest answer about a gap, not a way around it. */
const ADMITS = /\b(haven'?t|have not|hasn'?t|never|not (much|really|yet|a lot|in production|directly)|no (real |direct |production |hands-on )?experience|don'?t have|didn'?t (use|work|run|deploy)|only (read|played|tried|studied)|limited|new to|still learning|not (my|an) (area|expert|strength))\b/i;

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

function keyTermsOf(text: string): string[] {
  const seen = new Set<string>();
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}+#.]+/u)) {
    const word = w.replace(/^\.+|\.+$/g, '');
    if (word.length >= 4 && !STOP_WORDS.has(word)) seen.add(word);
  }
  return [...seen];
}

/** The agenda of a setup: its bank as topics, the candidate's gaps, and the depth's counts. */
export function agendaConfig(setup: Pick<InterviewSetup, 'depth' | 'questions' | 'learner' | 'curveballCount' | 'keyTerms'>): AgendaConfig {
  const heardAs = new Map(setup.keyTerms.map((k) => [k.term.toLowerCase(), k.heardAs] as const));
  return {
    depth: setup.depth,
    questions: INTERVIEW_DEPTHS[setup.depth].questions,
    curveballs: setup.curveballCount,
    topics: setup.questions.map((q) => ({ id: q.id, label: q.tests, terms: keyTermsOf(`${q.ask} ${q.tests.replace(/[-_]/g, ' ')}`) })),
    gaps: setup.learner.gaps.map((g) => ({ id: g.id, label: g.name, terms: [g.name, ...(heardAs.get(g.name.toLowerCase()) ?? [])] })),
  };
}

function names(text: string, item: AgendaItem): boolean {
  return item.terms.some((t) => containsWords(text, t));
}

/** A topic is on when the question carries two of its words (one, for a topic with one or two). */
function onTopic(text: string, item: AgendaItem): boolean {
  const hits = item.terms.filter((t) => containsWords(text, t)).length;
  return hits >= Math.min(2, item.terms.length) && hits > 0;
}

interface AskedQuestion {
  text: string;
  /** The candidate's words between this question and the next; null while it has none. */
  answer: string | null;
}

/** The interviewer's questions, each with its answer. A line with no question mark is not one. */
export function askedQuestions(transcript: readonly { role: string; text: string }[]): AskedQuestion[] {
  const out: AskedQuestion[] = [];
  for (const line of transcript) {
    if (line.role === 'model') {
      if (line.text.includes('?')) out.push({ text: line.text, answer: null });
    } else if (out.length && line.text.trim()) {
      const last = out[out.length - 1];
      last.answer = last.answer ? `${last.answer} ${line.text}` : line.text;
    }
  }
  return out;
}

function list(items: readonly AgendaItem[], max = 4): string {
  return items
    .slice(0, max)
    .map((i) => i.label)
    .join(', ');
}

const HEAD = "[Interviewer's private note · not from the candidate · never read aloud, never mentioned]";
const UNLESS_VAGUE = 'If that answer is vague or goes around your question, press on it instead: ask for the exact thing that is missing.';

function noteFor(move: AgendaMove, why: AgendaWhy, target: AgendaItem | null, counts: AgendaCounts, config: AgendaConfig, untouched: readonly AgendaItem[]): string {
  const state = `Questions asked: ${counts.asked} of ${config.questions}. Follow-ups so far: ${counts.followUps}.`;
  const after = "After the candidate's next answer, your move:";
  let body: string;
  switch (move) {
    case 'follow_up':
      body =
        why === 'opened_gap' && target
          ? `${after} STAY on ${target.label}, which the candidate is not known to have done. If they say they have not, ask what the nearest thing they have run is, or how they would get there in the first weeks. If they say they have, ask for the concrete case. If they went around it, ask again plainly.`
          : `${after} FOLLOW UP on that answer, on the candidate's own words: an edge case, a failure, a number or the why. Do not change topic yet. ${UNLESS_VAGUE}`;
      break;
    case 'return_to_gap':
      body = `${after} COME BACK to ${target?.label ?? 'the requirement they went around'}: you asked about it earlier and the answer did not say what the candidate has done with it. Ask again in other words, directly, as someone who noticed. ${UNLESS_VAGUE}`;
      break;
    case 'gap':
      body = `${after} open ${target?.label ?? 'a requirement'}: the job needs it and this call has not touched it. Ask about it as it is, also if the candidate seems not to have it. ${UNLESS_VAGUE}`;
      break;
    case 'curveball':
      body = `${after} one of your curveballs that has not come up yet, where it fits. ${UNLESS_VAGUE}`;
      break;
    case 'close':
      body = `${after} the interview has what it needs. ${UNLESS_VAGUE} Otherwise close the call as your instructions say.`;
      break;
    default:
      body = `${after} a NEW topic${untouched.length ? `. Not touched yet: ${list(untouched)}` : ''}. ${UNLESS_VAGUE}`;
  }
  return `${HEAD}\n${state}\n${body}`;
}

/**
 * The move for the question after the one just asked, or null when there is
 * nothing to plan: the interviewer's last line was not a question, the
 * candidate is already answering, or this question already has its move.
 * `planned` is every move returned so far in this call, in order.
 */
export function planMove(config: AgendaConfig, transcript: readonly { role: string; text: string }[], planned: readonly PlannedMove[]): PlannedMove | null {
  const last = transcript[transcript.length - 1];
  if (!last || last.role !== 'model' || !last.text.includes('?')) return null;
  const asked = askedQuestions(transcript);
  const n = asked.length;
  if (planned.some((p) => p.forQuestion === n + 1)) return null;

  // What each question was: the move planned for it (the first one opens a topic).
  const moveOf = (q: number): PlannedMove | null => planned.find((p) => p.forQuestion === q) ?? null;
  const kindOf = (q: number): AgendaMove => moveOf(q)?.move ?? 'new_topic';

  // Gaps: where each was asked, and whether the answer went around it.
  const gapAsked = new Map<string, number>();
  asked.forEach((q, i) => {
    for (const g of config.gaps) if (!gapAsked.has(g.id) && names(q.text, g)) gapAsked.set(g.id, i + 1);
  });
  const returned = new Set(planned.filter((p) => p.move === 'return_to_gap' && p.target).map((p) => p.target as string));
  const dodged = config.gaps.filter((g) => {
    const at = gapAsked.get(g.id);
    if (!at || returned.has(g.id)) return false;
    // The follow-up on a gap already stays on it: a gap is dodged only when every answer since went around it.
    const answers = asked.slice(at - 1, n - 1).map((q) => q.answer);
    return answers.length > 0 && answers.every((a) => a !== null && !names(a, g) && !ADMITS.test(a));
  });
  const untouchedGaps = config.gaps.filter((g) => !gapAsked.has(g.id));
  const untouchedTopics = config.topics.filter((t) => !asked.some((q) => onTopic(q.text, t)));

  const counts: AgendaCounts = {
    asked: n,
    followUps: planned.filter((p) => p.forQuestion <= n && p.move === 'follow_up').length,
    curveballs: planned.filter((p) => p.forQuestion <= n && p.move === 'curveball').length,
    gapsAsked: gapAsked.size,
    gapReturns: returned.size,
  };

  // Follow-ups in a row that end at the question just asked.
  let digs = 0;
  for (let q = n; q >= 2 && kindOf(q) === 'follow_up'; q--) digs += 1;
  // The question that opened what the interviewer is on now.
  const opener = n - digs;
  const openerAnswer = asked[opener - 1]?.answer ?? null;
  const currentGap = config.gaps.find((g) => gapAsked.get(g.id) === opener) ?? null;
  const curveballsLeft = config.curveballs - counts.curveballs;
  const gapsToOpen = Math.max(0, Math.min(GAPS_OPENED[config.depth], config.gaps.length) - counts.gapsAsked);
  const remaining = config.questions - n;
  const owed = curveballsLeft + Math.min(gapsToOpen, untouchedGaps.length);

  const make = (move: AgendaMove, why: AgendaWhy, target: AgendaItem | null): PlannedMove => ({
    forQuestion: n + 1,
    move,
    why,
    target: target?.id ?? null,
    counts,
    note: noteFor(move, why, target, counts, config, untouchedTopics),
  });

  const canReturn = dodged.length > 0 && returned.size < GAP_RETURNS[config.depth] && kindOf(n) !== 'return_to_gap';
  if (remaining <= 0) {
    return canReturn && n < config.questions + OVERRUN_FOR_GAP ? make('return_to_gap', 'gap_dodged', dodged[0]) : make('close', 'questions_done', null);
  }
  if (canReturn) return make('return_to_gap', 'gap_dodged', dodged[0]);

  const perTopic = FOLLOW_UPS_PER_TOPIC[config.depth];
  // Coming back to a gap is already the second look at it: the next question is a fresh one.
  const cameBack = kindOf(n) === 'return_to_gap';
  if (cameBack) digs = perTopic;
  if (digs === 0 && perTopic > 0) return make('follow_up', currentGap ? 'opened_gap' : 'opened_topic', currentGap);
  // A second one only where there is material, and only while what is owed (curveballs, gaps) still fits.
  if (digs > 0 && digs < perTopic && remaining > owed && openerAnswer !== null && words(openerAnswer).length >= LONG_ANSWER_WORDS) {
    return make('follow_up', 'long_answer', null);
  }

  // A gap or a curveball opens only after an ordinary topic did, so the interview's own questions keep
  // coming between the surprises. Digging wins over the count of curveballs: a deep interview may
  // not throw them all.
  const mayOpenSpecial = kindOf(cameBack ? n : opener) === 'new_topic';
  if (mayOpenSpecial && untouchedGaps.length > 0 && gapsToOpen > 0 && n * 3 >= config.questions) return make('gap', 'gap_untouched', untouchedGaps[0]);
  if (mayOpenSpecial && curveballsLeft > 0 && n >= 2) return make('curveball', 'curveball_due', null);
  return make('new_topic', 'topic_done', null);
}

/** What the timeline keeps of a move (voice_sessions.client_diag, `agenda_move`): codes and counts. */
export function moveDiag(move: PlannedMove): Record<string, number | string> {
  return {
    q: move.forQuestion,
    move: move.move,
    why: move.why,
    ...(move.target ? { target: move.target } : {}),
    asked: move.counts.asked,
    followUps: move.counts.followUps,
    curveballs: move.counts.curveballs,
    gapReturns: move.counts.gapReturns,
  };
}

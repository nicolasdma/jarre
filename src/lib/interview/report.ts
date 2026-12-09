/**
 * Interview mock, the report's second half: judging the answers and closing
 * the report.
 *
 * The written report is the only feedback of the mock: the interviewer never
 * evaluates out loud (owner, 2026-11-16). It runs after the reading of the
 * call (call-reading.ts, steps A and B) in two more steps
 * (docs/research/2026-12-08-evaluador-entrevistas.md §6):
 *
 * - C, the judgement (one model call): per scored turn, whether the answer
 *   was direct and concrete, the one to three points THIS question as asked
 *   needs and whether each was said, what of the key would add without being
 *   required, an order problem, and every claim about the candidate's own
 *   experience or how something works, with a verdict and the ids that back
 *   it. It reads the text the candidate meant, never the raw transcript, and
 *   only the key questions the call matched.
 * - D, the close (code): the score from fixed anchors, the total over scored
 *   turns only, and the guarantees: a claim is "contradicted" or an
 *   "overclaim" only when the cited item itself goes against it (a gap whose
 *   name the claim says, or at least three words quoted literally from a
 *   fact, a key or a lesson section that the claim does not itself say);
 *   otherwise an own-experience claim is "unverified" and a technical one goes
 *   to "check this", never scored; with no learner facts nothing about the
 *   learner's own experience can be false; an essential point that rests on a
 *   span the recognizer garbled counts neither for nor against; "say it
 *   clearly" comes from the accepted recognition repairs, so what is there is
 *   never also scored; a language note that quotes a repaired span or words
 *   never said is dropped; practice drills are only the lesson's.
 *
 * It replaces a one-step report that scored every answer against the full
 * answer key (2026-12-08: a 30-second answer capped at 2/3, small talk scored,
 * real experience outside the key called invented, "the guard" heard as
 * "Vanguard" criticized as content).
 */

import { z } from 'zod';
import type { InterviewSetup } from './personas';
import { callVocabulary, learnerForPrompt, learnerIds, normalizeTerm } from './learner';
import type { CallReading, ReadingDrill, SettledTurn } from './call-reading';

/** Version of the report's two prompts, stored with every report. */
export const INTERVIEW_REPORT_VERSION = 'interview-report-2026-12-08b';

export interface ReportSection {
  title: string;
  content: string;
  concept_id: string | null;
}

export const CLAIM_VERDICTS = ['supported', 'unverified', 'doubtful', 'contradicted', 'overclaim'] as const;
export type ClaimVerdict = (typeof CLAIM_VERDICTS)[number];

const PRACTICE_MAX = 3;
/** Essential points of a question as asked (a must-know asked as such has its whole canonical list). */
const ESSENTIAL_MAX = 3;
/** Words of literal evidence a fact, key or section must give to call a claim false. */
export const EVIDENCE_MIN_WORDS = 3;
/** The mark call-reading.ts leaves where the recognizer could not be understood. */
const UNCLEAR_MARK = '[unclear: "';

/** The id a lesson section is cited by. */
export function sectionRef(conceptId: string): string {
  return `section:${conceptId}`;
}

// ---------------------------------------------------------------------------
// Step C: the judgement (one model call)
// ---------------------------------------------------------------------------

function turnForPrompt(t: SettledTurn, reading: CallReading, drillText: Map<string, string>): string {
  const lines = [`TURN ${t.turn}`, `The interviewer said: "${t.text}"`, `In short: ${t.ask}`];
  if (t.key) {
    const q = t.key.question;
    const fullList = q.kind === 'must_know' && t.key.match === 'same_question';
    const how =
      t.key.match === 'same_question'
        ? 'the same question'
        : q.kind === 'must_know'
          ? 'the same topic: what must be known by heart on it, so the essential points come from these key points, the ones this question touches'
          : 'the same topic, a different question: reference material, not a checklist';
    lines.push(`Key: ${q.id} (${q.kind}, ${how})`, `Key points: ${q.key_points.join('; ')}`);
    if (q.misconceptions.length) lines.push(`Misconceptions to catch: ${q.misconceptions.join('; ')}`);
    const canonical = fullList && q.drill ? drillText.get(q.drill) : undefined;
    if (canonical) lines.push(`MUST KNOW, asked as such: every item of this canonical answer is essential: ${canonical}`);
  } else {
    lines.push('Key: none (judge by what this question, for this job, needs to hear)');
  }
  const answer = t.answer_lines.map((n) => reading.meant[n]).join(' ');
  lines.push(`Answer (${t.words} words${t.seconds !== null ? `, ${t.seconds} s` : ''}): ${answer}`);
  return lines.join('\n');
}

export function buildJudgementMessages(params: {
  setup: InterviewSetup;
  reading: CallReading;
  drills: readonly ReadingDrill[];
  sections: readonly ReportSection[];
}): { system: string; user: string } {
  const { setup, reading, drills, sections } = params;
  const presentation = setup.mode === 'presentation';
  // A presentation is rehearsed by someone who is not the owner (owner, 2026-11-17: a Colombian
  // clinical trial assistant), so its texts are in neutral Spanish, not rioplatense.
  const spanish = presentation ? 'neutral Latin American Spanish (tú, never vos)' : 'rioplatense Spanish (vos)';
  const drillText = new Map(drills.map((d) => [d.slug, d.text_en.replace(/ \/ /g, ' ')]));
  const scored = reading.turns.filter((t) => t.scored);
  const learner = learnerForPrompt(setup.learner);

  const system = `You judge the answers of ${presentation ? 'a rehearsal of a short work presentation and the questions after it' : 'a mock job interview'} that a Spanish speaker just did in English, to prepare the real one. You are demanding and fair: an error you leave out is repeated on the real call, and a fault you invent teaches the wrong thing.

Each answer below is the text the candidate MEANT: recognition errors were already repaired, and a span marked [unclear: "…"] was not understood. An [unclear] span never counts for or against the candidate: an essential point that depends on one is marked "unclear": true and is left out. The interviewer gave no feedback during the call.

Return JSON only:
{"summary": "2 or 3 sentences in ${spanish}, no em dash: how it went and the one thing to fix first",
 "turns": [{"turn": <n>, "direct": true|false, "concrete": true|false, "essential": [{"point": "<short, English>", "names": ["<a name the point requires, as written>"], "said": true|false, "unclear": true|false}], "could_add": ["<short, English>"], "order_problem": "<short, English>" | null, "good": "<one line in Spanish: the specific thing that was right, or empty>", "better": "<how to say it: the answer as it should sound on the call, English, one or two short spoken sentences>"}],
 "claims": [{"turn": <n>, "said": "<the claim, quoted or close>", "own_experience": true|false, "verdict": "supported" | "unverified" | "doubtful" | "contradicted" | "overclaim", "refs": ["<ids>"], "evidence": "<for contradicted or overclaim against a fact, a key or a section: at least ${EVIDENCE_MIN_WORDS} words of it, copied exactly, that the claim goes against>", "right": "<for contradicted or overclaim: the true version, one sentence, English>", "central": true|false}],
 "language": [{"said": "<exact words they said>", "say": "<the correction>", "times": <n>}],
 "practice": [{"drill": "<a slug from DRILLS>", "why": "<one line in Spanish>"}]}

How to judge each turn (one entry per TURN below, nothing else). Read the interviewer's own words: they decide what was asked.
- "direct": it answers what the interviewer asked. An answer that takes the question its own way but answers it is direct; false only when it answers something else or dodges.
- "concrete": it gives a mechanism (the steps they take, how a thing works), a case or a number, not only a principle or an intention.
- "essential": what THIS question, as it was asked, needs to hear: 1 to ${ESSENTIAL_MAX} points. A strong spoken answer lasts 30 to 60 seconds and carries two or three ideas with one proof; never ask for more than that. When the question asks for specific names ("what specific hooks", "which tools"), naming them is essential. Only a MUST KNOW question asked as such makes every item of its canonical answer essential.
- "names": the names a point is about (a tool, a hook event, a law, a contract, a product): the point counts as said only if each name is in the answer, so describing what a thing does without naming it when the question asks for it is not saying it. [] when the point is an idea, not a name.
- "unclear": true only when whether the point was said depends on an [unclear] span.
- "could_add": other points of the key that would make the answer stronger. They never lower the score.
- A key marked "the same topic, a different question" is reference material for that turn, not a list to meet.
- "order_problem": only when the order hurts the answer (for example, it opens with the gap instead of the closest real work); null otherwise.

Claims: every claim the candidate makes about their own experience (what they built, used, measured, learned) and every claim about how something technical works. Read each sentence as it was said: two clauses joined by "and" are two claims, each about its own subject.
- "supported": a fact, a drill or the lesson backs it, or (a technical claim) it is correct. "refs": the fact id, the key id or the section id, when one backs it.
- "unverified": an own-experience claim that is plausible and nothing contradicts. The absence of a fact is NOT a contradiction: experience that is not in the list is "unverified", never invented.
- "doubtful": a technical claim that looks wrong but that nothing given here (a key, a lesson section) settles; "right": what you believe is true.
- "contradicted": it clashes with a gap, a fact, a lesson section, or is a misconception of the key. "refs": the gap id, the fact id, the key id or the section id; "right": the true version.
- "overclaim": it goes further than a fact allows: more depth, scale or time than the fact says, or the past tense for something that is a gap or a plan ("I learned X" when X is a gap). "refs" and "right" as above.
- Against a gap, the claim must name it. Against a fact, a key or a section, "evidence" copies at least ${EVIDENCE_MIN_WORDS} words of it, exactly, that the claim goes against: a fact that backs the claim is never evidence against it, and the claim's own words are not evidence.
- "central": the claim is what the answer rests on, not said in passing.

"language": the 3 to 5 English errors that matter most, recurring ones first, quoting only words they actually said; never a [unclear] span.
"practice": ${drills.length ? `exactly ${PRACTICE_MAX} drills that fix the biggest gaps, by slug from DRILLS. Never invent a slug.` : 'an empty list: this lesson has no drills.'}`;

  const user = [
    `INTERVIEWER: ${setup.persona.name}, ${setup.persona.role}.`,
    setup.context ? `SITUATION: ${setup.context}` : '',
    setup.style === 'real-call' && setup.posting ? `JOB POSTING: ${setup.posting}` : '',
    learner || 'ABOUT THE CANDIDATE: no facts were given, so no claim about their own experience can be contradicted.',
    drills.length ? `DRILLS (slug: title):\n${drills.map((d) => `- ${d.slug}: ${d.title}`).join('\n')}` : '',
    sections.length ? `LESSON (the sections the matched questions test, id in brackets):\n${sections.map((s) => `### [${sectionRef(s.concept_id ?? '')}] ${s.title}\n${s.content}`).join('\n\n')}` : '',
    `TURNS TO JUDGE:\n${scored.map((t) => turnForPrompt(t, reading, drillText)).join('\n\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return { system, user };
}

const RawJudgementSchema = z.object({
  summary: z.string().default(''),
  turns: z
    .array(
      z.object({
        turn: z.coerce.number().int().min(1),
        direct: z.boolean().default(false),
        concrete: z.boolean().default(false),
        essential: z
          .array(z.object({ point: z.string(), names: z.array(z.string()).default([]), said: z.boolean().default(false), unclear: z.boolean().default(false) }))
          .default([]),
        could_add: z.array(z.string()).default([]),
        order_problem: z.string().nullish(),
        good: z.string().default(''),
        better: z.string().default(''),
      }),
    )
    .default([]),
  claims: z
    .array(
      z.object({
        turn: z.coerce.number().int().min(1),
        said: z.string(),
        own_experience: z.boolean().default(false),
        verdict: z.string(),
        refs: z.array(z.string()).default([]),
        evidence: z.string().default(''),
        right: z.string().default(''),
        central: z.boolean().default(false),
      }),
    )
    .default([]),
  language: z.array(z.object({ said: z.string(), say: z.string(), times: z.coerce.number().int().min(1).default(1) })).default([]),
  practice: z.array(z.object({ drill: z.string(), why: z.string().default('') })).default([]),
});

export type RawJudgement = z.infer<typeof RawJudgementSchema>;

/**
 * Why a raw judgement cannot be settled, or null when it can: it is not the
 * JSON asked for, or it has no entry for a scored turn (which would score
 * that answer 0 for the model's omission, not the candidate's).
 */
export function judgementProblem(raw: unknown, reading: CallReading): string | null {
  const parsed = RawJudgementSchema.safeParse(raw);
  if (!parsed.success) return 'the judgement is not the JSON asked for';
  const judged = new Set(parsed.data.turns.map((t) => t.turn));
  const missing = reading.turns.filter((t) => t.scored && !judged.has(t.turn)).map((t) => t.turn);
  return missing.length ? `the judgement left scored turns out (${missing.join(', ')})` : null;
}
type JudgedTurn = RawJudgement['turns'][number];

// ---------------------------------------------------------------------------
// Step D: the close (code)
// ---------------------------------------------------------------------------

const score = z.number().int().min(0).max(3);

export const InterviewReportSchema = z.object({
  /** Two or three sentences in Spanish: how the call went and the one thing to fix first. */
  summary: z.string(),
  /** Sum of the scores of the scored turns, and 3 per scored turn. */
  total: z.number().int().min(0),
  max: z.number().int().min(0),
  questions: z.array(
    z.object({
      turn: z.number().int(),
      question: z.string(),
      /** 0: not answered or its center is false, 1: weak, 2: right but something essential missing, 3: complete. */
      score,
      good: z.string(),
      /** Essential points not said. */
      missing: z.array(z.string()),
      /** Points that would add; they did not lower the score. */
      could_add: z.array(z.string()),
      /** When the order hurt the answer (it opened with the gap): it caps the score at 2. */
      order_problem: z.string().nullable(),
      better: z.string(),
    }),
  ),
  /** Claims that a fact, a gap or the key contradicts, or that go further than a fact: always with the ids that say so. */
  claims: z.array(
    z.object({ turn: z.number().int(), said: z.string(), verdict: z.enum(['contradicted', 'overclaim']), right: z.string(), refs: z.array(z.string()) }),
  ),
  /** Own-experience claims nothing backs: be ready to back them with a case. */
  unverified: z.array(z.object({ turn: z.number().int(), said: z.string() })),
  /** Technical claims that look wrong but nothing in the lesson settles: worth checking. Never scored. */
  to_check: z.array(z.object({ turn: z.number().int(), said: z.string(), right: z.string() })),
  must_know: z.array(z.object({ topic: z.string(), missing: z.array(z.string()) })),
  /** What the recognizer wrote instead of what was meant (`say` null: it could not tell what). Never scored. */
  terms: z.array(z.object({ heard: z.string(), say: z.string().nullable() })),
  language: z.array(z.object({ said: z.string(), say: z.string(), times: z.number().int().min(1) })),
  practice: z.array(z.object({ drill: z.string(), why: z.string() })),
  /** Statements that expected a yes and did not get it. */
  unconfirmed: z.array(z.object({ turn: z.number().int(), said: z.string() })),
});

export type InterviewReport = z.infer<typeof InterviewReportSchema>;

interface SettledClaim {
  turn: number;
  said: string;
  verdict: ClaimVerdict;
  right: string;
  refs: string[];
  central: boolean;
  own_experience: boolean;
}

/**
 * The score from fixed anchors (the same idea as settleRating in
 * src/lib/practice/recall-eval.ts: the model describes, code scores).
 * 3: direct, concrete, everything essential said, nothing false.
 * 2: direct but an essential point missing, or nothing concrete, or an order problem.
 * 1: more than half of the essential missing, or generic and incomplete.
 * 0: did not answer what was asked.
 * A contradicted claim at the center makes it 0; an overclaim at the center
 * caps it at 1; either one said in passing caps it at 2.
 */
export function settleScore(
  judged: { direct: boolean; concrete: boolean; essential: readonly { said: boolean }[]; order_problem?: string | null },
  claims: readonly Pick<SettledClaim, 'verdict' | 'central'>[] = [],
): number {
  if (!judged.direct) return 0;
  const total = judged.essential.length;
  const said = judged.essential.filter((e) => e.said).length;
  const missing = total - said;
  let s: number;
  if (total > 0 && said * 2 < total) s = 1;
  else if (!judged.concrete && missing > 0) s = 1;
  else if (missing > 0 || !judged.concrete || judged.order_problem) s = 2;
  else s = 3;
  for (const c of claims) {
    if (c.verdict === 'contradicted') s = Math.min(s, c.central ? 0 : 2);
    else if (c.verdict === 'overclaim') s = Math.min(s, c.central ? 1 : 2);
  }
  return s;
}

/** Whether `said` overlaps a repaired or unclear span of the call. */
function touchesRepair(said: string, reading: CallReading): boolean {
  const text = normalizeTerm(said);
  return [...reading.repairs.flatMap((r) => [r.heard, r.meant]), ...reading.unclear.map((u) => u.heard)].some((span) => {
    const s = normalizeTerm(span);
    return s.length > 0 && (text.includes(s) || s.includes(text));
  });
}

/** Text folded for a literal check: case, accents and punctuation out. */
function plain(text: string): string {
  return normalizeTerm(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** What each citable id says: a fact's text and names, a key question's points, a lesson section's text. Gaps are cited by name. */
function citableTexts(setup: InterviewSetup, scored: readonly SettledTurn[], sections: readonly ReportSection[]): Map<string, string> {
  const texts = new Map<string, string>();
  for (const f of setup.learner.facts) texts.set(f.id, plain([f.text, ...f.names].join(' ')));
  for (const t of scored) {
    if (t.key) texts.set(t.key.question.id, plain([t.key.question.ask, ...t.key.question.key_points, ...t.key.question.misconceptions].join(' ')));
  }
  for (const s of sections) if (s.concept_id) texts.set(sectionRef(s.concept_id), plain(`${s.title} ${s.content}`));
  return texts;
}

/** `needle` as whole words inside `haystack`, both already plain. */
function hasPlainWords(haystack: string, needle: string): boolean {
  return needle.length > 0 && ` ${haystack} `.includes(` ${needle} `);
}

/**
 * Whether a cited item itself goes against the claim. A gap: the claim names
 * it. A fact, a key or a section: at least EVIDENCE_MIN_WORDS words quoted
 * literally from it. Against a fact, the quote must also be words the claim
 * does not say: a fact that shares the claim's words backs it. (A key's
 * misconception is quoted by the very claim that repeats it, so there the
 * overlap is the point.)
 */
function groundedAgainst(
  ref: string,
  claim: { said: string; evidence: string },
  cited: { texts: ReadonlyMap<string, string>; gaps: ReadonlyMap<string, string>; facts: ReadonlySet<string> },
): boolean {
  const gap = cited.gaps.get(ref);
  if (gap !== undefined) return hasPlainWords(plain(claim.said), plain(gap));
  const text = cited.texts.get(ref);
  const evidence = plain(claim.evidence);
  if (!text || evidence.split(' ').length < EVIDENCE_MIN_WORDS || !hasPlainWords(text, evidence)) return false;
  return !cited.facts.has(ref) || !hasPlainWords(plain(claim.said), evidence);
}

function settleClaims(raw: RawJudgement['claims'], scored: readonly SettledTurn[], setup: InterviewSetup, sections: readonly ReportSection[]): SettledClaim[] {
  const hasLearner = learnerIds(setup.learner).size > 0;
  const texts = citableTexts(setup, scored, sections);
  const gaps = new Map(setup.learner.gaps.map((g) => [g.id, g.name]));
  const cited = { texts, gaps, facts: new Set(setup.learner.facts.map((f) => f.id)) };
  const keyOf = new Map(scored.map((t) => [t.turn, t.key?.question.id]));
  return raw
    .filter((c) => keyOf.has(c.turn) && c.said.trim())
    .map((c) => {
      const verdict = (CLAIM_VERDICTS as readonly string[]).includes(c.verdict) ? (c.verdict as ClaimVerdict) : 'unverified';
      // A ref is an id of the learner, a section the judgement saw, or the key this turn matched.
      const refs = c.refs.filter((r) => (texts.has(r) || gaps.has(r)) && (r === keyOf.get(c.turn) || !scored.some((t) => t.key?.question.id === r)));
      let settled = verdict;
      if (verdict === 'contradicted' || verdict === 'overclaim') {
        // False only when a cited item itself goes against the claim, and never about the
        // learner's own experience when the lesson has no facts about the learner.
        const grounded = refs.some((r) => groundedAgainst(r, c, cited));
        if (!grounded || (c.own_experience && !hasLearner)) settled = c.own_experience ? 'unverified' : 'doubtful';
      }
      if (settled === 'doubtful' && c.own_experience) settled = 'unverified';
      if (settled === 'supported' && refs.length === 0 && c.own_experience) settled = 'unverified';
      return { turn: c.turn, said: c.said.trim(), verdict: settled, right: c.right.trim(), refs, central: c.central, own_experience: c.own_experience };
    });
}

/** Common abbreviations written with dots that name nothing. */
const NOT_NAMES = new Set(['e.g', 'i.e', 'a.m', 'p.m']);

/**
 * The technical names a point writes: an acronym ("BAA", "PHI"), a word with
 * a capital inside it ("PreToolUse"), or a dotted name ("CLAUDE.md"). A point
 * that writes one is about that name, whatever "names" the model filled in:
 * the live run of 2026-12-08 listed "PreToolUse guard on edits…" with no names
 * and called it said for an answer that only said "the guard".
 */
export function technicalNames(point: string): string[] {
  const found = point.match(/[\p{L}\p{N}][\p{L}\p{N}._-]*[\p{L}\p{N}]/gu) ?? [];
  return [
    ...new Set(
      found.filter(
        (w) => !NOT_NAMES.has(w.toLowerCase()) && (/^\p{Lu}{2,}\p{Ll}*$/u.test(w) || /^\p{L}+\p{Lu}[\p{L}]*$/u.test(w.replace(/^\p{Lu}/u, 'a')) || /\p{L}\.\p{L}/u.test(w)),
      ),
    ),
  ];
}

/** Whether consecutive words of the plain text start with the letters of the acronym: "row level security" spells RLS. */
function spellsAcronym(plainText: string, acronym: string): boolean {
  const letters = acronym.toLowerCase();
  const initials = plainText.split(' ').map((w) => w[0] ?? '').join('');
  return letters.length >= 3 && initials.includes(letters);
}

/**
 * Whether the answer says `name`: as whole words, or (for a name of five or
 * more letters) with its spaces and dots folded ("PG Vector" says pgvector),
 * or as one of the sounds the glossary gives for it, or (an acronym) spelled
 * out ("business associate agreement" says BAA).
 */
function answerSays(answer: string, name: string, heardAs: ReadonlyMap<string, readonly string[]>): boolean {
  const text = ` ${plain(answer)} `;
  if (/^\p{Lu}{2,}$/u.test(name) && spellsAcronym(plain(answer), name)) return true;
  const forms = [name, ...(heardAs.get(normalizeTerm(name)) ?? [])];
  return forms.some((form) => {
    const p = plain(form);
    if (!p) return false;
    if (text.includes(` ${p} `)) return true;
    const squeezed = p.replace(/ /g, '');
    return squeezed.length >= 5 && text.replace(/ /g, '').includes(squeezed);
  });
}

/**
 * An essential point that is about names counts as said only if every name is
 * in the answer (the names the model gave and the technical names the point
 * writes); one that rests on an [unclear] span (and the answer has one) is
 * left out: it counts neither for nor against.
 */
function essentialSaid(essential: JudgedTurn['essential'], answer: string, heardAs: ReadonlyMap<string, readonly string[]>): JudgedTurn['essential'] {
  const garbled = answer.includes(UNCLEAR_MARK);
  return essential
    .filter((e) => !(e.unclear && garbled))
    .map((e) => {
      const names = [...new Set([...e.names, ...technicalNames(e.point)])];
      return { ...e, names, said: e.said && names.every((n) => !plain(n) || answerSays(answer, n, heardAs)) };
    });
}

export function settleReport(params: {
  raw: unknown;
  reading: CallReading;
  setup: InterviewSetup;
  drillSlugs: ReadonlySet<string>;
  /** The sections the judgement saw: they can be cited. */
  sections: readonly ReportSection[];
}): InterviewReport {
  const { reading, setup, drillSlugs, sections } = params;
  const parsed = RawJudgementSchema.safeParse(params.raw);
  const judgement: RawJudgement = parsed.success ? parsed.data : { summary: '', turns: [], claims: [], language: [], practice: [] };
  const scored = reading.turns.filter((t) => t.scored);
  const judgedByTurn = new Map<number, JudgedTurn>();
  for (const j of judgement.turns) if (!judgedByTurn.has(j.turn)) judgedByTurn.set(j.turn, j);
  const claims = settleClaims(judgement.claims, scored, setup, sections);
  const heardAs = new Map(callVocabulary(setup).map((v) => [normalizeTerm(v.term), v.heardAs]));

  const questions: InterviewReport['questions'] = scored.map((t) => {
    const raw = judgedByTurn.get(t.turn);
    const j = raw ? { ...raw, essential: essentialSaid(raw.essential, t.answer_lines.map((n) => reading.meant[n]).join(' '), heardAs) } : undefined;
    return {
      turn: t.turn,
      question: t.ask,
      score: j ? settleScore(j, claims.filter((c) => c.turn === t.turn)) : 0,
      good: j?.good.trim() ?? '',
      missing: (j?.essential ?? []).filter((e) => !e.said).map((e) => e.point.trim()).filter(Boolean),
      could_add: (j?.could_add ?? []).map((x) => x.trim()).filter(Boolean),
      order_problem: j?.order_problem?.trim() || null,
      better: j?.better.trim() ?? '',
    };
  });

  const mustKnow = scored
    .filter((t) => t.key?.question.kind === 'must_know' && t.key.match === 'same_question')
    .map((t) => ({ topic: t.key!.question.ask, missing: questions.find((q) => q.turn === t.turn)?.missing ?? [] }));

  const meantText = normalizeTerm(scored.flatMap((t) => t.answer_lines.map((n) => reading.meant[n])).join(' '));
  const language = judgement.language
    .map((l) => ({ said: l.said.trim(), say: l.say.trim(), times: l.times }))
    .filter((l) => l.said && l.say && meantText.includes(normalizeTerm(l.said)) && !touchesRepair(l.said, reading));

  const seen = new Set<string>();
  const practice = judgement.practice
    .filter((p) => drillSlugs.has(p.drill) && !seen.has(p.drill) && seen.add(p.drill))
    .slice(0, PRACTICE_MAX)
    .map((p) => ({ drill: p.drill, why: p.why.trim() }));

  const terms: InterviewReport['terms'] = [];
  const termSeen = new Set<string>();
  for (const r of reading.repairs) {
    const key = `${normalizeTerm(r.heard)}>${normalizeTerm(r.meant)}`;
    if (termSeen.has(key)) continue;
    termSeen.add(key);
    terms.push({ heard: r.heard, say: r.say ? `${r.meant} (${r.say})` : r.meant });
  }
  for (const u of reading.unclear) terms.push({ heard: u.heard, say: null });

  return InterviewReportSchema.parse({
    summary: judgement.summary.trim(),
    total: questions.reduce((n, q) => n + q.score, 0),
    max: questions.length * 3,
    questions,
    claims: claims
      .filter((c) => c.verdict === 'contradicted' || c.verdict === 'overclaim')
      .map(({ turn, said, verdict, right, refs }) => ({ turn, said, verdict, right, refs })),
    unverified: claims.filter((c) => c.verdict === 'unverified' && c.own_experience).map(({ turn, said }) => ({ turn, said })),
    to_check: claims.filter((c) => c.verdict === 'doubtful' && !c.own_experience).map(({ turn, said, right }) => ({ turn, said, right })),
    must_know: mustKnow,
    terms,
    language,
    practice,
    unconfirmed: reading.turns
      .filter((t) => t.kind === 'statement_expects_confirmation' && t.confirmed === false)
      .map((t) => ({ turn: t.turn, said: t.text })),
  });
}

/** The candidate must have answered at least once for a report to mean anything. */
export function hasAnswers(transcript: readonly { role: 'user' | 'model'; text: string }[]): boolean {
  return transcript.some((l) => l.role === 'user' && l.text.trim().split(/\s+/).length >= 3);
}

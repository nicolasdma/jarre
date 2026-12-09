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
 *   turns only, and the guarantees. What the learner says about their own
 *   work is true (owner, 2026-12-09) and the facts are never complete, so a
 *   claim about the learner's own experience is "contradicted" or an
 *   "overclaim" only against what the lesson's author explicitly rules out: a
 *   gap whose name the claim says, or a fact's `never_say` wording that the
 *   claim says (learner.ts `saysForbidden`). A fact's text never goes against
 *   a claim: what a claim adds to it is at most "unverified". A technical
 *   claim is false only with at least three words quoted literally from the
 *   key or a lesson section; otherwise it goes to "check this", never scored.
 *   With no learner block nothing about the learner's own experience can be
 *   false. An essential point counts as said only with the proper names it is
 *   about (a tool, a file, a hook event, a project) and the interviewer did
 *   not already say in the question; an acronym can be said
 *   in the candidate's own plain words, quoted from the answer ("patient
 *   data" says PHI). A point that rests on a span the recognizer garbled
 *   counts neither for nor against; a question that names a gap of the
 *   learner carries no order problem (the gap said first is the right answer
 *   to it); "say it clearly" comes from the accepted
 *   recognition repairs, so what is there is never also scored; a language
 *   note that quotes a repaired span or words never said is dropped; practice
 *   drills are only the lesson's. A question whose answer did not reach the
 *   transcript (call-reading.ts `unheard`) is never judged or scored: it is
 *   listed as not heard, once per question however many times it was asked,
 *   out of the total and the maximum; and the report says when candidate
 *   lines came back in another language than the call's.
 *
 * It replaces a one-step report that scored every answer against the full
 * answer key (2026-12-08: a 30-second answer capped at 2/3, small talk scored,
 * real experience outside the key called invented, "the guard" heard as
 * "Vanguard" criticized as content).
 */

import { z } from 'zod';
import type { InterviewSetup } from './personas';
import { callVocabulary, learnerForPrompt, learnerIds, normalizeTerm, saysForbidden, type LearnerFact } from './learner';
import type { CallReading, ReadingDrill, SettledTurn } from './call-reading';
import { readLanguage } from '../voice/transcript-language';

/** Version of the report's two prompts, stored with every report. */
export const INTERVIEW_REPORT_VERSION = 'interview-report-2026-12-09b';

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
/** Words of literal evidence a key or a lesson section must give to call a technical claim false. */
export const EVIDENCE_MIN_WORDS = 3;
/** Words a quote must have to say an acronym in plain words: one word names nothing. */
export const IN_WORDS_MIN = 2;
/** The mark call-reading.ts leaves where the recognizer could not be understood. */
const UNCLEAR_MARK = '[unclear: "';

/** The id a lesson section is cited by. */
export function sectionRef(conceptId: string): string {
  return `section:${conceptId}`;
}

/** Text folded for a literal check: case, accents and punctuation out. */
function plain(text: string): string {
  return normalizeTerm(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** `needle` as whole words inside `haystack`, both already plain. */
function hasPlainWords(haystack: string, needle: string): boolean {
  return needle.length > 0 && ` ${haystack} `.includes(` ${needle} `);
}

/**
 * The gaps of the learner that the interviewer's own words name. Asked
 * directly about something not done or used, saying the gap first and plainly
 * and then the closest real work is the right order (owner, 2026-12-09): the
 * judgement is told so for that turn, and the turn carries no order problem,
 * whatever the model wrote.
 */
function gapsAsked(turn: SettledTurn, setup: InterviewSetup): string[] {
  const asked = plain(turn.text);
  return setup.learner.gaps.map((g) => g.name).filter((name) => hasPlainWords(asked, plain(name)));
}

/**
 * The questions whose answer never reached the transcript, one per question:
 * the first ask of each chain of unheard turns, unless a later ask of the
 * same question was heard (then it is scored there, and nothing was lost).
 */
export function unheardQuestions(reading: CallReading): (SettledTurn & { asked: number })[] {
  const rootOf = (t: SettledTurn) => t.repeats ?? t.turn;
  const answered = new Set(reading.turns.filter((t) => t.scored).map(rootOf));
  return reading.turns
    .filter((t) => t.unheard && t.repeats === null && !answered.has(t.turn))
    .map((t) => ({ ...t, asked: reading.turns.filter((o) => o.unheard && rootOf(o) === t.turn).length }));
}

// ---------------------------------------------------------------------------
// Step C: the judgement (one model call)
// ---------------------------------------------------------------------------

function turnForPrompt(t: SettledTurn, reading: CallReading, drillText: Map<string, string>, setup: InterviewSetup): string {
  const lines = [`TURN ${t.turn}`, `The interviewer said: "${t.text}"`, `In short: ${t.ask}`];
  const gaps = gapsAsked(t, setup);
  if (gaps.length) {
    lines.push(
      `Order: this question asks directly about something the candidate has not used (${gaps.join(', ')}). Saying that first and plainly, then the closest real work, is the right order: "order_problem" is null, and where the gap goes is not an essential point, whatever the key below says about it.`,
    );
  }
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
  const notHeard = unheardQuestions(reading);
  const learner = learnerForPrompt(setup.learner, { neverSay: true });

  const system = `You judge the answers of ${presentation ? 'a rehearsal of a short work presentation and the questions after it' : 'a mock job interview'} that a Spanish speaker just did in English, to prepare the real one. You are demanding and fair: an error you leave out is repeated on the real call, and a fault you invent teaches the wrong thing.

Each answer below is the text the candidate MEANT: recognition errors were already repaired, and a span marked [unclear: "…"] was not understood. An [unclear] span never counts for or against the candidate: an essential point that depends on one is marked "unclear": true and is left out. The interviewer gave no feedback during the call.

Return JSON only:
{"summary": "2 or 3 sentences in ${spanish}, no em dash: how it went and the one thing to fix first",
 "turns": [{"turn": <n>, "direct": true|false, "concrete": true|false, "essential": [{"point": "<short, English>", "names": ["<a proper name the point requires, as written>"], "in_words": [{"name": "<an acronym the point writes>", "quote": "<the candidate's exact words that mean it>"}], "said": true|false, "unclear": true|false}], "could_add": ["<short, English>"], "order_problem": "<short, English>" | null, "good": "<one line in Spanish: the specific thing that was right, or empty>", "better": "<how to say it: the answer as it should sound on the call, English, one or two short spoken sentences>"}],
 "claims": [{"turn": <n>, "said": "<the claim, quoted or close>", "own_experience": true|false, "verdict": "supported" | "unverified" | "doubtful" | "contradicted" | "overclaim", "refs": ["<ids>"], "evidence": "<for a technical claim contradicted by a key or a section: at least ${EVIDENCE_MIN_WORDS} words of it, copied exactly, that the claim goes against>", "right": "<for contradicted, overclaim or doubtful: the true version, one sentence, English>", "central": true|false}],
 "language": [{"said": "<exact words they said>", "say": "<the correction>", "times": <n>}],
 "practice": [{"drill": "<a slug from DRILLS>", "why": "<one line in Spanish>"}]}

How to judge each turn (one entry per TURN below, nothing else). Read the interviewer's own words: they decide what was asked.
- "direct": it answers what the interviewer asked. An answer that takes the question its own way but answers it is direct; false only when it answers something else or dodges.
- "concrete": it gives a mechanism (the steps they take, how a thing works), a case or a number, not only a principle or an intention.
- "essential": what THIS question, as it was asked, needs to hear: 1 to ${ESSENTIAL_MAX} points. A strong spoken answer lasts 30 to 60 seconds and carries two or three ideas with one proof; never ask for more than that. When the question asks for specific names ("what specific hooks", "which tools"), naming them is essential. Only a MUST KNOW question asked as such makes every item of its canonical answer essential.
- "names": the proper names a point is about (a tool, a product, a project, a file, a hook event such as PreToolUse): the point counts as said only if each name is in the answer, so describing what a tool or a hook does without naming it when the question asks for it is not saying it. A name the interviewer's own question already says need not be repeated. [] when the point is an idea, not a name.
- A concept is said when it is said in plain words: "patient data" or "health information about a person" says PHI, "only the fields that step needs" says minimum necessary, "the contract the vendor signs to handle it" says BAA. Never mark a point missing only because the candidate used plain words instead of the term or its letters.
- "in_words": every acronym a point writes (PHI, BAA, RLS) has to be in the answer by its letters or spelled out, or the point is counted as not said. So for each acronym of the point that the candidate said in plain words instead, give the acronym and the candidate's exact words for it, copied from the answer, ${IN_WORDS_MIN} words or more: {"name": "PHI", "quote": "patient data"}. When the candidate did not say it in any words, give no quote: never quote words that mean something else, and never the same words for two acronyms.
- "unclear": true only when whether the point was said depends on an [unclear] span.
- "could_add": other points of the key that would make the answer stronger. They never lower the score.
- A key marked "the same topic, a different question" is reference material for that turn, not a list to meet.
- "order_problem": only when the order hurts the answer; null otherwise. When the interviewer asks directly about something the candidate has not done, used or measured ("X and Y aren't on your CV, how would you ramp up?", "what isolation levels did you use?"), saying so first and plainly ("Not yet with X", "I didn't measure that") and then the closest real work is the right order, never a problem. Opening with the gap is an order problem only when the question is how they would handle something ("how would you handle patient data?"): there the real work goes first and the gap last. This wins over the key: for a direct question about something not done, a key point or a misconception that wants the gap last, or faults opening with it, is not an essential point and not a fault; what stays essential is that the gap is said plainly and the closest real work follows.

Claims: every claim the candidate makes about their own experience (what they built, used, measured, learned, how their own project works, its numbers) and every claim about how something technical works in general. Read each sentence as it was said: two clauses joined by "and" are two claims, each about its own subject.

What the candidate says about their own work is true: they know their work better than any list. The facts are things known to be true about them and are never the whole of it. A detail, a number, a tool or a project the facts do not mention is "unverified", never false and never an overclaim, and a fact never goes against a claim by saying less than the claim. Never tell the candidate, in any field of this JSON (summary, good, better, right), not to say, to drop or to avoid something about their own work because it is not in the facts.
- "supported": a fact, a drill or the lesson backs it, or (a technical claim) it is correct. "refs": the fact id, the key id or the section id, when one backs it.
- "unverified": an own-experience claim that no fact backs. This is the verdict for everything about the candidate's own work that is not "supported" and does not fall under the two cases below.
- An own-experience claim is "contradicted" or an "overclaim" in two cases only, and both come from the candidate's own lists, so check every claim against them: (1) it says, in the past or the present, that they learned, used, built with or know something that is in the gaps, naming it: "I learned X's syntax in the first week" or "I used X" when X is a gap is an "overclaim", also when said in passing ("refs": the gap id; "right": the same sentence as a plan, "I'd learn X's syntax in the first week"). Saying the gap itself ("not yet with X") is "supported". (2) it says a wording that a fact lists under "Never say" ("refs": that fact id; "right": what that line says is true).
- "doubtful": a technical claim (not about the candidate) that looks wrong but that nothing given here (a key, a lesson section) settles; "right": what you believe is true.
- "contradicted" for a technical claim: it clashes with a lesson section or is a misconception of the key. "refs": the key id or the section id; "evidence" copies at least ${EVIDENCE_MIN_WORDS} words of it, exactly, that the claim goes against; "right": the true version.
- "central": the claim is what the answer rests on, not said in passing.

"language": the 3 to 5 English errors that matter most, recurring ones first, quoting only words they actually said; never a [unclear] span.
"practice": ${drills.length ? `exactly ${PRACTICE_MAX} drills that fix the biggest gaps, by slug from DRILLS. Never invent a slug.` : 'an empty list: this lesson has no drills.'}`;

  const user = [
    `INTERVIEWER: ${setup.persona.name}, ${setup.persona.role}.`,
    setup.context ? `SITUATION: ${setup.context}` : '',
    setup.style === 'real-call' && setup.posting ? `JOB POSTING: ${setup.posting}` : '',
    setup.style === 'briefing' && setup.briefing
      ? `COMPANY DOCUMENT (the call was a discussion of it; judge each answer by whether it reads this document correctly and reasons within its rules):\n${setup.briefing}`
      : '',
    learner || 'ABOUT THE CANDIDATE: no facts were given, so no claim about their own experience can be contradicted.',
    drills.length ? `DRILLS (slug: title):\n${drills.map((d) => `- ${d.slug}: ${d.title}`).join('\n')}` : '',
    sections.length ? `LESSON (the sections the matched questions test, id in brackets):\n${sections.map((s) => `### [${sectionRef(s.concept_id ?? '')}] ${s.title}\n${s.content}`).join('\n\n')}` : '',
    notHeard.length
      ? `NOT HEARD: ${notHeard.length === 1 ? 'one question' : `${notHeard.length} questions`} of this call got no usable answer because the speech recognizer lost what the candidate said (${notHeard.map((t) => `"${t.ask}"`).join('; ')}). They are not below and are not the candidate's fault: never say, in the summary or anywhere, that the candidate did not answer them or dodged.`
      : '',
    `TURNS TO JUDGE:\n${scored.map((t) => turnForPrompt(t, reading, drillText, setup)).join('\n\n')}`,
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
          .array(
            z.object({
              point: z.string(),
              names: z.array(z.string()).default([]),
              in_words: z.array(z.object({ name: z.string(), quote: z.string() })).default([]),
              said: z.boolean().default(false),
              unclear: z.boolean().default(false),
            }),
          )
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
      /** When the order hurt the answer: it caps the score at 2. Never for opening with a gap the question itself asked about. */
      order_problem: z.string().nullable(),
      better: z.string(),
    }),
  ),
  /**
   * Questions whose answer did not reach the transcript: never scored, out of
   * `total` and `max`. `heard`: what the recognizer wrote instead; `asked`:
   * how many times the interviewer asked it; `other_language`: what came back
   * was another language than the call's.
   */
  unheard: z
    .array(z.object({ turn: z.number().int(), question: z.string(), heard: z.string(), asked: z.number().int().min(1), other_language: z.boolean() }))
    .default([]),
  /** Candidate lines that came back with words in another language than the call's (0: none). */
  other_language_lines: z.number().int().min(0).default(0),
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

/** What each id that can be quoted against a technical claim says: a key question's points, a lesson section's text. */
function quotableTexts(scored: readonly SettledTurn[], sections: readonly ReportSection[]): Map<string, string> {
  const texts = new Map<string, string>();
  for (const t of scored) {
    if (t.key) texts.set(t.key.question.id, plain([t.key.question.ask, ...t.key.question.key_points, ...t.key.question.misconceptions].join(' ')));
  }
  for (const s of sections) if (s.concept_id) texts.set(sectionRef(s.concept_id), plain(`${s.title} ${s.content}`));
  return texts;
}

interface Cited {
  /** Key and section texts, by id. */
  texts: ReadonlyMap<string, string>;
  /** Gap names, by id. */
  gaps: ReadonlyMap<string, string>;
  facts: ReadonlyMap<string, LearnerFact>;
}

/**
 * Whether a cited item itself goes against the claim, and the true version
 * when the item gives one.
 *
 * - A gap: the claim names it.
 * - A fact: the claim says a wording the fact rules out (`never_say`), and
 *   the answer it was said in says it too. A fact's text is never evidence
 *   against a claim: it states what is known, not everything that is true
 *   (2026-12-09: "more than ten thousand users" was accepted as evidence
 *   against "every user has like 100 characters", which it says nothing
 *   about).
 * - A key or a section, for a technical claim only: at least
 *   EVIDENCE_MIN_WORDS words quoted literally from it. They say how things
 *   work, not what the learner did, so they never go against a claim about
 *   the learner's own experience.
 */
function groundedAgainst(ref: string, claim: { said: string; evidence: string; own_experience: boolean }, answer: string, cited: Cited): { right: string | null } | null {
  const gap = cited.gaps.get(ref);
  if (gap !== undefined) return hasPlainWords(plain(claim.said), plain(gap)) ? { right: null } : null;
  const fact = cited.facts.get(ref);
  if (fact) {
    const forbidden = saysForbidden(claim.said, answer, fact);
    return forbidden ? { right: forbidden.why } : null;
  }
  if (claim.own_experience) return null;
  const text = cited.texts.get(ref);
  const evidence = plain(claim.evidence);
  return text && evidence.split(' ').length >= EVIDENCE_MIN_WORDS && hasPlainWords(text, evidence) ? { right: null } : null;
}

function settleClaims(raw: RawJudgement['claims'], scored: readonly SettledTurn[], reading: CallReading, setup: InterviewSetup, sections: readonly ReportSection[]): SettledClaim[] {
  const hasLearner = learnerIds(setup.learner).size > 0;
  const cited: Cited = {
    texts: quotableTexts(scored, sections),
    gaps: new Map(setup.learner.gaps.map((g) => [g.id, g.name])),
    facts: new Map(setup.learner.facts.map((f) => [f.id, f])),
  };
  const known = (r: string) => cited.texts.has(r) || cited.gaps.has(r) || cited.facts.has(r);
  const turnOf = new Map(scored.map((t) => [t.turn, t]));
  return raw
    .filter((c) => turnOf.has(c.turn) && c.said.trim())
    .map((c) => {
      const turn = turnOf.get(c.turn)!;
      const verdict = (CLAIM_VERDICTS as readonly string[]).includes(c.verdict) ? (c.verdict as ClaimVerdict) : 'unverified';
      // A ref is an id of the learner, a section the judgement saw, or the key this turn matched.
      const refs = c.refs.filter((r) => known(r) && (r === turn.key?.question.id || !scored.some((t) => t.key?.question.id === r)));
      const falseVerdict = verdict === 'contradicted' || verdict === 'overclaim';
      // A claim held against what the lesson knows of the learner is a claim about the learner, whatever the model labeled it.
      const own = c.own_experience || (falseVerdict && refs.some((r) => cited.facts.has(r) || cited.gaps.has(r)));
      let settled = verdict;
      let right = c.right.trim();
      if (falseVerdict) {
        // False only when a cited item itself goes against the claim, and never about the
        // learner's own experience when the lesson says nothing about the learner.
        const answer = turn.answer_lines.map((n) => reading.meant[n]).join(' ');
        const against = own && !hasLearner ? [] : refs.flatMap((r) => groundedAgainst(r, { ...c, own_experience: own }, answer, cited) ?? []);
        if (against.length === 0) settled = own ? 'unverified' : 'doubtful';
        // The author's own words for the true version win over the model's.
        else right = against.find((a) => a.right)?.right ?? right;
      }
      if (settled === 'doubtful' && own) settled = 'unverified';
      if (settled === 'supported' && refs.length === 0 && own) settled = 'unverified';
      return { turn: c.turn, said: c.said.trim(), verdict: settled, right, refs, central: c.central, own_experience: own };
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
        (w) => !NOT_NAMES.has(w.toLowerCase()) && (isAcronym(w) || /^\p{L}+\p{Lu}[\p{L}]*$/u.test(w.replace(/^\p{Lu}/u, 'a')) || /\p{L}\.\p{L}/u.test(w)),
      ),
    ),
  ];
}

/** Capital letters only, with an optional plural: "PHI", "BAA", "PRs". It abbreviates words, so it can be said in words. */
function isAcronym(name: string): boolean {
  return /^\p{Lu}{2,}\p{Ll}?$/u.test(name);
}

/** The names of a call, for telling whether an answer says one. */
interface NameBook {
  /** Per name (folded): what a recognizer writes for it. */
  heardAs: ReadonlyMap<string, readonly string[]>;
  /** Folded names of the learner's facts and gaps: tools and projects, said by name or not said. */
  learner: ReadonlySet<string>;
  /** Every folded name the call carries. */
  all: ReadonlySet<string>;
}

function nameBook(setup: InterviewSetup): NameBook {
  const vocabulary = callVocabulary(setup);
  return {
    heardAs: new Map(vocabulary.map((v) => [normalizeTerm(v.term), v.heardAs])),
    learner: new Set([...setup.learner.facts.flatMap((f) => f.names), ...setup.learner.gaps.map((g) => g.name)].map(normalizeTerm)),
    all: new Set(vocabulary.map((v) => normalizeTerm(v.term))),
  };
}

/**
 * Whether what the model listed under "names" is a proper name: a name the
 * call carries, or written as one (every word with a capital, a digit, a dot
 * or an underscore: "Claude Code", "pg_cron", "Next.js"). Common words ("minimum necessary", "Clean checkout") are an idea, said
 * in any words: whether it was said is the model's reading.
 */
function isProperName(name: string, book: NameBook): boolean {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return book.all.has(normalizeTerm(name)) || (words.length > 0 && words.every((w) => /^\p{Lu}|[\p{N}._]|\p{Ll}\p{Lu}/u.test(w)));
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
 * An essential point that is about proper names counts as said only if every
 * one is in the answer: the names the model gave that are proper names, and
 * the technical names the point writes. A tool, a file, a hook event or a
 * project is said by its name or not said ("the guard" does not say
 * PreToolUse).
 *
 * An acronym that is not a name of the learner's facts or gaps abbreviates a
 * concept, and a concept said in plain words is said (2026-12-09: "patient
 * data only goes to the vendor that signs their BAA" lost the point for not
 * saying the letters PHI). It counts when the answer says the letters, spells
 * them out, or the model quotes the candidate's own words for it: at least
 * IN_WORDS_MIN words, literally in the answer, and not the same words given
 * for another name of the point. With no such quote, the letters are needed.
 *
 * A name the interviewer's own turn says is the topic of the question, not
 * something the answer has to name: asked "how do you handle PHI?", "patient
 * data only goes to…" is about PHI without repeating it. (The live replays of
 * 2026-12-09 wrote "for PHI: vendors under a BAA…" with PHI as a label and no
 * words quoted for it.)
 *
 * A point that rests on an [unclear] span (and the answer has one) is left
 * out: it counts neither for nor against.
 */
function essentialSaid(essential: JudgedTurn['essential'], asked: string, answer: string, book: NameBook): JudgedTurn['essential'] {
  const garbled = answer.includes(UNCLEAR_MARK);
  const text = plain(answer);
  return essential
    .filter((e) => !(e.unclear && garbled))
    .map((e) => {
      const names = [...new Set([...e.names.filter((n) => isProperName(n, book)), ...technicalNames(e.point)])].filter((n) => plain(n) && !answerSays(asked, n, book.heardAs));
      const quotes = new Map<string, string>();
      for (const w of e.in_words) {
        const quote = plain(w.quote);
        if (quote.split(' ').length >= IN_WORDS_MIN && hasPlainWords(text, quote) && ![...quotes.values()].includes(quote)) quotes.set(normalizeTerm(w.name), quote);
      }
      const inWords = (n: string) => isAcronym(n) && !book.learner.has(normalizeTerm(n)) && quotes.has(normalizeTerm(n));
      return { ...e, names, said: e.said && names.every((n) => answerSays(answer, n, book.heardAs) || inWords(n)) };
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
  const claims = settleClaims(judgement.claims, scored, reading, setup, sections);
  const names = nameBook(setup);
  const callNames = callVocabulary(setup).map((v) => v.term);

  const questions: InterviewReport['questions'] = scored.map((t) => {
    const raw = judgedByTurn.get(t.turn);
    const j = raw
      ? {
          ...raw,
          essential: essentialSaid(raw.essential, t.text, t.answer_lines.map((n) => reading.meant[n]).join(' '), names),
          order_problem: gapsAsked(t, setup).length ? null : raw.order_problem,
        }
      : undefined;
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
    // Words the recognizer wrote in another language are its drift, not the candidate's English.
    .filter((l) => l.said && l.say && meantText.includes(normalizeTerm(l.said)) && !touchesRepair(l.said, reading) && !readLanguage(l.said, 'en', callNames).language);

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
    unheard: unheardQuestions(reading).map((t) => ({
      turn: t.turn,
      question: t.ask,
      heard: t.answer_lines.map((n) => reading.meant[n]).join(' ').trim(),
      asked: t.asked,
      other_language: reading.turns.some((o) => (o.repeats ?? o.turn) === t.turn && o.unheard === 'other_language'),
    })),
    other_language_lines: reading.drift.length,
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

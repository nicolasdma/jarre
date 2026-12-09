/**
 * Interview mock: what is true about the person who rehearses.
 *
 * A lesson can carry, in `interview.learner`, the facts about its learner
 * (what they built, with what, how deep, since when) and their gaps (what they
 * have not done or used). The lesson's author writes them; Jarre knows nothing
 * about any learner and only reads these names. Both readers use the same
 * block: the live interviewer (src/lib/llm/voice-tutor-session.ts) and the
 * written report (src/lib/interview/call-reading.ts, report.ts).
 *
 * Why it exists (docs/research/2026-12-08-evaluador-entrevistas.md): the report
 * judged answers only against the lesson's answer key, so real experience
 * outside the key (a tool used in a side project) read as invented, and the
 * only thing it knew about the learner was negative ("has not used X"). With
 * facts, an own-experience claim can be supported by id; with gaps as data, a
 * past-tense claim of something not done can be named with the gap it
 * contradicts; and without either, nothing can be called false.
 *
 * Facts are positive and never complete (owner, 2026-12-09: what the learner
 * says about their own work is true, and is believed over the facts). A fact
 * backs a claim; it never makes one false by not mentioning what the claim
 * adds. What the learner's own work can be held against is only what the
 * author explicitly rules out: a gap, or a fact's `never_say` (a wording the
 * author forbids for that fact, such as a count of characters told as a count
 * of users). `saysForbidden` is that test, in code.
 *
 * A fact has a scope: "lesson" (what the lesson's own answers draw on) or
 * "index" (a general list, such as every tool and where it was used). The
 * report reads every fact; the guided interviewer only the lesson's, so the
 * live instruction stays short. The lesson's `context` describes the call and
 * never the learner: what is true about them lives here and nowhere else.
 *
 * The glossary is `interview.key_terms` (src/lib/practice/key-terms.ts): the
 * names with what a recognizer writes instead. `callVocabulary` derives, from
 * the glossary, the facts and the gaps, every name the call may carry. It is
 * computed, never stored.
 *
 * Pure module: no DOM, no network.
 */

import { z } from 'zod';
import type { KeyTerm } from '../practice/key-terms';

const id = z.string().min(1).max(120);

/**
 * A wording the author rules out for a fact. `pattern` is literal words
 * (matched as whole words, case folded, any spacing) or, with `regex`, a
 * JavaScript regular expression source with its `flags`. `near`: names of
 * which one must be in the same answer for the wording to be about this fact
 * (a project's names); empty when it applies wherever it is said.
 */
export const NeverSaySchema = z
  .object({
    pattern: z.string().min(1).max(300),
    regex: z.boolean().default(false),
    flags: z.string().regex(/^[imsu]*$/).default(''),
    /** Why it is ruled out, with the true version when there is one: shown as the correction. */
    why: z.string().min(1).max(600),
    near: z.array(z.string().min(1)).default([]),
  })
  .superRefine((n, ctx) => {
    if (!n.regex) return;
    try {
      new RegExp(n.pattern, n.flags);
    } catch {
      ctx.addIssue({ code: 'custom', message: `never_say pattern "${n.pattern}" is not a regular expression JavaScript can read` });
    }
  });

export const LearnerFactSchema = z.object({
  /** Stable id, unique in the lesson: the author's own key for the fact. */
  id,
  /** One statement in English, as it could be said on a call: what, where, how deep, since when. Never cut. */
  text: z.string().min(1).max(3000),
  /** Proper nouns and terms the fact carries: what a recognizer may garble. */
  names: z.array(z.string().min(1)).default([]),
  /** "lesson": what the lesson's answers draw on; "index": a general list. The guided interviewer reads only "lesson". */
  scope: z.enum(['lesson', 'index']).default('lesson'),
  /** Wordings the author rules out for this fact: the only way a fact goes against a claim. */
  never_say: z.array(NeverSaySchema).max(40).default([]),
  /** Where the author took it from; shown to nobody, kept for audits. */
  source: z.string().min(1).optional(),
});

export const LearnerGapSchema = z.object({
  id,
  /** What the learner has NOT done or used, as a name: "Kubernetes", "regulated health data". */
  name: z.string().min(1),
  /** The honest line about it, when the author has one. */
  text: z.string().min(1).max(600).optional(),
  source: z.string().min(1).optional(),
});

export const LearnerSchema = z
  .object({
    facts: z.array(LearnerFactSchema).max(400).default([]),
    gaps: z.array(LearnerGapSchema).max(100).default([]),
  })
  .superRefine((learner, ctx) => {
    const seen = new Set<string>();
    for (const item of [...learner.facts, ...learner.gaps]) {
      if (seen.has(item.id)) ctx.addIssue({ code: 'custom', message: `learner id "${item.id}" is repeated` });
      seen.add(item.id);
    }
  });

export type NeverSay = z.infer<typeof NeverSaySchema>;
export type LearnerFact = z.infer<typeof LearnerFactSchema>;
export type LearnerGap = z.infer<typeof LearnerGapSchema>;
export type Learner = z.infer<typeof LearnerSchema>;

export const EMPTY_LEARNER: Learner = { facts: [], gaps: [] };

/** Every id a claim can cite: the facts and the gaps. */
export function learnerIds(learner: Learner): Set<string> {
  return new Set([...learner.facts.map((f) => f.id), ...learner.gaps.map((g) => g.id)]);
}

/** One name the call may carry, with where it comes from. */
export interface VocabularyEntry {
  term: string;
  /** What a recognizer writes when the term is said right (from the glossary). */
  heardAs: string[];
  /** Spanish-ear respelling from the glossary, when it has one. */
  say: string | null;
  /** The glossary, a fact or a gap; the first source that named it. */
  from: 'glossary' | 'fact' | 'gap';
}

export function normalizeTerm(term: string): string {
  return term.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Every name of the call, without repeats (case and accents folded): the
 * glossary first (it carries the recognizer's sound-alikes), then the names of
 * the facts, then the gaps.
 */
export function callVocabulary(setup: { keyTerms: readonly KeyTerm[]; learner: Learner }): VocabularyEntry[] {
  const out = new Map<string, VocabularyEntry>();
  const add = (term: string, from: VocabularyEntry['from'], heardAs: readonly string[] = [], say: string | null = null) => {
    const key = normalizeTerm(term);
    if (!key) return;
    const known = out.get(key);
    if (!known) {
      out.set(key, { term, heardAs: [...new Set(heardAs)], say, from });
      return;
    }
    for (const h of heardAs) if (!known.heardAs.includes(h)) known.heardAs.push(h);
    known.say ??= say;
  };
  for (const t of setup.keyTerms) add(t.term, 'glossary', t.heardAs, t.say);
  for (const f of setup.learner.facts) for (const n of f.names) add(n, 'fact');
  for (const g of setup.learner.gaps) add(g.name, 'gap');
  return [...out.values()];
}

/** The vocabulary as one line of names for a prompt: "Acme, Inngest (heard as: ingest), …". */
export function vocabularyForPrompt(vocabulary: readonly VocabularyEntry[]): string {
  return vocabulary.map((v) => (v.heardAs.length ? `${v.term} (heard as: ${v.heardAs.join(', ')})` : v.term)).join('; ');
}

/** `words` as whole words inside `text`, case and accents folded, any spacing between them. */
function hasWholeWords(text: string, words: string): boolean {
  const parts = normalizeTerm(words).split(' ').filter(Boolean);
  if (!parts.length) return false;
  const body = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'u').test(normalizeTerm(text));
}

/**
 * The wording of `fact.never_say` that `said` says, or null. `answer` is the
 * whole answer the claim was said in: the wording must be in it too (a claim
 * is quoted by a model, the answer is what was said), and a wording with
 * `near` names counts only when the answer carries one of them (the claim is
 * about that project).
 */
export function saysForbidden(said: string, answer: string, fact: Pick<LearnerFact, 'never_say'>): NeverSay | null {
  const says = (text: string, n: NeverSay) => (n.regex ? new RegExp(n.pattern, n.flags).test(text) : hasWholeWords(text, n.pattern));
  return fact.never_say.find((n) => says(said, n) && says(answer, n) && (n.near.length === 0 || n.near.some((name) => hasWholeWords(answer, name)))) ?? null;
}

/** A fact's ruled-out wordings for a prompt, one line per reason: `Never say "a", "b": why`. */
function neverSayForPrompt(fact: LearnerFact): string[] {
  const byWhy = new Map<string, string[]>();
  for (const n of fact.never_say) byWhy.set(n.why, [...(byWhy.get(n.why) ?? []), n.regex ? `/${n.pattern}/` : `"${n.pattern}"`]);
  return [...byWhy].map(([why, patterns]) => `  Never say ${patterns.join(', ')}: ${why}`);
}

/**
 * The only rendering of facts and gaps to text, shared by the interviewer and
 * the report. Ids in brackets so a claim can cite them. `scope: 'lesson'`
 * leaves the index out (the guided interviewer); the report reads everything,
 * and with `neverSay` also the wordings each fact rules out.
 */
export function learnerForPrompt(learner: Learner, options: { scope?: 'lesson' | 'all'; neverSay?: boolean } = {}): string {
  const shown = options.scope === 'lesson' ? learner.facts.filter((f) => f.scope === 'lesson') : learner.facts;
  if (!shown.length && !learner.gaps.length) return '';
  const facts = shown.flatMap((f) => [`- [${f.id}] ${f.text}`, ...(options.neverSay ? neverSayForPrompt(f) : [])]);
  const gaps = learner.gaps.map((g) => `- [${g.id}] ${g.name}${g.text ? `: ${g.text}` : ''}`);
  return [
    facts.length ? `What is true about the candidate (facts, id in brackets):\n${facts.join('\n')}` : '',
    gaps.length ? `What the candidate has NOT done or used (gaps, id in brackets):\n${gaps.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

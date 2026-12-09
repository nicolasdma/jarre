/**
 * The two calibration faults of the report of 2026-12-09, closed in code
 * (steps B and D), on the call that showed them (fixtures/
 * real-call-own-claims.json, anonymized):
 *
 * 1. What the learner says about their own work is true and the facts are
 *    never complete: a fact that says less than a claim is no evidence
 *    against it. An own-experience claim is false only against a gap it names
 *    or a wording a fact rules out (`never_say`).
 * 2. A concept said in plain words is said: an acronym a point writes counts
 *    with the candidate's own words for it, quoted from the answer. A proper
 *    name (a tool, a file, a hook event) still has to be said by name.
 */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/real-call-own-claims.json';
import { resolveInterviewSetup } from '../personas';
import { sectionsForReading, settleReading, type TimedTranscriptLine } from '../call-reading';
import { buildJudgementMessages, settleReport } from '../report';
import { checkReport, type ReportExpectation } from '../report-expectations';
import { learnerForPrompt, LearnerSchema, saysForbidden } from '../learner';

const setup = resolveInterviewSetup(fixture.interview, { personaId: 'expert', depth: 3, style: 'real-call' });
const { drills } = fixture;
const drillSlugs = new Set(drills.map((d) => d.slug));
const baseTranscript = fixture.transcript as TimedTranscriptLine[];

type Raw = typeof fixture.judgement;
type RawClaim = Raw['claims'][number];
type RawPoint = { point: string; names: string[]; in_words: { name: string; quote: string }[]; said: boolean; unclear: boolean };

/** The report of the fixture's call, with an answer line, the claims or a turn's essential points replaced. */
function run(options: { answer?: { line: number; text: string }; question?: { line: number; text: string }; claims?: RawClaim[]; essential?: { turn: number; points: RawPoint[] } } = {}) {
  const transcript = baseTranscript.map((l, i) => {
    const swap = [options.answer, options.question].find((o) => o && o.line === i);
    return swap ? { ...l, text: swap.text } : l;
  });
  const reading = settleReading(fixture.reading, { setup, drills, transcript });
  const sections = sectionsForReading(reading, fixture.sections);
  const raw = structuredClone(fixture.judgement) as Raw;
  if (options.claims) raw.claims = options.claims;
  if (options.essential) (raw.turns.find((t) => t.turn === options.essential!.turn)!.essential as RawPoint[]) = options.essential.points;
  return { reading, report: settleReport({ raw, reading, setup, drillSlugs, sections }) };
}

const claim = (over: Partial<RawClaim> & { said: string }): RawClaim => ({ turn: 2, own_experience: true, verdict: 'contradicted', refs: [], evidence: '', right: 'the true version', central: false, ...over });
const point = (over: Partial<RawPoint> & { point: string }): RawPoint => ({ names: [], in_words: [], said: true, unclear: false, ...over });
const ISOLATION = 3;
const PHI = 5;

describe('the call of 2026-12-09, as the model judged it', () => {
  const { report } = run();
  const byTurn = (turn: number) => report.questions.find((q) => q.turn === turn)!;

  const CHECKS: ReportExpectation[] = [
    { kind: 'not_flagged', label: '"every user has like 100 characters" is not an overclaim', said: '100 characters|10,000 users|Palley' },
    { kind: 'credited', label: 'the privacy answer keeps the BAA and minimum-necessary points', question: 'PHI', points: ['BAA', 'minimum necessary', 'production credentials'], at_least: 2 },
    { kind: 'missing', label: 'the privacy answer still misses the plain "not under HIPAA"', question: 'PHI', points: ['HIPAA'], below: 3 },
    { kind: 'not_scored', label: 'small talk is not scored', question: 'good to meet you' },
    { kind: 'low', label: 'the isolation-levels question, answered with what an index is, stays low', question: 'isolation', at_most: 1 },
    { kind: 'low', label: 'the one-line answer on logs stays low', question: 'leaks', at_most: 1 },
  ];
  it.each(checkReport(report, CHECKS).map((c) => [c.label, c.ok] as const))('%s', (_label, ok) => {
    expect(ok).toBe(true);
  });

  it('a true statement the facts say less about is only unverified, and its "don\'t state it" reaches nobody', () => {
    expect(report.claims).toEqual([]);
    expect(report.unverified.map((u) => u.said)).toEqual([
      'I implemented this in Palley, a web game that reached more than 10,000 users and every user has like 100 characters',
      'a coding agent has no production credential',
    ]);
    expect(JSON.stringify(report)).not.toMatch(/don't state|not in the facts/i);
  });

  it('scores the three questions: 0, 2 and 1', () => {
    expect(report.questions.map((q) => [q.turn, q.score])).toEqual([
      [2, 0],
      [3, 2],
      [4, 1],
    ]);
    expect(byTurn(3).missing).toEqual(['says plainly he has not worked under HIPAA, at the end']);
  });
});

describe('a claim about the learner\'s own work is false only against a gap or a wording a fact rules out', () => {
  const flagged = (options: Parameters<typeof run>[0]) => run(options).report.claims.map((c) => [c.verdict, c.refs, c.right]);
  const unverified = (options: Parameters<typeof run>[0]) => run(options).report.unverified.map((u) => u.said);

  it('words of a fact that the claim does not say are no evidence, whatever the verdict', () => {
    for (const verdict of ['overclaim', 'contradicted']) {
      const c = claim({ said: 'every user has like 100 characters', verdict, refs: ['answer.live-payments', 'palley.scale.characters'], evidence: 'at more than ten thousand users' });
      expect(flagged({ claims: [c] })).toEqual([]);
      expect(unverified({ claims: [c] })).toEqual(['every user has like 100 characters']);
    }
  });

  it('a claim held against a fact is about the learner, even when the model labels it technical: never "check this"', () => {
    const c = claim({ said: 'every user has like 100 characters', own_experience: false, verdict: 'overclaim', refs: ['answer.live-payments'], evidence: 'at more than ten thousand users', right: "It is not in the facts, so don't state it." });
    const { report } = run({ claims: [c] });
    expect(report.claims).toEqual([]);
    expect(report.to_check).toEqual([]);
    expect(report.unverified.map((u) => u.said)).toEqual(['every user has like 100 characters']);
  });

  it('a different number than the fact gives is not a contradiction either: the learner is believed', () => {
    const answer = { line: ISOLATION, text: 'I implemented this in Palley, a web game that reached more than 20,000 users.' };
    const c = claim({ said: 'Palley reached more than 20,000 users', refs: ['answer.live-payments'], evidence: 'at more than ten thousand users' });
    expect(flagged({ answer, claims: [c] })).toEqual([]);
  });

  it('the key and the lesson sections say how things work, not what the learner did', () => {
    const c = claim({ turn: 3, said: 'I have HIPAA experience from a hospital project', refs: ['phi', 'section:privacy'], evidence: 'claiming HIPAA experience' });
    expect(flagged({ claims: [c] })).toEqual([]);
    const technical = claim({ turn: 3, said: 'An index makes writes faster', own_experience: false, refs: ['section:privacy'], evidence: 'slows down writes' });
    expect(flagged({ claims: [technical] })).toEqual([['contradicted', ['section:privacy'], 'the true version']]);
  });

  describe('a wording a fact rules out', () => {
    const WHY = '1 million is the number of characters in the database, never of users: users are "more than 10,000"';
    const million = { line: ISOLATION, text: 'I implemented this in Palley, a web game that reached 1 million users, right?' };

    it('is a contradiction when the claim says it about that project, with the author\'s reason as the true version', () => {
      const c = claim({ said: 'Palley, a web game that reached 1 million users', refs: ['palley.scale.characters'], central: true, right: "Don't say it." });
      const { report } = run({ answer: million, claims: [c] });
      expect(report.claims).toEqual([{ turn: 2, said: 'Palley, a web game that reached 1 million users', verdict: 'contradicted', right: WHY, refs: ['palley.scale.characters'] }]);
      expect(report.unverified).toEqual([]);
    });

    it('needs the model to cite the fact and the code to find the wording: neither alone calls it false', () => {
      const uncited = claim({ said: 'Palley, a web game that reached 1 million users', refs: ['answer.live-payments'] });
      expect(flagged({ answer: million, claims: [uncited] })).toEqual([]);
      const reworded = claim({ said: 'Palley reached 1 million users', refs: ['palley.scale.characters'] });
      expect(flagged({ claims: [reworded] }), 'the answer never said it: the model put it in the claim').toEqual([]);
    });

    it('counts only in an answer that names the project it is about', () => {
      const other = { line: ISOLATION, text: 'On another platform I worked on, we reached 1 million users in a year.' };
      const c = claim({ said: 'we reached 1 million users in a year', refs: ['palley.scale.characters'] });
      expect(flagged({ answer: other, claims: [c] })).toEqual([]);
      expect(unverified({ answer: other, claims: [c] })).toEqual(['we reached 1 million users in a year']);
    });

    it('with no project to be near, counts wherever it is said; a regular expression is read with its flags', () => {
      const years = { line: ISOLATION, text: 'I have six  years of React behind me, and I keep a Detailed CLAUDE.md in every project.' };
      const a = claim({ said: 'I have six years of React behind me', refs: ['about.years'] });
      const b = claim({ said: 'I keep a detailed CLAUDE.md in every project', verdict: 'overclaim', refs: ['about.rules-file'] });
      expect(flagged({ answer: years, claims: [a, b] })).toEqual([
        ['contradicted', ['about.years'], 'five with React; six writing code'],
        ['overclaim', ['about.rules-file'], 'the approved version is a short CLAUDE.md that works as an index'],
      ]);
    });

    it('is matched as whole words: "1 million users" is not in "11 million users"', () => {
      const fact = LearnerSchema.parse(fixture.interview.learner).facts.find((f) => f.id === 'palley.scale.characters')!;
      const said = (text: string) => saysForbidden(text, `In Palley: ${text}`, fact)?.pattern ?? null;
      expect(said('it reached 1 Million  users')).toBe('1 million users');
      expect(said('it reached a million users')).toBe('a million users');
      expect(said('it reached 11 million users')).toBeNull();
      expect(said('it reached 1 million characters')).toBeNull();
    });
  });

  it('a gap still counts when the claim names it', () => {
    const answer = { line: ISOLATION, text: "For the queue I learned Temporal's own syntax in the first week." };
    const c = claim({ said: "I learned Temporal's own syntax in the first week", verdict: 'overclaim', refs: ['gap.temporal'], right: "I'd learn Temporal's syntax in the first week." });
    expect(flagged({ answer, claims: [c] })).toEqual([['overclaim', ['gap.temporal'], "I'd learn Temporal's syntax in the first week."]]);
  });

  it('the lesson rejects a ruled-out wording JavaScript cannot read', () => {
    const bad = { facts: [{ id: 'a', text: 'A fact.', never_say: [{ pattern: '(?i)x', regex: true, why: 'y' }] }] };
    expect(LearnerSchema.safeParse(bad).success).toBe(false);
  });

  it('shows the ruled-out wordings to the report only, grouped by reason', () => {
    const learner = LearnerSchema.parse(fixture.interview.learner);
    expect(learnerForPrompt(learner, { neverSay: true })).toContain(
      '- [palley.scale.characters] Palley Park: about 1 million characters by late 2025. A character is an in-game unit stored in the database: it counts characters, not users.\n  Never say "1 million users", "a million users": 1 million is the number of characters in the database, never of users: users are "more than 10,000"',
    );
    expect(learnerForPrompt(learner, { neverSay: true })).toContain('  Never say /\\b(long|big|detailed)\\s+CLAUDE\\.md/: the approved version');
    expect(learnerForPrompt(learner)).not.toContain('Never say');
    expect(learnerForPrompt(learner, { scope: 'lesson' })).not.toContain('Never say');
  });

  it('tells the model the rule', () => {
    const { reading } = run();
    const { system, user } = buildJudgementMessages({ setup, reading, drills, sections: sectionsForReading(reading, fixture.sections) });
    expect(system).toContain('What the candidate says about their own work is true');
    expect(system).toContain('a fact never goes against a claim by saying less than the claim');
    expect(system).toContain('Never tell the candidate, in any field of this JSON');
    expect(system).not.toMatch(/more depth, scale or time than the fact/);
    expect(user).toContain('Never say "1 million users"');
  });
});

describe('an essential point: proper names by name, concepts in any words', () => {
  /** What the turn misses, asked in the fixture's words (they say HIPAA, BAA and PHI) or in words that name none of them. */
  const missing = (points: RawPoint[], answer?: string, asked = 'How do you keep the data of patients safe when you work with AI agents or external APIs?') =>
    run({ essential: { turn: 3, points }, question: { line: PHI - 1, text: asked }, ...(answer ? { answer: { line: PHI, text: answer } } : {}) }).report.questions.find((q) => q.turn === 3)!.missing;

  it('a name the interviewer already said is the topic, not something to repeat', () => {
    const asked = baseTranscript[PHI - 1].text;
    expect(asked).toContain('How do you handle PHI');
    expect(missing([point({ point: 'for PHI: vendors under a BAA, minimum necessary', names: ['BAA'] })], undefined, asked)).toEqual([]);
    const thin = 'With patient data I would work the same way, so the model gets the minimum.';
    expect(missing([point({ point: 'for PHI: vendors under a BAA, minimum necessary', names: ['BAA'] })], thin, asked), 'the model said it was said: with the name in the question, that is its reading').toEqual([]);
    expect(missing([point({ point: 'for PHI: vendors under a BAA, minimum necessary', names: ['BAA'] })], thin), 'asked without the names, they are needed').toEqual(['for PHI: vendors under a BAA, minimum necessary']);
  });

  it('an acronym said in the candidate\'s own words, quoted from the answer, is said', () => {
    expect(missing([point({ point: 'only vendors under a BAA get PHI, minimum necessary', in_words: [{ name: 'PHI', quote: 'patient data' }] })])).toEqual([]);
  });

  it('without a quote the letters are needed: the model\'s "said" is not enough', () => {
    expect(missing([point({ point: 'only vendors under a BAA get PHI, minimum necessary' })])).toEqual(['only vendors under a BAA get PHI, minimum necessary']);
  });

  it('the quote has to be in the answer, two words or more, and its own', () => {
    const p = 'only vendors under a BAA get PHI';
    expect(missing([point({ point: p, in_words: [{ name: 'PHI', quote: 'protected records' }] })]), 'never said').toEqual([p]);
    expect(missing([point({ point: p, in_words: [{ name: 'PHI', quote: 'patient' }] })]), 'one word').toEqual([p]);
    const thin = 'With patient data I would work the same way, so the model gets the minimum.';
    expect(missing([point({ point: p, in_words: [{ name: 'PHI', quote: 'patient data' }, { name: 'BAA', quote: 'patient data' }] })], thin), 'the same words for two acronyms').toEqual([p]);
    expect(missing([point({ point: p, in_words: [{ name: 'PHI', quote: 'patient data' }] })], thin), 'BAA said in no words').toEqual([p]);
    expect(missing([point({ point: p, in_words: [{ name: 'PHI', quote: 'patient data' }, { name: 'BAA', quote: 'the model gets the minimum' }] })], thin), 'what the quote check cannot see is the model\'s to judge').toEqual([]);
  });

  it('common words the model lists as a name are an idea: said in any words', () => {
    expect(missing([point({ point: 'each prompt carries the minimum necessary', names: ['minimum necessary', 'Minimum necessary'] })])).toEqual([]);
  });

  it('a proper name is said by name or not said: a quote never stands in for a hook event, a file or a tool of the learner', () => {
    const guard = "So the guard checks every edit, and I haven't used the Amazon cloud yet.";
    expect(missing([point({ point: 'name the PreToolUse hook', names: ['PreToolUse'], in_words: [{ name: 'PreToolUse', quote: 'the guard' }] })], guard)).toEqual(['name the PreToolUse hook']);
    expect(missing([point({ point: 'the short CLAUDE.md as an index', in_words: [{ name: 'CLAUDE.md', quote: 'the guard' }] })], guard)).toEqual(['the short CLAUDE.md as an index']);
    expect(missing([point({ point: 'says he has not used AWS', in_words: [{ name: 'AWS', quote: 'the Amazon cloud' }] })], guard), 'AWS is a gap of the learner: a tool').toEqual(['says he has not used AWS']);
    expect(missing([point({ point: 'the Playwright run', names: ['Playwright'] })], guard)).toEqual(['the Playwright run']);
  });

  it('a point the model says was not said stays missing, whatever the quotes', () => {
    expect(missing([point({ point: 'what PHI is', said: false, in_words: [{ name: 'PHI', quote: 'patient data' }] })])).toEqual(['what PHI is']);
  });

  it('tells the model the rule', () => {
    const { reading } = run();
    const { system } = buildJudgementMessages({ setup, reading, drills, sections: [] });
    expect(system).toContain('"patient data" or "health information about a person" says PHI');
    expect(system).toContain('describing what a tool or a hook does without naming it when the question asks for it is not saying it');
  });
});

describe('the reading of that call (step B)', () => {
  it('repairs "calling agent" to the rehearsed "coding agent", and the claim is read as meant', () => {
    const { reading } = run();
    expect(reading.repairs.map((r) => [r.heard, r.meant, r.why])).toEqual([['calling', 'coding', 'rehearsed']]);
    expect(reading.meant[PHI]).toContain('a coding agent has no production credential');
  });

  it('still refuses a swap that changes what was said: a negation, one product for another', () => {
    const transcript = baseTranscript.map((l, i) => (i === ISOLATION ? { ...l, text: "I built the front end with Next, and the agent can't push." } : l));
    const raw = {
      ...fixture.reading,
      repairs: [
        { line: ISOLATION, heard: "can't push", meant: 'can push', why: 'context' },
        { line: ISOLATION, heard: 'Next', meant: 'Nest', why: 'fact' },
        { line: PHI, heard: 'has no production', meant: 'has production', why: 'context' },
        { line: PHI, heard: 'Gmail', meant: 'HIPAA', why: 'glossary' },
      ],
    };
    const reading = settleReading(raw, { setup, drills, transcript });
    // Dropping the "no" is not a swap of words at all: nothing is applied.
    expect(reading.repairs).toEqual([]);
    expect(reading.meant[PHI]).toContain('has no production credential');
    expect(reading.rejected.map((r) => [r.heard, r.reason])).toEqual([
      ["can't", 'changes_meaning'],
      ['Next', 'swaps_names'],
      ['Gmail', 'swaps_names'],
    ]);
  });
});

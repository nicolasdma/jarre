import { describe, expect, it } from 'vitest';
import fixture from './fixtures/real-call-misheard.json';
import { resolveInterviewSetup } from '../personas';
import { sectionsForReading, settleReading, type TimedTranscriptLine } from '../call-reading';
import { buildJudgementMessages, hasAnswers, judgementProblem, settleReport, settleScore, technicalNames } from '../report';
import { InterviewReportError, runInterviewReport } from '../run-report';

const setup = resolveInterviewSetup(fixture.interview, { personaId: 'expert', depth: 1, style: 'real-call' });
const transcript = fixture.transcript as TimedTranscriptLine[];
const { drills } = fixture;
const reading = settleReading(fixture.reading, { setup, drills, transcript });
const drillSlugs = new Set(drills.map((d) => d.slug));
const sections = sectionsForReading(reading, fixture.sections);
const judgementPrompt = () => buildJudgementMessages({ setup, reading, drills, sections });
type Raw = typeof fixture.judgement;
/** The fixture's judgement with its claims replaced. */
const withClaims = (claims: Raw['claims']): Raw => ({ ...fixture.judgement, claims });

describe('interview report: the judgement prompt (step C)', () => {
  it('reads what the candidate meant, never what the recognizer wrote', () => {
    const { user } = judgementPrompt();
    for (const misheard of ['Vanguard', 'Bali', 'Disco', 'Ingest,', 'PG Vector']) expect(user).not.toContain(misheard);
    expect(user).toContain('Yes, so the guard checks every file edit.');
    expect(user).toContain('a prototype called Tisko');
  });

  it('carries the facts and gaps with ids, and only the keys of questions that were asked', () => {
    const { user, system } = judgementPrompt();
    expect(user).toContain('- [labs.tisko] Tisko (prototype, 2026)');
    expect(user).toContain('- [gap.temporal] Temporal');
    expect(user).toContain('Key: hooks (curveball, the same topic, a different question: reference material, not a checklist)');
    expect(user).toContain('Key: phi-baa (must_know, the same topic: what must be known by heart on it');
    expect(user).toContain('The interviewer said: "I appreciate that approach. Verifying that tests haven\'t been weakened is definitely a critical step. When you\'re utilizing these agents, what specific hooks or toolchains');
    expect(user).toContain('Key: stack (curveball, the same question)');
    expect(user).not.toContain('cb-rate');
    expect(user).not.toContain('Upwork');
    expect(user).not.toContain("How's your day going");
    expect(user).toContain('The event that matters most is PreToolUse');
    expect(user).not.toContain('Pricing a fixed-scope contract');
    expect(system).toContain('The facts are things known to be true about them and are never the whole of it');
    expect(system).toContain('1 to 3 points');
  });

  it('says that nothing can be contradicted about a learner the lesson knows nothing of', () => {
    const bare = resolveInterviewSetup({ ...fixture.interview, learner: undefined }, { style: 'real-call' });
    const { user } = buildJudgementMessages({ setup: bare, reading, drills, sections: [] });
    expect(user).toContain('no claim about their own experience can be contradicted');
  });

  it('writes the presentation summary in neutral Spanish', () => {
    const talk = resolveInterviewSetup({ ...fixture.interview, mode: 'presentation' });
    expect(buildJudgementMessages({ setup: talk, reading, drills, sections: [] }).system).toContain('neutral Latin American Spanish (tú, never vos)');
    expect(judgementPrompt().system).toContain('rioplatense Spanish (vos)');
  });
});

describe('interview report: the score anchors (step D)', () => {
  const said = (n: number, of: number) => Array.from({ length: of }, (_, i) => ({ point: `p${i}`, said: i < n }));
  const cases: [string, Parameters<typeof settleScore>[0], Parameters<typeof settleScore>[1], number][] = [
    ['everything essential, concrete, nothing false', { direct: true, concrete: true, essential: said(2, 2), order_problem: null }, [], 3],
    ['one essential point is enough when that is what was asked', { direct: true, concrete: true, essential: said(1, 1), order_problem: null }, [], 3],
    ['one essential point missing', { direct: true, concrete: true, essential: said(2, 3), order_problem: null }, [], 2],
    ['nothing concrete', { direct: true, concrete: false, essential: said(2, 2), order_problem: null }, [], 2],
    ['an order problem', { direct: true, concrete: true, essential: said(2, 2), order_problem: 'opened with the gap' }, [], 2],
    ['more than half of the essential missing', { direct: true, concrete: true, essential: said(1, 3), order_problem: null }, [], 1],
    ['generic and incomplete', { direct: true, concrete: false, essential: said(1, 2), order_problem: null }, [], 1],
    ['did not answer what was asked', { direct: false, concrete: true, essential: said(2, 2), order_problem: null }, [], 0],
    ['an overclaim in passing caps at 2', { direct: true, concrete: true, essential: said(2, 2), order_problem: null }, [{ verdict: 'overclaim', central: false }], 2],
    ['an overclaim at the center caps at 1', { direct: true, concrete: true, essential: said(2, 2), order_problem: null }, [{ verdict: 'overclaim', central: true }], 1],
    ['a contradiction at the center is 0', { direct: true, concrete: true, essential: said(2, 2), order_problem: null }, [{ verdict: 'contradicted', central: true }], 0],
  ];
  it.each(cases)('%s', (_label, judged, claims, expected) => {
    expect(settleScore(judged, claims)).toBe(expected);
  });
});

describe('interview report: the case of 2026-12-08, closed in code (step D)', () => {
  const report = settleReport({ raw: fixture.judgement, reading, setup, drillSlugs, sections });
  const byTurn = (turn: number) => report.questions.find((q) => q.turn === turn)!;

  it('scores only the questions, and the total comes from the server', () => {
    expect(report.questions.map((q) => q.turn)).toEqual([3, 4, 5, 6, 7]);
    expect(report.max).toBe(15);
    expect(report.total).toBe(report.questions.reduce((n, q) => n + q.score, 0));
    expect(report.questions.some((q) => /day going/i.test(q.question))).toBe(false);
  });

  it('a good short answer reaches 3: points that would only add do not lower it', () => {
    expect(byTurn(3).score).toBe(3);
    expect(byTurn(3).could_add).toEqual(['run the real product before pushing']);
    expect(byTurn(5).score).toBe(3);
  });

  it('still catches the valid criticisms: PreToolUse, PHI and BAA, the Temporal overclaim', () => {
    expect(byTurn(4).score).toBe(2);
    expect(byTurn(4).missing).toEqual(['name the PreToolUse hook']);
    expect(byTurn(6).score).toBeLessThan(3);
    expect(byTurn(6).missing.join(' ')).toMatch(/PHI/);
    expect(byTurn(6).missing.join(' ')).toMatch(/BAA/);
    expect(byTurn(7).score).toBe(2);
    expect(report.claims).toEqual([
      { turn: 7, said: "I learned Temporal's own syntax inside the first week", verdict: 'overclaim', right: "I'd learn Temporal's own syntax in the first week.", refs: ['gap.temporal'] },
    ]);
  });

  it('asked directly about what the learner has not used, the gap said first is no order problem (owner, 2026-12-09)', () => {
    // The fixture's judgement says "opened the answer with the gap" for the turn that asks about pgvector, Temporal and AWS.
    expect(fixture.judgement.turns.find((t) => t.turn === 7)!.order_problem).toBe('opened the answer with the gap');
    expect(byTurn(7).order_problem).toBeNull();
    // Only the overclaim said in passing holds that turn at 2.
    expect(settleReport({ raw: withClaims([]), reading, setup, drillSlugs, sections }).questions.find((q) => q.turn === 7)!.score).toBe(3);
    // A question that names no gap keeps the order problem the model found.
    const raw = structuredClone(fixture.judgement);
    raw.turns.find((t) => t.turn === 3)!.order_problem = 'the proof came before the point';
    const settled = settleReport({ raw, reading, setup, drillSlugs, sections }).questions.find((q) => q.turn === 3)!;
    expect([settled.order_problem, settled.score]).toEqual(['the proof came before the point', 2]);
    expect(judgementPrompt().system).toContain('saying so first and plainly ("Not yet with X", "I didn\'t measure that") and then the closest real work is the right order');
  });

  it('never calls real experience invented, nor a claim false without an id that says so', () => {
    const flagged = report.claims.map((c) => c.said).join(' ');
    for (const real of ['Tisko', 'Inngest', 'Harbor', 'Palley', 'plan file']) expect(flagged).not.toContain(real);
    // A contradiction with no ref, or with a ref that does not exist, is only unverified.
    expect(report.unverified.map((u) => u.said)).toEqual([
      'the agent goes back to the plan file',
      'each session ends by committing the plan',
      'In Palley I built embeddings and hybrid search',
    ]);
  });

  describe('calls a claim false only when the cited item itself goes against it', () => {
    const claim = (said: string, refs: string[], evidence: string, verdict = 'contradicted', own = true) => ({ turn: 7, said, own_experience: own, verdict, refs, evidence, right: 'the true version', central: true });
    const settle = (c: ReturnType<typeof claim>) => settleReport({ raw: withClaims([c]), reading, setup, drillSlugs, sections });

    it('one letter of a fact that backs the claim is no evidence: unverified, the score untouched', () => {
      const settled = settle(claim('I used Inngest in production', ['stack.inngest'], 'a'));
      expect(settled.claims).toEqual([]);
      expect(settled.unverified.map((u) => u.said)).toEqual(['I used Inngest in production']);
      expect(settled.questions.find((q) => q.turn === 7)!.score).toBe(3);
    });

    it('a word of the fact, or words the claim itself says, are no evidence either', () => {
      expect(settle(claim('I used Inngest in production', ['stack.inngest'], 'Inngest')).claims).toEqual([]);
      expect(settle(claim('Inngest durable workflows in production', ['stack.inngest'], 'Inngest (durable workflows')).claims).toEqual([]);
    });

    it('words of the fact that the claim does not say are no evidence either: the facts are never complete (owner, 2026-12-09)', () => {
      const settled = settle(claim('I ran Inngest in production at scale', ['stack.inngest'], 'depth: light (prototype)', 'overclaim'));
      expect(settled.claims).toEqual([]);
      expect(settled.unverified.map((u) => u.said)).toEqual(['I ran Inngest in production at scale']);
    });

    it('a gap counts only when the claim names it', () => {
      expect(settle(claim('I deployed it to AWS last year', ['gap.temporal'], '', 'overclaim')).claims).toEqual([]);
      expect(settle(claim('I used Temporal for two years', ['gap.temporal'], '', 'overclaim')).claims.map((c) => c.refs)).toEqual([['gap.temporal']]);
    });

    it('a wrong technical claim against a lesson section is caught, and one nothing settles goes to "check this", never scored', () => {
      const against = settle(claim('Hooks only run after the tool call', ['section:hooks'], 'The event that matters most is PreToolUse', 'contradicted', false));
      expect(against.claims.map((c) => [c.verdict, c.refs])).toEqual([['contradicted', ['section:hooks']]]);
      const loose = settle({ ...claim('Hooks only run after the tool call', [], '', 'doubtful', false), right: 'PreToolUse runs before.' });
      expect(loose.claims).toEqual([]);
      expect(loose.to_check).toEqual([{ turn: 7, said: 'Hooks only run after the tool call', right: 'PreToolUse runs before.' }]);
      expect(loose.questions.find((q) => q.turn === 7)!.score).toBe(3);
    });
  });

  it('cites the sections it saw by id', () => {
    expect(judgementPrompt().user).toContain('### [section:hooks]');
  });

  it('leaves out an essential point that rests on a span the recognizer garbled', () => {
    const garbled = settleReading({ ...fixture.reading, repairs: [{ line: 11, heard: 'cleaner', meant: 'Kleener', why: 'context' }] }, { setup, drills, transcript });
    const raw = structuredClone(fixture.judgement);
    const t6 = raw.turns.find((t) => t.turn === 6)!;
    (t6.essential as { point: string; names: string[]; said: boolean; unclear?: boolean }[]).push({ point: 'name the tool that cleans', names: [], said: false, unclear: true });
    const settled = settleReport({ raw, reading: garbled, setup, drillSlugs, sections });
    expect(settled.questions.find((q) => q.turn === 6)!.missing).not.toContain('name the tool that cleans');
    // Without a garbled span in the answer, the flag means nothing.
    const plainRun = settleReport({ raw, reading, setup, drillSlugs, sections });
    expect(plainRun.questions.find((q) => q.turn === 6)!.missing).toContain('name the tool that cleans');
  });

  it('reads the technical names a point writes, whatever names the model filled in', () => {
    expect(technicalNames('PreToolUse guard on edits and MCP calls')).toEqual(['PreToolUse', 'MCP']);
    expect(technicalNames('vendors under a BAA, e.g. CLAUDE.md and Next.js')).toEqual(['BAA', 'CLAUDE.md', 'Next.js']);
    expect(technicalNames('opens with the closest real work, then Temporal')).toEqual([]);
    const raw = structuredClone(fixture.judgement);
    raw.turns.find((t) => t.turn === 4)!.essential = [{ point: 'the PreToolUse guard on every edit', names: [], said: true }];
    raw.turns.find((t) => t.turn === 6)!.essential = [{ point: 'for PHI, vendors under a BAA', names: [], said: true }];
    const settled = settleReport({ raw, reading, setup, drillSlugs, sections });
    expect(settled.questions.find((q) => q.turn === 4)!.missing).toEqual(['the PreToolUse guard on every edit']);
    expect(settled.questions.find((q) => q.turn === 6)!.missing).toEqual(['for PHI, vendors under a BAA']);
  });

  it('takes a name as said when the answer spells it out or says it as the glossary hears it', () => {
    const own = [...transcript.slice(0, 11), { role: 'user' as const, text: 'Only vendors with a business associate agreement touch protected health information, and I keep that in PG Vector.' }, ...transcript.slice(12)];
    const spelled = settleReading(fixture.reading, { setup, drills, transcript: own });
    const raw = structuredClone(fixture.judgement);
    raw.turns.find((t) => t.turn === 6)!.essential = [{ point: 'for PHI, vendors under a BAA, stored in pgvector', names: ['pgvector'], said: true }];
    expect(settleReport({ raw, reading: spelled, setup, drillSlugs, sections }).questions.find((q) => q.turn === 6)!.missing).toEqual([]);
  });

  it('counts a point about a name as said only when the name is in the answer, whatever the model says', () => {
    // The fixture's judgement says PreToolUse was said; the answer only says "the guard".
    expect(byTurn(4).missing).toEqual(['name the PreToolUse hook']);
    expect(byTurn(4).score).toBe(2);
  });

  it('with no learner facts, nothing about the learner own experience can be false', () => {
    const bare = resolveInterviewSetup({ ...fixture.interview, learner: undefined }, { style: 'real-call' });
    const settled = settleReport({ raw: fixture.judgement, reading: settleReading(fixture.reading, { setup: bare, drills, transcript }), setup: bare, drillSlugs, sections });
    expect(settled.claims).toEqual([]);
  });

  it('puts what the recognizer misheard under "say it clearly", never in the score, and drops a language note on a repaired span or on words never said', () => {
    expect(report.terms).toEqual([
      { heard: 'Vanguard', say: 'the guard' },
      { heard: 'PG Vector', say: 'pgvector (pi-yi-VÉK-tor)' },
      { heard: 'Bali', say: 'Palley' },
      { heard: 'Ingest', say: 'Inngest' },
      { heard: 'Disco', say: 'Tisko' },
    ]);
    const scoredText = report.questions.flatMap((q) => [...q.missing, q.good, q.better]).join(' ');
    for (const t of report.terms) expect(scoredText).not.toContain(t.heard);
    expect(report.language.map((l) => l.said)).toEqual(["An agent's done is a claim is only a claim"]);
  });

  it('keeps at most three practice drills, only ones the lesson has, without repeats', () => {
    expect(report.practice.map((p) => p.drill)).toEqual(['s07-hooks', 'm03-phi-baa']);
  });

  it('lists what was not known by heart only for a must-know asked as such', () => {
    expect(report.must_know).toEqual([]);
    const raw = structuredClone(fixture.reading);
    raw.turns[5].key = { id: 'phi-baa', match: 'same_question' };
    const asked = settleReading(raw, { setup, drills, transcript });
    const settled = settleReport({ raw: fixture.judgement, reading: asked, setup, drillSlugs, sections });
    expect(settled.must_know).toEqual([{ topic: 'What is PHI, and what is a BAA?', missing: ['what PHI is', 'what a BAA is and that no BAA means no PHI'] }]);
  });

  it('says why a judgement cannot be settled: not JSON, or a scored turn left out', () => {
    expect(judgementProblem(fixture.judgement, reading)).toBeNull();
    expect(judgementProblem('nope', reading)).toMatch(/not the JSON/);
    const omitted = { ...fixture.judgement, turns: fixture.judgement.turns.filter((t) => t.turn !== 5) };
    expect(judgementProblem(omitted, reading)).toMatch(/scored turns out \(5\)/);
  });

  it('asks a step once more when its answer cannot be settled, and fails instead of scoring a slip', async () => {
    const omitted = { ...fixture.judgement, turns: fixture.judgement.turns.filter((t) => t.turn !== 5) };
    let judgements = 0;
    const { report: retried } = await runInterviewReport({
      setup,
      drills,
      sections: fixture.sections,
      transcript,
      model: async (step) => (step === 'reading' ? fixture.reading : ++judgements === 1 ? omitted : fixture.judgement),
    });
    expect(judgements).toBe(2);
    expect(retried.total).toBe(report.total);
    await expect(
      runInterviewReport({ setup, drills, sections: fixture.sections, transcript, model: async (step) => (step === 'reading' ? fixture.reading : omitted) }),
    ).rejects.toBeInstanceOf(InterviewReportError);
    await expect(
      runInterviewReport({ setup, drills, sections: fixture.sections, transcript, model: async () => ({ turns: [], repairs: [] }) }),
    ).rejects.toThrow(/reading: the reading left 8 interviewer turns unlabeled/);
  });

  it('runs A to D with an injected model, and skips the judgement when nothing is scored', async () => {
    const steps: string[] = [];
    const { report: run } = await runInterviewReport({
      setup,
      drills,
      sections: fixture.sections,
      transcript,
      model: async (step) => {
        steps.push(step);
        return step === 'reading' ? fixture.reading : fixture.judgement;
      },
    });
    expect(steps).toEqual(['reading', 'judgement']);
    expect(run.total).toBe(report.total);
    const quiet: string[] = [];
    const nothingAsked = { turns: fixture.reading.turns.map((t) => ({ ...t, kind: 'small_talk', key: null })), repairs: [] };
    const { report: empty } = await runInterviewReport({
      setup,
      drills,
      sections: [],
      transcript,
      model: async (step) => {
        quiet.push(step);
        return nothingAsked;
      },
    });
    expect(quiet).toEqual(['reading']);
    expect(empty.max).toBe(0);
  });

  it('needs at least one real answer', () => {
    expect(hasAnswers([{ role: 'model', text: 'Hi!' }, { role: 'user', text: 'ok' }])).toBe(false);
    expect(hasAnswers([{ role: 'user', text: 'I start with the schema' }])).toBe(true);
  });
});

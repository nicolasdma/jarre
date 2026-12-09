/**
 * The report of 2026-12-09 that scored what it should not (production session
 * 9a4af344, 14/33), closed in code (steps B and D) on the call that showed it
 * (fixtures/real-call-lost-answer.json, anonymized):
 *
 * 1. A question about the call itself ("any questions about the format?") is
 *    logistics and never scored, whatever the reading called it.
 * 2. A question whose answer did not reach the transcript ("É, isso." for 37 s
 *    of English, then "I just told you" to the same question asked again) is
 *    "not heard": out of the total and the maximum, listed once, with no
 *    missing points. The same question asked again is one question.
 * 3. The report says when candidate lines came back in another language.
 */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/real-call-lost-answer.json';
import { resolveInterviewSetup } from '../personas';
import { isCallLogistics, NOT_HEARD_MAX_WORDS, sectionsForReading, settleReading, unheardReason, type TimedTranscriptLine } from '../call-reading';
import { buildJudgementMessages, InterviewReportSchema, settleReport } from '../report';
import { checkReport, type ReportExpectation } from '../report-expectations';

const setup = resolveInterviewSetup(fixture.interview, { personaId: 'expert', depth: 3, style: 'real-call' });
const { drills } = fixture;
const drillSlugs = new Set(drills.map((d) => d.slug));
const baseTranscript = fixture.transcript as TimedTranscriptLine[];

type RawTurn = (typeof fixture.reading.turns)[number];
type RawJudgement = typeof fixture.judgement;

const FORMAT = 2;
const FORMAT_AGAIN = 3;
const WORKFLOW = 4;
const WORKFLOW_AGAIN = 5;
const RULES = 6;
const WORKFLOW_ANSWER_LINE = 7;
const AGAIN_ANSWER_LINE = 9;
const RULES_ANSWER_LINE = 11;

/** The report of the fixture's call, with candidate lines, reading labels or the judgement replaced. */
function run(options: { lines?: Record<number, string>; turns?: (t: RawTurn) => Record<string, unknown>; judgement?: (j: RawJudgement) => void } = {}) {
  const transcript = baseTranscript.map((l, i) => (options.lines?.[i] !== undefined ? { ...l, text: options.lines[i] } : l));
  const rawReading = { ...fixture.reading, turns: fixture.reading.turns.map((t) => ({ ...t, ...(options.turns?.(t) ?? {}) })) };
  const reading = settleReading(rawReading, { setup, drills, transcript });
  const sections = sectionsForReading(reading, fixture.sections);
  const raw = structuredClone(fixture.judgement) as RawJudgement;
  options.judgement?.(raw);
  return { reading, report: settleReport({ raw, reading, setup, drillSlugs, sections }), prompt: buildJudgementMessages({ setup, reading, drills, sections }) };
}

/** The reading as production's model gave it on 2026-12-09: the format questions as questions, nothing flagged. */
const asProductionRead = (t: RawTurn) => ({ kind: t.turn === FORMAT || t.turn === FORMAT_AGAIN ? 'question' : t.kind, not_heard: false, reask_of: null });

describe('the call of 2026-12-09 whose answer the recognizer lost', () => {
  const CHECKS: ReportExpectation[] = [
    { kind: 'not_scored', label: 'the format question is not scored', question: 'questions about (the format|how we)' },
    { kind: 'unheard', label: 'the workflow question is not heard, once for its two asks', question: 'workflow', asked: 2 },
    { kind: 'not_scored', label: 'the same question asked again is not a second scored one', question: 'incorporate AI' },
    { kind: 'score', label: 'the lost-number example stays 3 of 3', question: 'concrete example', is: 3 },
    { kind: 'score', label: 'the provider-failures answer stays 3 of 3', question: 'failures or latency', is: 3 },
    { kind: 'total', label: 'the total counts the three answers that were heard', max: 9 },
    { kind: 'other_language', label: 'the report says lines came back in another language' },
  ];

  describe.each([
    ['as the model read it', undefined],
    ['with the reading production got (format as a question, nothing flagged): code alone decides', asProductionRead],
  ] as const)('%s', (_name, turns) => {
    const { reading, report } = run({ turns });

    it.each(checkReport(report, CHECKS).map((c) => [c.label, c.ok] as const))('%s', (_label, ok) => {
      expect(ok).toBe(true);
    });

    it('scores only the answers that were heard', () => {
      expect(report.questions.map((q) => q.turn)).toEqual([RULES, 7, 8]);
      expect(reading.turns.filter((t) => t.kind === 'logistics').map((t) => t.turn)).toEqual([FORMAT, FORMAT_AGAIN]);
    });

    it('lists the lost answer once, with what the recognizer wrote and no missing points', () => {
      expect(report.unheard).toEqual([
        { turn: WORKFLOW, question: "Could you walk me through your workflow when you're working with AI assistants?", heard: 'É, isso.', asked: 2, other_language: true },
      ]);
      expect(report.must_know).toEqual([]);
      const text = JSON.stringify({ questions: report.questions, claims: report.claims, language: report.language, unverified: report.unverified });
      expect(text).not.toMatch(/isso|I just told you|worktree/);
    });

    it('counts the candidate lines that came back in another language', () => {
      expect(reading.drift).toEqual([3, 5, WORKFLOW_ANSWER_LINE]);
      expect(report.other_language_lines).toBe(3);
    });

    it('says why each turn was set aside, and that the second ask repeats the first', () => {
      const by = (turn: number) => reading.turns.find((t) => t.turn === turn)!;
      expect(by(WORKFLOW)).toMatchObject({ scored: false, unheard: 'other_language', repeats: null });
      expect(by(WORKFLOW_AGAIN)).toMatchObject({ scored: false, unheard: 'broken', repeats: WORKFLOW });
      expect(by(RULES)).toMatchObject({ scored: true, unheard: null, repeats: null });
    });
  });

  it('the judgement never sees the lost turns, and is told they are not the candidate\'s fault', () => {
    const { prompt } = run();
    expect(prompt.user).not.toMatch(/É, isso|I just told you|questions about the format/);
    expect(prompt.user).toMatch(/NOT HEARD: one question[^\n]*walk me through your workflow/);
    expect(prompt.user).toMatch(/TURN 6\b/);
    expect(prompt.user).not.toMatch(/TURN [2345]\b/);
  });

  it('a call where everything was heard has no such note and no such list', () => {
    const { prompt, report } = run({
      lines: { [WORKFLOW_ANSWER_LINE]: 'Day to day I use Claude Code and Codex with a copy of my rules, each agent in its own worktree.', [AGAIN_ANSWER_LINE]: 'Yes, mostly Claude Code with a short instruction file.', 3: 'What?', 5: 'No, no. Thanks.' },
      turns: (t) => ({ not_heard: false, reask_of: null, kind: t.kind }),
    });
    expect(prompt.user).not.toMatch(/NOT HEARD/);
    expect(report.unheard).toEqual([]);
    expect(report.other_language_lines).toBe(0);
  });
});

describe('the same question asked again', () => {
  it('answered the second time, it is scored once, there, and nothing is listed as lost', () => {
    const { reading, report } = run({
      lines: { [AGAIN_ANSWER_LINE]: 'Sure. Day to day I use Claude Code and Codex with a copy of my rules, each agent in its own worktree with a short brief, and I read every diff.' },
      turns: (t) => (t.turn === WORKFLOW_AGAIN ? { not_heard: false } : {}),
    });
    expect(reading.turns.find((t) => t.turn === WORKFLOW_AGAIN)).toMatchObject({ scored: true, unheard: null, repeats: WORKFLOW });
    expect(reading.turns.find((t) => t.turn === WORKFLOW)).toMatchObject({ scored: false, unheard: 'other_language' });
    expect(report.unheard).toEqual([]);
    expect(report.questions.map((q) => q.turn)).toEqual([WORKFLOW_AGAIN, RULES, 7, 8]);
    expect(report.max).toBe(12);
  });

  it('a new, narrower question after the apology is its own question, whatever the reading claims', () => {
    const { reading, report } = run({ turns: (t) => (t.turn === RULES ? { reask_of: WORKFLOW_AGAIN } : {}) });
    expect(reading.turns.find((t) => t.turn === RULES)).toMatchObject({ scored: true, repeats: null });
    expect(report.unheard.map((u) => u.turn)).toEqual([WORKFLOW]);
  });

  it('a question with no key is linked only when the reading says it repeats the one before', () => {
    const noKey = (reask: number | null) => (t: RawTurn) => (t.turn === WORKFLOW || t.turn === WORKFLOW_AGAIN ? { key: null, reask_of: t.turn === WORKFLOW_AGAIN ? reask : null } : {});
    expect(run({ turns: noKey(WORKFLOW) }).report.unheard).toMatchObject([{ turn: WORKFLOW, asked: 2 }]);
    expect(run({ turns: noKey(null) }).report.unheard).toMatchObject([
      { turn: WORKFLOW, asked: 1 },
      { turn: WORKFLOW_AGAIN, asked: 1 },
    ]);
  });
});

describe('what is and is not an answer that was not heard', () => {
  it.each([
    ['É, isso.', 'other_language'],
    ['¿Qué?', 'other_language'],
    ['Eh, um, mm.', 'nothing'],
    ['', 'nothing'],
    ["I just told you. What's going on?", 'broken'],
    ['Sorry, can you repeat the question?', 'broken'],
    ['What?', 'broken'],
    ['Hello? Can you hear me?', 'broken'],
  ] as const)('%s → %s', (answer, reason) => {
    expect(unheardReason(answer)).toBe(reason);
  });

  it.each(['Postgres.', 'No.', 'Yes, I have.', "I don't know.", 'About two years.', 'Eh, no, no. Never under HIPAA.', 'É, sure. So recently I have been working with several AI agents in parallel.'])(
    'an answer, however short or weak: %s',
    (answer) => {
      expect(unheardReason(answer)).toBeNull();
    },
  );

  it('the reading can flag a short line, never a long answer', () => {
    expect(unheardReason('Okay, the thing, you know.', { flagged: true })).toBe('broken');
    const long = Array.from({ length: NOT_HEARD_MAX_WORDS + 1 }, () => 'word').join(' ');
    expect(unheardReason(long, { flagged: true })).toBeNull();
    expect(unheardReason(`I just told you, ${long}`)).toBeNull();
  });

  it('a real answer the model flagged as not heard is still scored', () => {
    const { reading } = run({ turns: (t) => (t.turn === RULES ? { not_heard: true } : {}) });
    expect(reading.turns.find((t) => t.turn === RULES)).toMatchObject({ scored: true, unheard: null });
  });

  it('a weak answer to a real question is scored, not set aside', () => {
    const { reading } = run({ lines: { [WORKFLOW_ANSWER_LINE]: "I don't know." }, turns: (t) => (t.turn === WORKFLOW ? { not_heard: false } : {}) });
    expect(reading.turns.find((t) => t.turn === WORKFLOW)).toMatchObject({ scored: true, unheard: null });
  });

  it('a name of the call with an accent is not another language', () => {
    expect(unheardReason('Gatonomía.', { names: ['Gatonomía'] })).toBeNull();
  });
});

describe('questions about the call itself', () => {
  it.each([
    "Well, I'm Morgan. This conversation will take about thirty minutes. Before we jump in, do you have any questions about the format?",
    "Do you have any questions about how we'll spend the time today?",
    'Any questions before we start?',
    'Before we begin, do you have any questions?',
    'Are you ready to get started?',
    'Great. Shall we begin?',
    'Hi there! Everything working okay with your connection on your end?',
    'Can you hear me okay?',
  ])('logistics: %s', (turn) => {
    expect(isCallLogistics(turn)).toBe(true);
  });

  it.each([
    'Do you have any questions for me?',
    'Do you have any questions about the role or the team?',
    'How do you decide which questions about the format of the data to ask a client?',
    'Can you walk me through the format of your eval set?',
    'What would you check before we start sending patient data to a vendor?',
    'Could you walk me through your workflow when you are working with AI assistants?',
    'Any questions about the format? Great. So, how do you verify what an agent did?',
    'We will get back to you next week. Thank you for your time today.',
  ])('not logistics: %s', (turn) => {
    expect(isCallLogistics(turn)).toBe(false);
  });

  it('wins over a reading that called it a question, and over nothing else', () => {
    const { reading } = run({ turns: (t) => ({ kind: t.kind === 'logistics' || t.kind === 'small_talk' ? 'question' : t.kind }) });
    expect(reading.turns.map((t) => t.kind)).toEqual(['logistics', 'logistics', 'logistics', 'question', 'question', 'question', 'question', 'question', 'closing']);
  });
});

describe('what stays as it was', () => {
  it('words the recognizer wrote in another language never reach the English notes', () => {
    const { report } = run({
      lines: { [RULES_ANSWER_LINE]: `¿Eh? ${baseTranscript[RULES_ANSWER_LINE].text}` },
      judgement: (j) => {
        j.language.push({ said: '¿Eh?', say: 'Sorry?', times: 1 });
      },
    });
    expect(report.language.map((l) => l.said)).not.toContain('¿Eh?');
    expect(report.questions.find((q) => q.turn === RULES)?.score).toBe(run().report.questions.find((q) => q.turn === RULES)?.score);
  });

  it('a report stored before this change still reads (no list, no count)', () => {
    const old: Record<string, unknown> = { ...run().report };
    delete old.unheard;
    delete old.other_language_lines;
    expect(InterviewReportSchema.parse(old)).toMatchObject({ unheard: [], other_language_lines: 0 });
  });
});

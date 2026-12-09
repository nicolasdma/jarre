import { describe, expect, it } from 'vitest';
import { checkReport, ReportExpectationsSchema } from '../report-expectations';
import type { InterviewReport } from '../report';

const report: InterviewReport = {
  summary: 's',
  total: 5,
  max: 9,
  questions: [
    { turn: 3, question: 'How do you verify a done?', score: 3, good: '', missing: [], could_add: [], order_problem: null, better: '' },
    { turn: 4, question: 'Which hooks do you use?', score: 2, good: '', missing: ['name the PreToolUse hook'], could_add: [], order_problem: null, better: 'the guard runs on PreToolUse' },
    { turn: 7, question: 'How would you ramp up on Temporal?', score: 0, good: '', missing: [], could_add: [], order_problem: 'opened with the gap', better: '' },
  ],
  claims: [{ turn: 7, said: "I learned Temporal's syntax", verdict: 'overclaim', right: 'x', refs: ['gap.temporal'] }],
  unverified: [],
  to_check: [],
  must_know: [],
  terms: [{ heard: 'Vanguard', say: 'the guard' }],
  language: [],
  practice: [],
  unconfirmed: [],
};

describe('report expectations', () => {
  it('checks each kind against a report', () => {
    const { checks } = ReportExpectationsSchema.parse({
      checks: [
        { kind: 'not_flagged', label: 'a', said: 'Tisko' },
        { kind: 'heard_only', label: 'b', heard: 'vanguard' },
        { kind: 'not_scored', label: 'c', question: 'day going' },
        { kind: 'some_full_score', label: 'd' },
        { kind: 'missing', label: 'e', question: 'hook', points: ['PreToolUse'], below: 3 },
        { kind: 'order_problem', label: 'f', question: 'ramp' },
        { kind: 'flagged', label: 'g', said: 'Temporal' },
        { kind: 'flagged', label: 'h', said: 'Kubernetes' },
        { kind: 'not_flagged', label: 'i', said: 'Temporal' },
      ],
    });
    expect(checkReport(report, checks).map((c) => [c.label, c.ok])).toEqual([
      ['a', true],
      ['b', true],
      ['c', true],
      ['d', true],
      ['e', true],
      ['f', true],
      ['g', true],
      ['h', false],
      ['i', false],
    ]);
  });

  it('fails "heard only" when the misheard word reached what was scored', () => {
    const leaked = { ...report, questions: [{ ...report.questions[0], missing: ['calling it only Vanguard'] }] };
    expect(checkReport(leaked, [{ kind: 'heard_only', label: 'x', heard: 'vanguard' }])[0].ok).toBe(false);
  });
});

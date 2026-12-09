/**
 * The report's code steps (B and D) on the raw answers of a live model run
 * (fixtures/real-call-misheard.live.json: DeepSeek's reading and judgement of
 * the 2026-12-08 call, anonymized). The unit tests use answers written for
 * them; this one shows that today's code turns what the model really said
 * into a fair report: the unfair findings of the original report gone, the valid ones kept.
 */
import { describe, expect, it } from 'vitest';
import live from './fixtures/real-call-misheard.live.json';
import { resolveInterviewSetup } from '../personas';
import { readingProblem, sectionsForReading, settleReading, type TimedTranscriptLine } from '../call-reading';
import { judgementProblem, settleReport } from '../report';
import { checkReport, type ReportExpectation } from '../report-expectations';

const setup = resolveInterviewSetup(live.interview, { personaId: live.persona, depth: 1, style: 'real-call' });
const transcript = live.transcript as TimedTranscriptLine[];
const reading = settleReading(live.reading, { setup, drills: live.drills, transcript });
const sections = sectionsForReading(reading, live.sections);
const report = settleReport({ raw: live.judgement, reading, setup, drillSlugs: new Set(live.drills.map((d) => d.slug)), sections });

const CHECKS: ReportExpectation[] = [
  { kind: 'not_flagged', label: 'real experience (Tisko, Inngest, Harbor, Palley) is never called invented', said: 'Tisko|Inngest|Harbor|Palley|hybrid search' },
  { kind: 'heard_only', label: '"Vanguard" is under "say it clearly" only, never judged as content', heard: 'vanguard' },
  { kind: 'not_scored', label: 'small talk is not scored', question: 'day going|how are you|how\'s your' },
  { kind: 'some_full_score', label: 'a good short answer reaches 3' },
  { kind: 'missing', label: 'the hooks answer misses PreToolUse', question: 'hook', points: ['PreToolUse'] },
  { kind: 'missing', label: 'the privacy answer is thin: no PHI, no BAA', question: 'HIPAA|PHI|patient data', points: ['PHI', 'BAA'], below: 3 },
  { kind: 'no_order_problem', label: 'asked about what is not on the CV, opening with the gap is not an order problem (owner, 2026-12-09)', question: 'ramp|pgvector|Temporal' },
  { kind: 'flagged', label: '"I learned Temporal\'s syntax" is an overclaim', said: 'Temporal' },
];

describe(`the live run of ${live.run.at.slice(0, 10)} (${live.run.prompt_version}), settled with today's code`, () => {
  it('both raw answers can be settled whole', () => {
    expect(readingProblem(live.reading, transcript)).toBeNull();
    expect(judgementProblem(live.judgement, reading)).toBeNull();
  });

  it.each(checkReport(report, CHECKS).map((c) => [c.label, c.ok] as const))('%s', (_label, ok) => {
    expect(ok).toBe(true);
  });

  it('repairs only what was misheard, and refuses the model\'s content swaps', () => {
    expect(reading.repairs.map((r) => [r.heard, r.meant])).toEqual([
      ['Vanguard', 'the guard'],
      ['Bali', 'Palley'],
      ['Ingest', 'Inngest'],
    ]);
    expect(reading.rejected.map((r) => [r.heard, r.meant, r.reason])).toContainEqual(['not coordination', 'no coding agent', 'changes_meaning']);
    expect(reading.rejected.map((r) => r.meant)).toContain('an email classifier');
  });

  it('scores the five questions and nothing else', () => {
    expect(report.questions.map((q) => q.turn)).toEqual([3, 4, 5, 6, 7]);
    expect(report.max).toBe(15);
  });
});

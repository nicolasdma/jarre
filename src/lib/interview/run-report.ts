/**
 * The interview report, end to end: A (reading) → B (settle) → C (judgement)
 * → D (settle). One function for the route (src/app/api/interview/report) and
 * the replay script (scripts/replay-interview-report.ts), so both run the same
 * steps. The model is injected: a function that takes a system and a user
 * message and returns the parsed JSON it answered.
 *
 * A model answer that cannot be settled whole (not the JSON asked for, turns
 * left unlabeled, a scored turn left unjudged) is asked for once more; if the
 * second answer cannot be settled either, the report fails with
 * InterviewReportError instead of turning the model's slip into a score.
 */

import type { InterviewSetup } from './personas';
import { buildCallReadingMessages, readingProblem, sectionsForReading, settleReading, type CallReading, type ReadingDrill, type TimedTranscriptLine } from './call-reading';
import { buildJudgementMessages, judgementProblem, settleReport, type InterviewReport, type ReportSection } from './report';

export type ReportStep = 'reading' | 'judgement';

/** Ask the model for JSON; reject when it does not answer JSON. */
export type JsonModel = (step: ReportStep, messages: { system: string; user: string }) => Promise<unknown>;

/** Attempts per step: the first answer and one more. */
export const REPORT_STEP_ATTEMPTS = 2;

export class InterviewReportError extends Error {
  constructor(
    readonly step: ReportStep,
    message: string,
  ) {
    super(`${step}: ${message}`);
    this.name = 'InterviewReportError';
  }
}

async function askUntilSettled(
  step: ReportStep,
  model: JsonModel,
  messages: { system: string; user: string },
  problem: (raw: unknown) => string | null,
): Promise<unknown> {
  let last = '';
  for (let attempt = 0; attempt < REPORT_STEP_ATTEMPTS; attempt++) {
    let raw: unknown;
    try {
      raw = await model(step, messages);
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
      continue;
    }
    const found = problem(raw);
    if (!found) return raw;
    last = found;
  }
  throw new InterviewReportError(step, last);
}

export async function runInterviewReport(params: {
  setup: InterviewSetup;
  drills: readonly ReadingDrill[];
  sections: readonly ReportSection[];
  transcript: readonly TimedTranscriptLine[];
  model: JsonModel;
}): Promise<{ reading: CallReading; report: InterviewReport }> {
  const { setup, drills, sections, transcript, model } = params;
  const rawReading = await askUntilSettled('reading', model, buildCallReadingMessages({ setup, drills, transcript }), (raw) => readingProblem(raw, transcript));
  const reading = settleReading(rawReading, { setup, drills, transcript });
  const judged = sectionsForReading(reading, sections);
  const rawJudgement = reading.turns.some((t) => t.scored)
    ? await askUntilSettled('judgement', model, buildJudgementMessages({ setup, reading, drills, sections: judged }), (raw) => judgementProblem(raw, reading))
    : null;
  const report = settleReport({ raw: rawJudgement, reading, setup, drillSlugs: new Set(drills.map((d) => d.slug)), sections: judged });
  return { reading, report };
}

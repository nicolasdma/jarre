/**
 * POST /api/interview/report
 * Body: { resourceId, sessionId, personaId?, depth?, style?, transcript: [{ role: 'user' | 'model', text, startedAt?, endedAt? }] }
 * Response: { report: InterviewReport, notes: TurnNote[] }
 *
 * The written closing of an interview mock, in four steps
 * (src/lib/interview/run-report.ts): the reading of the call (what each
 * interviewer turn was, which key question it matches, which lines answer it,
 * what the recognizer misheard), settled in code; the judgement of the scored
 * answers on the text the candidate meant; and the close in code (scores,
 * total, which claims can be called false). The answer key, the drills, the
 * sections and the learner's facts are read here from the lesson, never taken
 * from the client.
 *
 * The same reading labels every interviewer turn, so the real-call turn notes
 * come back with the report: one classification per call. The report is kept
 * with its reading in `interview_reports`.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api/middleware';
import { badRequest, jsonOk } from '@/lib/api/errors';
import { checkTokenBudget } from '@/lib/api/rate-limit';
import { TOKEN_BUDGETS } from '@/lib/constants';
import { logTokenUsage } from '@/lib/token-usage';
import { resolveInterviewSetup } from '@/lib/interview/personas';
import { hasAnswers, INTERVIEW_REPORT_VERSION } from '@/lib/interview/report';
import { runInterviewReport, type ReportStep } from '@/lib/interview/run-report';
import { turnNotesFromReading } from '@/lib/interview/turn-notes';
import { callDeepSeek, DEEPSEEK_MODEL } from '@/lib/llm/deepseek';
import { createLogger } from '@/lib/logger';

const log = createLogger('InterviewReport');

const iso = z.string().datetime({ offset: true }).optional();

const BodySchema = z.object({
  resourceId: z.string().min(1),
  sessionId: z.string().min(1),
  personaId: z.string().nullish(),
  depth: z.number().int().min(1).max(3).nullish(),
  style: z.string().nullish(),
  transcript: z
    .array(z.object({ role: z.enum(['user', 'model']), text: z.string().max(8000), startedAt: iso, endedAt: iso }))
    .min(2)
    .max(300),
});

const STEP_CALL: Record<ReportStep, { maxTokens: number; temperature: number }> = {
  reading: { maxTokens: TOKEN_BUDGETS.INTERVIEW_READING, temperature: 0 },
  judgement: { maxTokens: TOKEN_BUDGETS.INTERVIEW_REPORT, temperature: 0.2 },
};

export const POST = withAuth(async (request, { data, user, byokKeys }) => {
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw badRequest('resourceId, sessionId and a transcript are required');
  const { resourceId, sessionId, personaId, depth, style, transcript } = parsed.data;
  if (!hasAnswers(transcript)) throw badRequest('The interview has no answers to report on');

  // The lesson is read while the budget is checked: one round trip instead
  // of two before the model calls.
  const lessonReads = data.content.interviewLesson(resourceId, { drills: true, sections: true });
  lessonReads.catch(() => {}); // awaited below unless the budget refuses

  const budget = await checkTokenBudget(data, user.id, !!byokKeys.deepseek);
  if (!budget.allowed) {
    return NextResponse.json({ error: budget.message, reason: budget.reason, used: budget.used, limit: budget.limit }, { status: 429 });
  }

  const lesson = await lessonReads;
  if (!lesson) throw badRequest('Unknown resource');
  const setup = resolveInterviewSetup(lesson.interview, { personaId, depth, style });

  let result: Awaited<ReturnType<typeof runInterviewReport>>;
  try {
    result = await runInterviewReport({
      setup,
      drills: lesson.drills,
      sections: lesson.sections.map((s) => ({ title: s.section_title, content: s.content_markdown, concept_id: s.concept_id })),
      transcript,
      model: async (step, { system, user: prompt }) => {
        const { content, tokensUsed } = await callDeepSeek({
          apiKey: byokKeys.deepseek,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: prompt },
          ],
          temperature: STEP_CALL[step].temperature,
          maxTokens: STEP_CALL[step].maxTokens,
          responseFormat: 'json',
          timeoutMs: 90_000,
          retryOnTimeout: true,
        });
        logTokenUsage({ userId: user.id, category: `interview_report_${step}`, tokens: tokensUsed });
        return JSON.parse(content) as unknown;
      },
    });
  } catch (error) {
    log.error('Report failed:', error instanceof Error ? error.message : String(error));
    throw badRequest('The report could not be generated, try again');
  }

  // Kept for audits and reruns. The learner still gets the report if the copy fails.
  try {
    await data.voice.saveInterviewReport({
      session_id: sessionId,
      resource_id: resourceId,
      style: setup.style,
      persona_id: setup.persona.id,
      depth: setup.depth,
      prompt_version: INTERVIEW_REPORT_VERSION,
      model: DEEPSEEK_MODEL,
      // Plain JSON: a stored document carries no undefined fields.
      reading: JSON.parse(JSON.stringify(result.reading)),
      report: result.report,
    });
  } catch (error) {
    log.error('Report not stored:', error instanceof Error ? error.message : String(error));
  }

  return jsonOk({ report: result.report, notes: turnNotesFromReading(result.reading) });
});

/**
 * POST /api/interview/report
 * Body: { resourceId, personaId?, depth?, style?, transcript: [{ role: 'user' | 'model', text }] }
 * Response: { report: InterviewReport }
 *
 * The written report after an interview mock: a score per question against
 * the lesson's answer key, the misconceptions, what was not known by heart,
 * key terms that came out wrong, recurring English errors and three drills to
 * practice next. The answer key and the drills are read here from the lesson,
 * not taken from the client. See src/lib/interview/report.ts.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api/middleware';
import { badRequest, jsonOk } from '@/lib/api/errors';
import { checkTokenBudget } from '@/lib/api/rate-limit';
import { TOKEN_BUDGETS } from '@/lib/constants';
import { logTokenUsage } from '@/lib/db/token-usage';
import { resolveInterviewSetup } from '@/lib/interview/personas';
import { buildInterviewReportMessages, hasAnswers, parseInterviewReport } from '@/lib/interview/report';
import { callDeepSeek } from '@/lib/llm/deepseek';
import { createLogger } from '@/lib/logger';

const log = createLogger('InterviewReport');

const BodySchema = z.object({
  resourceId: z.string().min(1),
  personaId: z.string().nullish(),
  depth: z.number().int().min(1).max(3).nullish(),
  style: z.string().nullish(),
  transcript: z
    .array(z.object({ role: z.enum(['user', 'model']), text: z.string().max(8000) }))
    .min(2)
    .max(200),
});

export const POST = withAuth(async (request, { data, supabase, user, byokKeys }) => {
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw badRequest('resourceId and a transcript are required');
  const { resourceId, personaId, depth, style, transcript } = parsed.data;
  if (!hasAnswers(transcript)) throw badRequest('The interview has no answers to report on');

  // The lesson is read while the budget is checked: one round trip instead
  // of two before the model call.
  const lessonReads = data.content.interviewLesson(resourceId, { drills: true, sections: true });
  lessonReads.catch(() => {}); // awaited below unless the budget refuses

  const budget = await checkTokenBudget(supabase, user.id, !!byokKeys.deepseek);
  if (!budget.allowed) {
    return NextResponse.json({ error: budget.message, reason: budget.reason, used: budget.used, limit: budget.limit }, { status: 429 });
  }

  const lesson = await lessonReads;
  if (!lesson) throw badRequest('Unknown resource');

  const setup = resolveInterviewSetup(lesson.interview, { personaId, depth, style });
  const lessonDrills = lesson.drills;
  const { system, user: prompt } = buildInterviewReportMessages({
    setup,
    drills: lessonDrills,
    sections: lesson.sections.map((s) => ({
      title: s.section_title,
      content: s.content_markdown,
    })),
    transcript,
  });

  const { content, tokensUsed } = await callDeepSeek({
    apiKey: byokKeys.deepseek,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    temperature: 0.2,
    maxTokens: TOKEN_BUDGETS.INTERVIEW_REPORT,
    responseFormat: 'json',
    timeoutMs: 90_000,
    retryOnTimeout: true,
  });
  logTokenUsage({ userId: user.id, category: 'interview_report', tokens: tokensUsed });

  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    log.error('Report is not JSON');
    throw badRequest('The report could not be generated, try again');
  }
  const report = parseInterviewReport(raw, new Set(lessonDrills.map((d) => d.slug)));
  return jsonOk({ report });
});

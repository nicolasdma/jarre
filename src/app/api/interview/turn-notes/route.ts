/**
 * POST /api/interview/turn-notes
 * Body: { resourceId, personaId?, depth?, style?, transcript: [{ role, text, startedAt?, endedAt? }] }
 * Response: { notes: TurnNote[] }
 *
 * After a real-call interview mock: what each interviewer turn was (a
 * question, a statement that expects a confirmation or only informs, small
 * talk, logistics, the closing), its topic and what it asked for. One small
 * call to the evaluation model; the text and the times of each note are the
 * transcript's, never the model's. Why after the call and not a tool during
 * it: src/lib/interview/turn-notes.ts.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api/middleware';
import { badRequest, jsonOk } from '@/lib/api/errors';
import { checkTokenBudget } from '@/lib/api/rate-limit';
import { TOKEN_BUDGETS } from '@/lib/constants';
import { TABLES } from '@/lib/db/tables';
import { logTokenUsage } from '@/lib/db/token-usage';
import { resolveInterviewSetup } from '@/lib/interview/personas';
import { buildTurnNotesMessages, interviewerTurns, parseTurnNotes } from '@/lib/interview/turn-notes';
import { callDeepSeek } from '@/lib/llm/deepseek';
import { createLogger } from '@/lib/logger';

const log = createLogger('InterviewTurnNotes');

const iso = z.string().datetime({ offset: true }).optional();

const BodySchema = z.object({
  resourceId: z.string().min(1),
  personaId: z.string().nullish(),
  depth: z.number().int().min(1).max(3).nullish(),
  style: z.string().nullish(),
  transcript: z
    .array(z.object({ role: z.enum(['user', 'model']), text: z.string().max(8000), startedAt: iso, endedAt: iso }))
    .min(1)
    .max(300),
});

export const POST = withAuth(async (request, { supabase, user, byokKeys }) => {
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw badRequest('resourceId and a transcript are required');
  const { resourceId, personaId, depth, style, transcript } = parsed.data;
  if (interviewerTurns(transcript).length === 0) throw badRequest('The interviewer said nothing to label');

  // The lesson is read while the budget is checked: one round trip instead
  // of two before the model call.
  // `*`: `interview` exists only once its migration is applied.
  const resourceRead = Promise.resolve(supabase.from(TABLES.resources).select('*').eq('id', resourceId).single());
  resourceRead.catch(() => {}); // awaited below unless the budget refuses

  const budget = await checkTokenBudget(supabase, user.id, !!byokKeys.deepseek);
  if (!budget.allowed) {
    return NextResponse.json({ error: budget.message, reason: budget.reason, used: budget.used, limit: budget.limit }, { status: 429 });
  }

  const { data: resource } = await resourceRead;
  if (!resource) throw badRequest('Unknown resource');
  const setup = resolveInterviewSetup((resource as Record<string, unknown>).interview ?? null, { personaId, depth, style });
  const { system, user: prompt } = buildTurnNotesMessages({ setup, transcript });

  const { content, tokensUsed } = await callDeepSeek({
    apiKey: byokKeys.deepseek,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    temperature: 0,
    maxTokens: TOKEN_BUDGETS.INTERVIEW_TURN_NOTES,
    responseFormat: 'json',
    timeoutMs: 90_000,
    retryOnTimeout: true,
  });
  logTokenUsage({ userId: user.id, category: 'interview_turn_notes', tokens: tokensUsed });

  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    log.error('Turn notes are not JSON');
    throw badRequest('The turn notes could not be generated, try again');
  }
  return jsonOk({ notes: parseTurnNotes(raw, transcript) });
});

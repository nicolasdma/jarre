/**
 * POST /api/evaluate/voice-practice-score
 *
 * Scores a voice practice session by analyzing transcripts with DeepSeek.
 * Body: { voiceSessionId: string }
 *
 * Unlike voice-score, this does NOT save to evaluations or update mastery.
 * It only returns scores to determine if the student passes the gate (>=70%).
 * Now also returns consolidation content and updates learner memory.
 *
 * Flow:
 * 1. Read the session, its transcripts and the concepts of its resource
 * 2. Validate minimum conversation (>=3 user turns, >=2 min — less strict than eval)
 * 3. Call DeepSeek with practice scoring prompt
 * 4. Generate consolidation content
 * 5. Update learner concept memory
 * 6. Return: { responses, overallScore, summary, passedGate, consolidation }
 */

import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { badRequest, errorResponse, jsonOk } from '@/lib/api/errors';
import { createLogger } from '@/lib/logger';
import { callDeepSeek, parseJsonResponse } from '@/lib/llm/deepseek';
import { VoicePracticeScoringResponseSchema, ConsolidationResponseSchema } from '@/lib/llm/schemas';
import { buildVoicePracticeScoringPrompt } from '@/lib/llm/voice-practice-prompts';
import { buildConsolidationPrompt } from '@/lib/llm/consolidation-prompts';
import { updateLearnerConceptMemories } from '@/lib/learner-memory';
import { logTokenUsage } from '@/lib/db/token-usage';
import { TOKEN_BUDGETS } from '@/lib/constants';
import { checkTokenBudget } from '@/lib/api/rate-limit';

const log = createLogger('Evaluate/VoicePracticeScore');

const MIN_USER_TURNS = 3;
const MIN_DURATION_SECONDS = 120; // 2 minutes
const PRACTICE_GATE_SCORE = 70;

export const POST = withAuth(async (request, { data, supabase, user, byokKeys }) => {
  try {
    const budget = await checkTokenBudget(supabase, user.id, !!byokKeys.deepseek);
    if (!budget.allowed) {
      return NextResponse.json(
        { error: budget.message, reason: budget.reason, used: budget.used, limit: budget.limit },
        { status: 429 },
      );
    }

    const body = await request.json();
    const { voiceSessionId } = body;

    if (!voiceSessionId || typeof voiceSessionId !== 'string') {
      throw badRequest('voiceSessionId is required');
    }

    // 1. The voice session (null if it is not this user's), its transcripts in
    // order and the concepts of its resource in one read, with the user
    // language at the same time.
    const [{ session, transcripts, concepts }, language] = await Promise.all([
      data.voice.scoringInput(voiceSessionId),
      data.account.language(),
    ]);

    if (!session) {
      throw badRequest('Voice session not found');
    }

    if (session.session_type !== 'practice') {
      throw badRequest('Voice session is not a practice session');
    }

    if (!session.resource_id) {
      throw badRequest('Voice session has no linked resource');
    }

    // 2. Validate minimum conversation quality (less strict than eval)
    const userTurns = transcripts.filter((t) => t.role === 'user').length;
    if (userTurns < MIN_USER_TURNS) {
      throw badRequest(
        `Insufficient conversation: ${userTurns} user turns (minimum ${MIN_USER_TURNS}). The conversation needs to be longer for accurate scoring.`
      );
    }

    if (session.duration_seconds && session.duration_seconds < MIN_DURATION_SECONDS) {
      throw badRequest(
        `Session too short: ${session.duration_seconds}s (minimum ${MIN_DURATION_SECONDS}s). A longer conversation produces more accurate results.`
      );
    }

    if (concepts.length === 0) {
      throw badRequest('No concepts found for this resource');
    }

    // 3. Call DeepSeek for scoring
    const scoringPrompt = buildVoicePracticeScoringPrompt({
      transcripts: transcripts.map((t) => ({ role: t.role as 'user' | 'model', text: t.text })),
      concepts: concepts.map((c) => ({ name: c.name, definition: c.definition })),
      language,
    });

    const { content, tokensUsed } = await callDeepSeek({
      messages: [
        { role: 'user', content: scoringPrompt },
      ],
      temperature: 0.1,
      maxTokens: TOKEN_BUDGETS.VOICE_SCORING,
      responseFormat: 'json',
      apiKey: byokKeys.deepseek,
    });

    const parsed = parseJsonResponse(content, VoicePracticeScoringResponseSchema);
    const overallScore = Math.round(parsed.overallScore);
    const passedGate = overallScore >= PRACTICE_GATE_SCORE;

    logTokenUsage({ userId: user.id, category: 'voice_practice_score', tokens: tokensUsed });

    // 4. Update learner concept memory (parallel with consolidation): every
    // concept in one write, never blocking the response on a failure.
    const memoryPromise = updateLearnerConceptMemories(
      data,
      parsed.responses.flatMap((r, i) =>
        concepts[i]
          ? [{ conceptId: concepts[i].id, misconceptions: r.misconceptions || [], strengths: r.strengths || [] }]
          : [],
      ),
    );

    // 5. Generate simplified consolidation for practice
    const transcriptText = transcripts
      .map((t) => `[${t.role === 'user' ? 'STUDENT' : 'MENTOR'}]: ${t.text}`)
      .join('\n');

    const consolidationPromise = callDeepSeek({
      apiKey: byokKeys.deepseek,
      messages: [{
        role: 'user',
        content: buildConsolidationPrompt({
          transcript: transcriptText,
          conceptScores: parsed.responses.map((r, i) => ({
            conceptName: concepts[i]?.name || `Concept ${i}`,
            conceptDefinition: concepts[i]?.definition || '',
            score: r.score,
            feedback: r.feedback,
            misconceptions: r.misconceptions || [],
          })),
          language,
        }),
      }],
      temperature: 0.3,
      maxTokens: TOKEN_BUDGETS.VOICE_CONSOLIDATION,
      responseFormat: 'json',
    }).then(({ content: consolContent, tokensUsed: consolTokens }) => {
      logTokenUsage({ userId: user.id, category: 'voice_practice_consolidation', tokens: consolTokens });
      return parseJsonResponse(consolContent, ConsolidationResponseSchema);
    }).catch((err) => {
      log.error('Failed to generate practice consolidation:', err);
      return null;
    });

    const [, consolidationResult] = await Promise.all([memoryPromise, consolidationPromise]);

    // Persist the full practice result as a snapshot on its session. A failure
    // is logged, never returned: the learner still gets the scores.
    const practiceResultPayload = {
      responses: parsed.responses,
      overallScore,
      summary: parsed.summary,
      passedGate,
      consolidation: consolidationResult?.consolidation || [],
    };

    await data.voice.setPracticeResult(voiceSessionId, practiceResultPayload).catch((err) => {
      log.error(
        `Failed to persist practice_result for session ${voiceSessionId}:`,
        err instanceof Error ? err.message : err,
      );
    });

    log.info(
      `Voice practice scored for session ${voiceSessionId}, ` +
      `score: ${overallScore}, passedGate: ${passedGate}, concepts: ${concepts.length}, tokens: ${tokensUsed}`
    );

    return jsonOk({
      responses: parsed.responses,
      overallScore,
      summary: parsed.summary,
      passedGate,
      tokensUsed,
      consolidation: consolidationResult?.consolidation || [],
    });
  } catch (error) {
    log.error('Error scoring voice practice:', error);
    return errorResponse(error);
  }
});

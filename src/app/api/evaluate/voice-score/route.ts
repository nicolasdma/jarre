/**
 * POST /api/evaluate/voice-score
 *
 * Scores a voice evaluation session by analyzing transcripts with DeepSeek.
 * Body: { voiceSessionId: string }
 * Response: Same shape as /api/evaluate/submit + consolidation + misconceptions
 *
 * Flow:
 * 1. Read the session, its transcripts and the concepts of its resource
 * 2. Validate minimum conversation (≥4 user turns, ≥3 min)
 * 3. Call DeepSeek with scoring prompt
 * 4. Save results via shared saveEvaluationResults
 * 5. Generate consolidation content (post-scoring)
 * 6. Update learner concept memory with misconceptions/strengths
 */

import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { badRequest, errorResponse, jsonOk } from '@/lib/api/errors';
import { createLogger } from '@/lib/logger';
import { callDeepSeek, parseJsonResponse } from '@/lib/llm/deepseek';
import { VoiceEvalScoringResponseSchema, ConsolidationResponseSchema } from '@/lib/llm/schemas';
import { buildVoiceScoringPrompt } from '@/lib/llm/voice-eval-prompts';
import { buildConsolidationPrompt } from '@/lib/llm/consolidation-prompts';
import { saveEvaluationResults } from '@/lib/evaluate/save-results';
import { updateLearnerConceptMemories } from '@/lib/learner-memory';
import { logTokenUsage } from '@/lib/db/token-usage';
import { TOKEN_BUDGETS } from '@/lib/constants';
import { checkTokenBudget } from '@/lib/api/rate-limit';

const log = createLogger('Evaluate/VoiceScore');

const MIN_USER_TURNS = 4;
const MIN_DURATION_SECONDS = 180; // 3 minutes
const VOICE_EVAL_PROMPT_VERSION = 'voice-v2.0.0';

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

    if (session.session_type !== 'evaluation') {
      throw badRequest('Voice session is not an evaluation session');
    }

    if (!session.resource_id) {
      throw badRequest('Voice session has no linked resource');
    }

    // 2. Validate minimum conversation quality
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
    const scoringPrompt = buildVoiceScoringPrompt({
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

    const parsed = parseJsonResponse(content, VoiceEvalScoringResponseSchema);

    // 4. Build question inputs for save-results (one per concept)
    const modelTurns = transcripts.filter((t) => t.role === 'model');
    const userResponses = transcripts.filter((t) => t.role === 'user').map((t) => t.text);
    const questions = concepts.map((concept, i) => {
      const relevantQuestion = modelTurns[Math.min(i, modelTurns.length - 1)]?.text || 'Oral evaluation question';
      const relevantAnswer = userResponses.slice(
        Math.floor(i * userResponses.length / concepts.length),
        Math.floor((i + 1) * userResponses.length / concepts.length)
      ).join(' ') || 'No direct response captured';

      return {
        conceptId: concept.id,
        conceptName: concept.name,
        type: 'explanation' as const,
        question: relevantQuestion,
        userAnswer: relevantAnswer,
      };
    });

    // 5. Save results using shared logic
    const { evaluationId, saved, xp } = await saveEvaluationResults({
      data,
      resourceId: session.resource_id,
      parsed,
      questions,
      promptVersion: VOICE_EVAL_PROMPT_VERSION,
      evalMethod: 'voice',
      voiceSessionId,
      triggerType: 'voice_evaluation',
    });

    logTokenUsage({ userId: user.id, category: 'voice_score', tokens: tokensUsed });

    // 6. Update learner concept memory: every concept in one write, never
    // blocking the response on a failure.
    const memoryPromise = updateLearnerConceptMemories(
      data,
      parsed.responses.flatMap((r, i) =>
        concepts[i]
          ? [{ conceptId: concepts[i].id, misconceptions: r.misconceptions || [], strengths: r.strengths || [] }]
          : [],
      ),
    );

    // 7. Generate consolidation content (parallel with memory updates)
    const transcriptText = transcripts
      .map((t) => `[${t.role === 'user' ? 'STUDENT' : 'EVALUATOR'}]: ${t.text}`)
      .join('\n');

    const consolidationPrompt = buildConsolidationPrompt({
      transcript: transcriptText,
      conceptScores: parsed.responses.map((r, i) => ({
        conceptName: concepts[i]?.name || `Concept ${i}`,
        conceptDefinition: concepts[i]?.definition || '',
        score: r.score,
        feedback: r.feedback,
        misconceptions: r.misconceptions || [],
      })),
      language,
    });

    const consolidationPromise = callDeepSeek({
      messages: [{ role: 'user', content: consolidationPrompt }],
      temperature: 0.3,
      maxTokens: TOKEN_BUDGETS.VOICE_CONSOLIDATION,
      responseFormat: 'json',
      apiKey: byokKeys.deepseek,
    }).then(({ content: consolContent, tokensUsed: consolTokens }) => {
      logTokenUsage({ userId: user.id, category: 'voice_consolidation', tokens: consolTokens });
      return parseJsonResponse(consolContent, ConsolidationResponseSchema);
    }).catch((err) => {
      log.error('Failed to generate consolidation:', err);
      return null;
    });

    // Wait for both memory updates and consolidation
    const [, consolidationResult] = await Promise.all([memoryPromise, consolidationPromise]);

    log.info(
      `Voice evaluation scored for session ${voiceSessionId}, ` +
      `score: ${parsed.overallScore}, concepts: ${concepts.length}, tokens: ${tokensUsed}`
    );

    return jsonOk({
      responses: parsed.responses,
      overallScore: Math.round(parsed.overallScore),
      summary: parsed.summary,
      evaluationId,
      saved,
      tokensUsed,
      xp,
      consolidation: consolidationResult?.consolidation || [],
    });
  } catch (error) {
    log.error('Error scoring voice evaluation:', error);
    return errorResponse(error);
  }
});

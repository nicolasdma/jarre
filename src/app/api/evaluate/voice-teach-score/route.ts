/**
 * POST /api/evaluate/voice-teach-score
 *
 * Scores a teach-the-tutor voice session.
 * The student taught a concept to a confused AI junior.
 * Score >= 80 advances mastery from Level 3 → 4.
 *
 * Body: { voiceSessionId: string, conceptId: string }
 * Response: Same shape as voice-score
 */

import { withAuth } from '@/lib/api/middleware';
import { badRequest, errorResponse, jsonOk } from '@/lib/api/errors';
import { NextResponse } from 'next/server';
import type { MasteryLevel } from '@/data/ports/voice';
import { createLogger } from '@/lib/logger';
import { callDeepSeek, parseJsonResponse } from '@/lib/llm/deepseek';
import { VoiceEvalScoringResponseSchema } from '@/lib/llm/schemas';
import { buildVoiceTeachScoringPrompt } from '@/lib/llm/voice-eval-prompts';
import { computeNewLevelFromTeaching } from '@/lib/mastery';
import { TOKEN_BUDGETS } from '@/lib/constants';
import { logTokenUsage } from '@/lib/db/token-usage';
import { checkTokenBudget } from '@/lib/api/rate-limit';

const log = createLogger('Evaluate/VoiceTeachScore');

const MIN_USER_TURNS = 3;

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
    const { voiceSessionId, conceptId } = body;

    if (!voiceSessionId || typeof voiceSessionId !== 'string') {
      throw badRequest('voiceSessionId is required');
    }
    if (!conceptId || typeof conceptId !== 'string') {
      throw badRequest('conceptId is required');
    }

    // 1-3. The voice session (null if it is not this user's), the concept with
    // the learner's level of it and the transcripts in one read, with the user
    // language at the same time. Checked below in the same order as before.
    const [{ session, concept, transcripts, level }, language] = await Promise.all([
      data.voice.scoringInput(voiceSessionId, { concept_id: conceptId }),
      data.account.language(),
    ]);

    if (!session) {
      throw badRequest('Voice session not found');
    }

    if (!concept) {
      throw badRequest('Concept not found');
    }

    // 4. Validate minimum conversation
    const userTurns = transcripts.filter((t) => t.role === 'user').length;
    if (userTurns < MIN_USER_TURNS) {
      throw badRequest(
        `Insufficient conversation: ${userTurns} user turns (minimum ${MIN_USER_TURNS}).`
      );
    }

    // 5. Score (the language was read with the session, above)
    const scoringPrompt = buildVoiceTeachScoringPrompt({
      transcripts: transcripts.map((t) => ({ role: t.role as 'user' | 'model', text: t.text })),
      concepts: [{
        name: concept.name,
        definition: concept.definition,
      }],
      language,
    });

    const { content, tokensUsed } = await callDeepSeek({
      messages: [{ role: 'user', content: scoringPrompt }],
      temperature: 0.1,
      maxTokens: TOKEN_BUDGETS.VOICE_TEACH_SCORING,
      responseFormat: 'json',
      apiKey: byokKeys.deepseek,
    });

    const parsed = parseJsonResponse(content, VoiceEvalScoringResponseSchema);
    const score = Math.round(parsed.overallScore);

    // 6. Check mastery advancement 3 → 4
    const currentLevel = Number(level ?? '0');
    const newLevel = computeNewLevelFromTeaching(currentLevel, score);

    // The mastery advance with its history and its XP, the learner's memory of
    // the concept (misconceptions and strengths from the scoring) and the XP
    // of the session are one write: all of it or none. The XP returned is the
    // session's, which includes the mastery one.
    const teachResponse = parsed.responses[0];
    const { advanced: masteryAdvanced, xp: xpResult } = await data.voice.saveTeachResult({
      session_id: voiceSessionId,
      concept_id: conceptId,
      advance_to: newLevel > currentLevel ? (String(newLevel) as MasteryLevel) : null,
      memory: teachResponse
        ? { misconceptions: teachResponse.misconceptions || [], strengths: teachResponse.strengths || [] }
        : null,
    });

    logTokenUsage({ userId: user.id, category: 'voice_teach_score', tokens: tokensUsed });

    log.info(
      `Teach session scored: concept=${concept.name}, score=${score}, ` +
      `level ${currentLevel}→${newLevel}, tokens=${tokensUsed}`
    );

    return jsonOk({
      responses: parsed.responses,
      overallScore: score,
      summary: parsed.summary,
      tokensUsed,
      masteryAdvanced,
      previousLevel: currentLevel,
      newLevel,
      xp: xpResult,
    });
  } catch (error) {
    log.error('Error scoring teach session:', error);
    return errorResponse(error);
  }
});

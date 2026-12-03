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
import { TABLES } from '@/lib/db/tables';
import { getUserLanguage } from '@/lib/db/queries/user';
import { parseMasteryLevel, serializeMasteryLevel } from '@/lib/db/helpers';
import { createLogger } from '@/lib/logger';
import { callDeepSeek, parseJsonResponse } from '@/lib/llm/deepseek';
import { VoiceEvalScoringResponseSchema } from '@/lib/llm/schemas';
import { buildVoiceTeachScoringPrompt } from '@/lib/llm/voice-eval-prompts';
import { computeNewLevelFromTeaching, buildMasteryHistoryRecord } from '@/lib/mastery';
import { updateLearnerConceptMemory } from '@/lib/learner-memory';
import { awardXP } from '@/lib/xp';
import { XP_REWARDS, TOKEN_BUDGETS } from '@/lib/constants';
import { logTokenUsage } from '@/lib/db/token-usage';
import { checkTokenBudget } from '@/lib/api/rate-limit';

const log = createLogger('Evaluate/VoiceTeachScore');

const MIN_USER_TURNS = 3;

export const POST = withAuth(async (request, { supabase, user, byokKeys }) => {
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

    // 1-3. The voice session, the concept, the transcripts and the user
    // language, read at the same time (one round trip, not four). Checked
    // below in the same order as before.
    const [
      { data: session, error: sessionError },
      { data: concept, error: conceptError },
      { data: transcripts, error: transcriptError },
      language,
    ] = await Promise.all([
      supabase
        .from(TABLES.voiceSessions)
        .select('id, session_type, user_id')
        .eq('id', voiceSessionId)
        .single(),
      supabase
        .from(TABLES.concepts)
        .select('id, name, canonical_definition')
        .eq('id', conceptId)
        .single(),
      supabase
        .from(TABLES.voiceTranscripts)
        .select('role, text, timestamp')
        .eq('session_id', voiceSessionId)
        .order('timestamp', { ascending: true }),
      getUserLanguage(supabase, user.id),
    ]);

    if (sessionError || !session) {
      throw badRequest('Voice session not found');
    }
    if (session.user_id !== user.id) {
      throw badRequest('Voice session does not belong to this user');
    }

    if (conceptError || !concept) {
      throw badRequest('Concept not found');
    }

    if (transcriptError || !transcripts) {
      throw badRequest('Failed to fetch transcripts');
    }

    // 4. Validate minimum conversation
    const userTurns = transcripts.filter((t: { role: string }) => t.role === 'user').length;
    if (userTurns < MIN_USER_TURNS) {
      throw badRequest(
        `Insufficient conversation: ${userTurns} user turns (minimum ${MIN_USER_TURNS}).`
      );
    }

    // 5. Score (the language was read with the session, above)
    const scoringPrompt = buildVoiceTeachScoringPrompt({
      transcripts: transcripts.map((t: { role: 'user' | 'model'; text: string }) => ({
        role: t.role,
        text: t.text,
      })),
      concepts: [{
        name: concept.name,
        definition: concept.canonical_definition,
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
    const { data: existingProgress } = await supabase
      .from(TABLES.conceptProgress)
      .select('level')
      .eq('user_id', user.id)
      .eq('concept_id', conceptId)
      .single();

    const currentLevel = parseMasteryLevel(existingProgress?.level);
    const newLevel = computeNewLevelFromTeaching(currentLevel, score);
    let masteryAdvanced = false;

    // The mastery writes and the learner memory update do not depend on each
    // other: they run at the same time. The session XP still comes after the
    // mastery XP, so its result (returned below) includes both, as before.
    const masteryWrites = async () => {
      if (newLevel <= currentLevel) return;
      masteryAdvanced = true;

      await Promise.all([
        supabase.from(TABLES.conceptProgress).upsert(
          {
            user_id: user.id,
            concept_id: conceptId,
            level: serializeMasteryLevel(newLevel),
            last_evaluated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,concept_id' }
        ),
        supabase.from(TABLES.masteryHistory).insert(
          buildMasteryHistoryRecord({
            userId: user.id,
            conceptId,
            oldLevel: currentLevel,
            newLevel,
            triggerType: 'teach_session',
            triggerId: voiceSessionId,
          })
        ),
      ]);

      // Award mastery advance XP
      await awardXP(supabase, user.id, XP_REWARDS.MASTERY_ADVANCE, 'mastery_advance', conceptId);
    };

    // Update learner concept memory with misconceptions/strengths from teach scoring
    const teachResponse = parsed.responses[0];
    await Promise.all([
      masteryWrites(),
      teachResponse
        ? updateLearnerConceptMemory(supabase, user.id, conceptId, {
            misconceptions: teachResponse.misconceptions || [],
            strengths: teachResponse.strengths || [],
            escalationLevel: 'teach',
          })
        : undefined,
    ]);

    // Award XP for completing teach session
    const xpResult = await awardXP(supabase, user.id, XP_REWARDS.VOICE_EVAL_COMPLETE, 'teach_session_complete', voiceSessionId);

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

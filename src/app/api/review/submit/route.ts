import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { createLogger } from '@/lib/logger';
import { callDeepSeek, parseJsonResponse } from '@/lib/llm/deepseek';
import { ReviewEvaluationSchema, RubricEvaluationSchema } from '@/lib/llm/schemas';
import {
  buildReviewEvaluationPrompt,
  getReviewSystemPrompt,
  buildRubricReviewPrompt,
  getRubricSystemPrompt,
  getDomainForPhase,
} from '@/lib/llm/review-prompts';
import { scoreToRating, deriveFromRubric } from '@/lib/review-scoring';
import { nextSchedule, type StoredSchedule } from '@/lib/review/apply-schedule';
import { getRubricForQuestionType } from '@/lib/llm/rubrics';
import { MICRO_TEST_THRESHOLD } from '@/lib/mastery';
import { XP_REWARDS, TOKEN_BUDGETS } from '@/lib/constants';
import { logTokenUsage } from '@/lib/db/token-usage';
import { checkTokenBudget } from '@/lib/api/rate-limit';
import type { DataAccess } from '@/data';
import type { QuestionBankType, ReviewRating } from '@/types';

const log = createLogger('Review/Submit');

interface GradedReview {
  itemType: 'question' | 'card';
  itemId: string;
  schedule: StoredSchedule | null;
  rating: ReviewRating;
  isCorrect: boolean;
  confidenceLevel?: number | null;
  /** XP for a right answer (null when wrong). */
  xp: { amount: number; source: string } | null;
}

/**
 * The FSRS step computed here (src/lib/review/apply-schedule.ts) and stored
 * in one mutation with the XP and, for a question answered right, the
 * micro-test mastery step (which awards its own XP).
 */
async function storeReview(data: DataAccess, review: GradedReview) {
  const next = nextSchedule(review.schedule, {
    itemType: review.itemType,
    rating: review.rating,
    isCorrect: review.isCorrect,
    confidenceLevel: review.confidenceLevel,
  });
  if (next.migratedFromSm2) {
    log.info(`Lazy migrated SM-2 → FSRS for ${review.itemType}_id=${review.itemId}`);
  }
  const stored = await data.review.applyResult({
    itemType: review.itemType,
    itemId: review.itemId,
    columns: next.columns,
    xp: review.xp,
    mastery:
      review.itemType === 'question' && review.isCorrect
        ? { threshold: MICRO_TEST_THRESHOLD, xpAmount: XP_REWARDS.MASTERY_ADVANCE }
        : null,
  });
  return { nextReviewAt: next.nextReviewAt, intervalDays: next.intervalDays, ...stored };
}

/**
 * POST /api/review/submit
 * Evaluates user answer. Supports both question_bank and concept_cards.
 *
 * Body:
 *   For questions: { questionId, userAnswer?, selectedAnswer?, confidence? }
 *   For concept cards: { cardId, selfRating?, selectedAnswer?, userAnswer? }
 *
 * Returns: { score, feedback, isCorrect, expectedAnswer, rating, nextReviewAt, intervalDays,
 *            dimensionScores?, reasoning?, masteryAdvanced? }
 */
export const POST = withAuth(async (request, { data, supabase, user, byokKeys }) => {
  try {
    const body = await request.json();
    const { questionId, cardId, userAnswer, selectedAnswer, selfRating, confidence } = body;

    if (!questionId && !cardId) {
      return NextResponse.json({ error: 'Missing questionId or cardId' }, { status: 400 });
    }

    // ========================================================================
    // CONCEPT CARD PATH: deterministic or self-rated grading
    // ========================================================================
    if (cardId) {
      return handleConceptCardSubmit({
        data,
        cardId,
        selfRating,
        selectedAnswer,
        userAnswer,
      });
    }

    // Validate optional confidence (1-3)
    const confidenceLevel: number | null =
      confidence != null && [1, 2, 3].includes(confidence) ? confidence : null;

    // One read: the question with its concept's name and phase, and the
    // learner's schedule row for it (MC/TF grade with it right away; the open
    // path, graded after a model call, reads the row again then).
    const { question, schedule } = await data.review.questionForSubmit(questionId);

    if (!question) {
      return NextResponse.json({ error: 'Question not found' }, { status: 404 });
    }

    const conceptName = question.concept_name;
    const conceptPhase = question.concept_phase !== null ? Number(question.concept_phase) : 1;
    const questionType = question.type as QuestionBankType;
    const format = (question.format as string) || 'open';
    // Nullable in the schema; the prompts always received it as it was.
    const expectedAnswer = question.expected_answer as string;

    // ========================================================================
    // MC/TF: Deterministic grading — no DeepSeek call
    // ========================================================================
    if (format === 'mc' || format === 'tf') {
      if (!selectedAnswer) {
        return NextResponse.json({ error: 'Missing selectedAnswer for MC/TF question' }, { status: 400 });
      }

      const isCorrect = selectedAnswer === question.correct_answer;
      const rating: ReviewRating = isCorrect ? 'easy' : 'wrong';
      const score = isCorrect ? 100 : 0;
      const feedback = question.explanation || '';

      // FSRS schedule update, XP and mastery step, in one mutation
      const smResult = await storeReview(data, {
        itemType: 'question',
        itemId: questionId,
        schedule,
        rating,
        isCorrect,
        confidenceLevel,
        xp: isCorrect ? { amount: XP_REWARDS.REVIEW_CORRECT, source: 'review_correct' } : null,
      });
      const xpResult = smResult.xp;

      log.info(
        `MC/TF: question=${questionId}, format=${format}, correct=${isCorrect}, interval=${smResult.intervalDays}d`
      );

      return NextResponse.json({
        score,
        feedback,
        isCorrect,
        expectedAnswer: question.correct_answer,
        rating,
        nextReviewAt: smResult.nextReviewAt,
        intervalDays: smResult.intervalDays,
        masteryAdvanced: smResult.masteryAdvanced,
        xp: xpResult,
      });
    }

    // ========================================================================
    // Open: DeepSeek rubric evaluation (existing flow)
    // ========================================================================
    if (!userAnswer?.trim()) {
      return NextResponse.json({ error: 'Missing userAnswer for open question' }, { status: 400 });
    }

    let score: number;
    let feedback: string;
    let isCorrect: boolean;
    let rating: ReviewRating;
    let dimensionScores: Record<string, number> | undefined;
    let reasoning: string | undefined;
    let tokensUsed: number;

    // Rate limit check (only open questions use DeepSeek), and the user
    // language, read at the same time
    const [language, budget] = await Promise.all([
      data.account.language(),
      checkTokenBudget(supabase, user.id, !!byokKeys.deepseek),
    ]);
    if (!budget.allowed) {
      return NextResponse.json(
        { error: budget.message, reason: budget.reason, used: budget.used, limit: budget.limit },
        { status: 429 },
      );
    }

    const rubric = getRubricForQuestionType(questionType);
    const rubricPrompt = buildRubricReviewPrompt({
      conceptName,
      questionText: question.question_text,
      expectedAnswer,
      userAnswer,
      rubric,
      language,
    });

    const { content: rubricContent, tokensUsed: rubricTokens } = await callDeepSeek({
      messages: [
        { role: 'system', content: getRubricSystemPrompt({ language, domain: getDomainForPhase(conceptPhase, language) }) },
        { role: 'user', content: rubricPrompt },
      ],
      temperature: 0,
      maxTokens: TOKEN_BUDGETS.REVIEW_EVALUATE,
      responseFormat: 'json',
      apiKey: byokKeys.deepseek,
    });
    tokensUsed = rubricTokens;

    try {
      const rubricResult = parseJsonResponse(rubricContent, RubricEvaluationSchema);
      const derived = deriveFromRubric(rubricResult.scores);

      score = derived.normalizedScore;
      feedback = rubricResult.feedback;
      isCorrect = derived.isCorrect;
      rating = derived.rating;
      dimensionScores = rubricResult.scores;
      reasoning = rubricResult.reasoning;

      log.info(
        `Rubric eval: question=${questionId}, type=${questionType}, ` +
        `scores=${JSON.stringify(rubricResult.scores)}, total=${derived.total}, rating=${rating}`
      );
    } catch (rubricParseError) {
      log.warn('Rubric parse failed, falling back to legacy prompt:', rubricParseError);

      const legacyPrompt = buildReviewEvaluationPrompt({
        questionText: question.question_text,
        expectedAnswer,
        userAnswer,
        language,
      });

      const { content: legacyContent, tokensUsed: legacyTokens } = await callDeepSeek({
        messages: [
          { role: 'system', content: getReviewSystemPrompt(language) },
          { role: 'user', content: legacyPrompt },
        ],
        temperature: 0.1,
        maxTokens: TOKEN_BUDGETS.REVIEW_FALLBACK,
        responseFormat: 'json',
        apiKey: byokKeys.deepseek,
      });

      const legacyResult = parseJsonResponse(legacyContent, ReviewEvaluationSchema);
      tokensUsed += legacyTokens;

      score = legacyResult.score;
      feedback = legacyResult.feedback;
      isCorrect = legacyResult.isCorrect;
      rating = scoreToRating(legacyResult.score);
    }

    // FSRS schedule update + mastery step and the XP, in one mutation, on the
    // schedule row as it is now (the model call took a while)
    const smResult = await storeReview(data, {
      itemType: 'question',
      itemId: questionId,
      schedule: await data.review.scheduleOf('question', questionId),
      rating,
      isCorrect,
      confidenceLevel,
      xp: isCorrect ? { amount: XP_REWARDS.REVIEW_CORRECT_OPEN, source: 'review_correct_open' } : null,
    });
    const xpResult = smResult.xp;

    logTokenUsage({ userId: user.id, category: 'review', tokens: tokensUsed });

    log.info(
      `Open: question=${questionId}, score=${score}, rating=${rating}, interval=${smResult.intervalDays}d, tokens=${tokensUsed}`
    );

    return NextResponse.json({
      score,
      feedback,
      isCorrect,
      expectedAnswer: question.expected_answer,
      rating,
      nextReviewAt: smResult.nextReviewAt,
      intervalDays: smResult.intervalDays,
      masteryAdvanced: smResult.masteryAdvanced,
      dimensionScores,
      reasoning,
      xp: xpResult,
    });
  } catch (error) {
    log.error('Unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Failed to evaluate review answer' },
      { status: 500 }
    );
  }
});

// ============================================================================
// Concept Card Submit Handler
// ============================================================================

interface ConceptCardSubmitParams {
  data: DataAccess;
  cardId: string;
  selfRating?: string;
  selectedAnswer?: string;
  userAnswer?: string;
}

async function handleConceptCardSubmit({
  data,
  cardId,
  selfRating,
  selectedAnswer,
}: ConceptCardSubmitParams) {
  // One read: the concept card and the learner's schedule row for it.
  const { card, schedule } = await data.review.cardForSubmit(cardId);

  if (!card) {
    return NextResponse.json({ error: 'Card not found' }, { status: 404 });
  }

  const cardType = card.card_type as string;
  const backContent = card.back_content as Record<string, unknown>;
  let rating: ReviewRating;
  let isCorrect: boolean;
  let score: number;
  let feedback = '';

  // Grade based on card type
  switch (cardType) {
    case 'recall':
    case 'connect': {
      // Self-rated: user rates their own recall
      if (!selfRating || !['wrong', 'hard', 'good', 'easy'].includes(selfRating)) {
        return NextResponse.json({ error: 'Missing or invalid selfRating for recall/connect card' }, { status: 400 });
      }
      rating = selfRating as ReviewRating;
      isCorrect = rating !== 'wrong';
      score = rating === 'easy' ? 100 : rating === 'good' ? 80 : rating === 'hard' ? 60 : 0;
      feedback = (backContent.connection as string) || '';
      break;
    }

    case 'true_false': {
      if (!selectedAnswer) {
        return NextResponse.json({ error: 'Missing selectedAnswer for true_false card' }, { status: 400 });
      }
      const frontContent = card.front_content as { isTrue: boolean };
      const expectedAnswer = frontContent.isTrue ? 'true' : 'false';
      isCorrect = selectedAnswer.toLowerCase() === expectedAnswer;
      rating = isCorrect ? 'good' : 'wrong';
      score = isCorrect ? 100 : 0;
      feedback = (backContent.explanation as string) || '';
      break;
    }

    case 'fill_blank': {
      if (!selectedAnswer) {
        return NextResponse.json({ error: 'Missing selectedAnswer for fill_blank card' }, { status: 400 });
      }
      const expectedBlanks = backContent.blanks as string[];
      // Simple match: check if user answer contains the key terms (case-insensitive)
      const userLower = selectedAnswer.toLowerCase();
      const matchCount = expectedBlanks.filter(
        (blank) => userLower.includes(blank.toLowerCase())
      ).length;
      isCorrect = matchCount >= Math.ceil(expectedBlanks.length / 2);
      rating = matchCount === expectedBlanks.length ? 'good' : isCorrect ? 'hard' : 'wrong';
      score = Math.round((matchCount / expectedBlanks.length) * 100);
      feedback = (backContent.explanation as string) || '';
      break;
    }

    case 'scenario_micro': {
      if (!selectedAnswer) {
        return NextResponse.json({ error: 'Missing selectedAnswer for scenario_micro card' }, { status: 400 });
      }
      const correctAnswer = backContent.correct as string;
      isCorrect = selectedAnswer === correctAnswer;
      rating = isCorrect ? 'good' : 'wrong';
      score = isCorrect ? 100 : 0;
      feedback = (backContent.explanation as string) || '';
      break;
    }

    default:
      return NextResponse.json({ error: `Unknown card type: ${cardType}` }, { status: 400 });
  }

  // FSRS schedule update for concept card and the XP, in one mutation
  const scheduleResult = await storeReview(data, {
    itemType: 'card',
    itemId: cardId,
    schedule,
    rating,
    isCorrect,
    xp: isCorrect ? { amount: XP_REWARDS.REVIEW_CORRECT, source: 'review_correct' } : null,
  });
  const xpResult = scheduleResult.xp;

  log.info(
    `ConceptCard: card=${cardId}, type=${cardType}, rating=${rating}, interval=${scheduleResult.intervalDays}d`
  );

  return NextResponse.json({
    score,
    feedback,
    isCorrect,
    expectedAnswer: backContent.correct || JSON.stringify(backContent.blanks) || '',
    rating,
    nextReviewAt: scheduleResult.nextReviewAt,
    intervalDays: scheduleResult.intervalDays,
    masteryAdvanced: scheduleResult.masteryAdvanced,
    xp: xpResult,
  });
}


import { withAuth } from '@/lib/api/middleware';
import { ApiError, errorResponse, jsonOk } from '@/lib/api/errors';
import type { QuestionToSave } from '@/data/ports/evaluations';
import { isEvaluationType } from '@/lib/evaluate/save-results';
import { createLogger } from '@/lib/logger';

const log = createLogger('Evaluate/RetrySave');

/**
 * POST /api/evaluate/retry-save
 *
 * Emergency save route for when the primary submit fails to persist.
 * Accepts the FULL evaluation payload (questions, answers, rubrics)
 * so no data is lost on retry. Saves the evaluation, its questions and
 * responses, and nothing else (no mastery, no XP).
 */
export const POST = withAuth(async (request, { data }) => {
  try {
    const body = await request.json();
    const {
      resourceId,
      overallScore,
      predictedScore,
      promptVersion,
      questions,
      responses,
    } = body as {
      resourceId: string;
      overallScore: number;
      predictedScore?: number;
      promptVersion?: string;
      questions?: Array<{
        type: string;
        question: string;
        conceptId?: string;
        userAnswer: string;
      }>;
      responses?: Array<{
        questionIndex: number;
        isCorrect: boolean;
        score: number;
        feedback: string;
      }>;
    };

    if (!resourceId) {
      throw new ApiError(400, 'Missing resourceId');
    }

    // Questions and responses go only when both came, as before. A question
    // without a concept or with an unknown type was refused by the database
    // (concept_id is required, type is an enum): it is left out here.
    const toSave: QuestionToSave[] = [];
    if (questions?.length && responses?.length) {
      questions.forEach((q, i) => {
        if (!q.conceptId || !isEvaluationType(q.type)) return;
        const r = responses.find((res) => res.questionIndex === i) || responses[i];
        toSave.push({
          concept_id: q.conceptId,
          type: q.type,
          question: q.question,
          ...(r
            ? { response: { user_answer: q.userAnswer, is_correct: r.isCorrect, score: r.score, feedback: r.feedback } }
            : {}),
        });
      });
    }

    let evaluationId: string;
    try {
      ({ evaluation_id: evaluationId } = await data.evaluations.record({
        resource_id: resourceId,
        overall_score: overallScore,
        predicted_score: predictedScore ?? null,
        prompt_version: promptVersion ?? 'unknown',
        questions: toSave,
      }));
    } catch (saveError) {
      log.error('Retry save failed (evaluation):', saveError);
      return jsonOk({ saved: false });
    }

    if (toSave.length) {
      log.info(`Retry save: persisted ${toSave.length} questions for evaluation ${evaluationId}`);
    }
    log.info(`Retry save succeeded for ${resourceId}, evaluation ${evaluationId}`);
    return jsonOk({ saved: true, evaluationId });
  } catch (error) {
    log.error('Error in retry save:', error);
    return errorResponse(error);
  }
});

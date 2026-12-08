import { withAuth } from '@/lib/api/middleware';
import { errorResponse, notFound, jsonOk } from '@/lib/api/errors';
import { createLogger } from '@/lib/logger';

const log = createLogger('Evaluate/Detail');

/**
 * GET /api/evaluate/[evaluationId]
 *
 * Returns complete evaluation detail including questions, responses, and feedback.
 * Only the user's own evaluations exist for them (data.evaluations.get).
 */
export const GET = withAuth<{ evaluationId: string }>(async (request, { data, params }) => {
  try {
    const { evaluationId } = params;

    const detail = await data.evaluations.get(evaluationId);
    if (!detail) {
      throw notFound('Evaluation not found');
    }

    const { evaluation, resource, questions } = detail;
    return jsonOk({
      id: evaluation.id,
      overallScore: evaluation.overall_score,
      createdAt: evaluation.created_at,
      completedAt: evaluation.completed_at,
      status: evaluation.status,
      promptVersion: evaluation.prompt_version,
      resource,
      questions: questions.map((q) => ({
        id: q.id,
        type: q.type,
        question: q.question,
        conceptId: q.concept_id,
        conceptName: q.concept_name,
        response: q.response
          ? {
              userAnswer: q.response.user_answer,
              score: q.response.score,
              feedback: q.response.feedback,
              isCorrect: q.response.is_correct,
            }
          : null,
      })),
    });
  } catch (error) {
    log.error('Unexpected error:', error);
    return errorResponse(error);
  }
});

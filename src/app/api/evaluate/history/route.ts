import { withAuth } from '@/lib/api/middleware';
import { errorResponse, jsonOk } from '@/lib/api/errors';
import { createLogger } from '@/lib/logger';

const log = createLogger('Evaluate/History');

/**
 * GET /api/evaluate/history
 *
 * Lists completed evaluations for the authenticated user.
 *
 * Query params:
 * - resourceId (optional): Filter by specific resource
 * - limit (optional): Number of results, default 10, max 50
 * - offset (optional): Pagination offset, default 0
 */
export const GET = withAuth(async (request, { data }) => {
  try {
    const { searchParams } = new URL(request.url);
    const resourceId = searchParams.get('resourceId');
    const limit = Math.min(parseInt(searchParams.get('limit') || '10'), 50);
    const offset = parseInt(searchParams.get('offset') || '0');

    const page = await data.evaluations.history({
      ...(resourceId ? { resource_id: resourceId } : {}),
      limit,
      offset,
    });

    const evaluations = page.evaluations.map(({ evaluation, resource, question_count }) => ({
      id: evaluation.id,
      overallScore: evaluation.overall_score,
      createdAt: evaluation.created_at,
      completedAt: evaluation.completed_at,
      status: evaluation.status,
      resource,
      questionCount: question_count,
    }));

    return jsonOk({
      evaluations,
      pagination: {
        total: page.total,
        limit,
        offset,
        hasMore: (offset + limit) < page.total,
      },
    });
  } catch (error) {
    log.error('Unexpected error:', error);
    return errorResponse(error);
  }
});

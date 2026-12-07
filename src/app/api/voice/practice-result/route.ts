/**
 * GET /api/voice/practice-result?resourceId=X
 *
 * Returns the last persisted practice result for a given resource.
 * Used to restore previous feedback when the user navigates back to practice-eval.
 *
 * Response: { practiceResult, completedAt } or { practiceResult: null }
 */

import { withAuth } from '@/lib/api/middleware';
import { badRequest, jsonOk } from '@/lib/api/errors';

export const GET = withAuth(async (request, { data }) => {
  const url = new URL(request.url);
  const resourceId = url.searchParams.get('resourceId');

  if (!resourceId) {
    throw badRequest('resourceId query param is required');
  }

  let last;
  try {
    last = await data.voice.practiceResult(resourceId);
  } catch {
    throw badRequest('Failed to fetch practice result');
  }

  if (!last) {
    return jsonOk({ practiceResult: null });
  }

  return jsonOk({
    practiceResult: last.practice_result,
    completedAt: last.ended_at,
  });
});

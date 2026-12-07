import { withAuth } from '@/lib/api/middleware';
import { errorResponse, jsonOk } from '@/lib/api/errors';
import { createLogger } from '@/lib/logger';

const log = createLogger('User/TokenUsage');

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * GET /api/user/token-usage
 *
 * Returns aggregated token usage for the authenticated user.
 * Response: { total, byCategory, last30Days }
 */
export const GET = withAuth(async (_request, { data }) => {
  try {
    const history = await data.usage.tokenHistory(new Date(Date.now() - THIRTY_DAYS_MS).toISOString());
    return jsonOk({ total: history.total, byCategory: history.byCategory, last30Days: history.sinceTotal });
  } catch (error) {
    log.error('Error fetching token usage:', error);
    return errorResponse(error);
  }
});

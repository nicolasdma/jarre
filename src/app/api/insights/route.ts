/**
 * GET /api/insights — Fetch pending suggestions for the user
 * POST /api/insights — Trigger insight generation
 * PATCH /api/insights — Update suggestion status (accept/dismiss)
 */

import { withAuth } from '@/lib/api/middleware';
import { badRequest, jsonOk } from '@/lib/api/errors';
import {
  generateMasteryCatalystInsights,
  generateGapDetectionInsights,
  generateDebateTopicInsights,
  saveInsightSuggestions,
} from '@/lib/insights/generate-insights';
import { createLogger } from '@/lib/logger';

const log = createLogger('InsightsAPI');

export const GET = withAuth(async (_request, { data }) => {
  try {
    return jsonOk({ suggestions: await data.insights.pending() });
  } catch (error) {
    log.error('Failed to fetch suggestions:', (error as Error).message);
    return jsonOk({ suggestions: [] });
  }
});

export const POST = withAuth(async (request, { data, user }) => {
  const body = await request.json().catch(() => null);
  const triggerType = body?.type; // 'resource_added' | 'periodic' | 'manual'
  const userResourceId = body?.userResourceId;

  const allSuggestions = [];

  // Resource-specific insights
  if (triggerType === 'resource_added' && userResourceId) {
    const catalystInsights = await generateMasteryCatalystInsights(data, userResourceId);
    allSuggestions.push(...catalystInsights);
  }

  // Gap detection (always run)
  const gapInsights = await generateGapDetectionInsights(data);
  allSuggestions.push(...gapInsights);

  // Debate topics (on manual or periodic trigger)
  if (triggerType === 'manual' || triggerType === 'periodic') {
    const debateInsights = await generateDebateTopicInsights(data, user.id);
    allSuggestions.push(...debateInsights);
  }

  const saved = await saveInsightSuggestions(data, allSuggestions);

  log.info(`Generated ${allSuggestions.length} insights, saved ${saved} for user ${user.id}`);

  return jsonOk({
    generated: allSuggestions.length,
    saved,
  });
});

export const PATCH = withAuth(async (request, { data }) => {
  const body = await request.json().catch(() => null);
  const suggestionId = body?.id;
  const status = body?.status;

  if (!suggestionId || typeof suggestionId !== 'string') {
    throw badRequest('id is required');
  }
  if (status !== 'accepted' && status !== 'dismissed') {
    throw badRequest('status must be "accepted" or "dismissed"');
  }

  try {
    await data.insights.setStatus(suggestionId, status);
  } catch (error) {
    log.error('Failed to update suggestion:', (error as Error).message);
    throw new Error('Failed to update suggestion');
  }

  return jsonOk({ ok: true });
});

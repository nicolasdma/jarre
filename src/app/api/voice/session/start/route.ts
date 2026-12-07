/**
 * POST /api/voice/session/start
 *
 * Creates a new voice session row for tracking.
 * Body: { sectionId?: string, sessionType?: 'teaching' | 'evaluation' | 'practice' | 'exploration' | 'freeform' | 'debate', resourceId?: string, conceptIds?: string[], userResourceId?: string }
 * Response: { sessionId: string, writeToken: string }
 *
 * For teaching sessions: sectionId is required.
 * For evaluation sessions: resourceId and conceptIds are required.
 * For exploration sessions: userResourceId is required.
 */

import { withAuth } from '@/lib/api/middleware';
import { badRequest, jsonOk } from '@/lib/api/errors';
import type { VoiceSessionType } from '@/data/ports/voice';
import { createLogger } from '@/lib/logger';
import { issueVoiceSessionWriteToken } from '@/lib/voice/session-write-token';

const log = createLogger('VoiceSession');

const VALID_SESSION_TYPES: VoiceSessionType[] = ['teaching', 'evaluation', 'practice', 'exploration', 'freeform', 'debate'];

export const POST = withAuth(async (request, { data, user }) => {
  const body = await request.json().catch(() => null);

  const sessionType = (body?.sessionType || 'teaching') as VoiceSessionType;
  const sectionId = body?.sectionId;
  const resourceId = body?.resourceId;

  if (!VALID_SESSION_TYPES.includes(sessionType)) {
    throw badRequest(`sessionType must be one of: ${VALID_SESSION_TYPES.join(', ')}`);
  }

  // Validate required fields based on session type
  if (sessionType === 'teaching') {
    if (!sectionId || typeof sectionId !== 'string') {
      throw badRequest('sectionId is required for teaching sessions');
    }
  } else if (sessionType === 'exploration') {
    if (!body?.userResourceId || typeof body.userResourceId !== 'string') {
      throw badRequest('userResourceId is required for exploration sessions');
    }
  } else if (sessionType === 'evaluation' || sessionType === 'practice') {
    // Both evaluation and practice require resourceId
    if (!resourceId || typeof resourceId !== 'string') {
      throw badRequest('resourceId is required for evaluation/practice sessions');
    }
  }
  // Freeform and debate don't require specific resource/section
  // (they use concept-level context instead)

  let sessionId: string;
  try {
    const created = await data.voice.start({
      session_type: sessionType,
      // Only a teaching session carries its section.
      section_id: sectionId && sessionType === 'teaching' ? sectionId : null,
      resource_id: typeof resourceId === 'string' && resourceId ? resourceId : null,
      user_resource_id: typeof body?.userResourceId === 'string' && body.userResourceId ? body.userResourceId : null,
    });
    sessionId = created.id;
  } catch (err) {
    log.error('Failed to create voice session:', err instanceof Error ? err.message : err);
    throw new Error('Failed to create voice session');
  }

  const writeToken = issueVoiceSessionWriteToken({ sessionId, userId: user.id });

  log.info(`Voice session started: ${sessionId} (type: ${sessionType})`);

  return jsonOk({ sessionId, writeToken });
});

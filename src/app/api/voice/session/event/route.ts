/**
 * POST /api/voice/session/event
 *
 * One line in the server log for what happened to a voice session's socket
 * (a close with its code and reason, a GoAway, a handover, a reconnect that
 * failed), as it happens: src/lib/voice/live-events.ts. Nothing is stored.
 *
 * Auth: the session write token from /api/voice/session/start.
 * Body: { sessionId?: string, event: LiveEvent }
 * Response: { ok: true }
 */

import { NextResponse } from 'next/server';
import { badRequest, errorResponse, jsonOk } from '@/lib/api/errors';
import { createLogger } from '@/lib/logger';
import { verifyVoiceSessionWriteToken } from '@/lib/voice/session-write-token';
import { formatLiveEvent, sanitizeLiveEvent } from '@/lib/voice/live-events';

const log = createLogger('VoiceSession');

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') throw badRequest('Invalid JSON body');

    const writeToken =
      (typeof body.writeToken === 'string' ? body.writeToken : null) || request.headers.get('x-voice-session-token');
    const payload = writeToken ? verifyVoiceSessionWriteToken(writeToken) : null;
    if (!payload) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (typeof body.sessionId === 'string' && body.sessionId !== payload.sid) {
      throw badRequest('sessionId does not match write token');
    }

    const event = sanitizeLiveEvent(body.event);
    if (!event) throw badRequest('Invalid event');

    const line = formatLiveEvent(payload.sid, event);
    if (event.kind === 'socket_close' || event.kind === 'goaway') log.info(line);
    else if (event.ok === false || event.kind === 'reconnect_failed') log.error(line);
    else log.info(line);

    return jsonOk({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}

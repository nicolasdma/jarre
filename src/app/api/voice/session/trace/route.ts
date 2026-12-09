/**
 * POST /api/voice/session/trace
 *
 * Keeps, while the call goes on, what a voice session ran with and what the
 * page told the model: the setup, the system instruction whole and each
 * context note (the interviewer's agenda, a refused closing, the coding
 * mock's editor and clock notes). Stored in voice_session_traces and read by
 * scripts/print-voice-session.ts. The session's codes and numbers still go in
 * voice_sessions.client_diag with /end; this is the text.
 *
 * Auth: the session write token from /api/voice/session/start.
 * Body: { sessionId?, writeToken?, setup?, instruction?, instructionHash?, notes?: [{ at, kind, text }] }
 * Response: { ok: true, notes, dropped }
 */

import { NextResponse } from 'next/server';
import { dataForService } from '@/data';
import { badRequest, errorResponse, jsonOk } from '@/lib/api/errors';
import { verifyVoiceSessionWriteToken } from '@/lib/voice/session-write-token';
import { parseTraceBody } from '@/lib/voice/trace-body';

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

    const trace = parseTraceBody(body);
    if (!trace) throw badRequest('Nothing to store');

    const stored = await dataForService().voice.saveTrace({ session_id: payload.sid, user_id: payload.uid, ...trace });
    return jsonOk({ ok: true, ...stored });
  } catch (error) {
    return errorResponse(error);
  }
}

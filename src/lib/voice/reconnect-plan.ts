/**
 * Jarre - How a voice session that dropped, or is about to, gets a new socket.
 *
 * Two layers (the third is the honest error the hook shows when both fail):
 * - Layer 1, `resume`: open with the last resumable handle; the server keeps
 *   the conversation. Only on a model that resumes (live-models.ts,
 *   `sessionResumption`).
 * - Layer 2, `fresh`: open a new session with the same setup and feed it the
 *   conversation so far as text (use-voice-session.ts, buildFallbackContext).
 *
 * Why this is one module: until 2026-11-23 the hook tried Layer 1 whenever a
 * handle had arrived, on every model. On gemini-3.8-live that resume always
 * ends in 1008 "session not found or expired", but the socket OPENS first, so
 * the attempt counted as a success: the stale handle stayed, the retry count
 * went back to zero, and the next close tried the same handle again. The
 * interview mock of 2026-11-23 dropped that way after a GoAway (a resume on
 * the GoAway, then three more, then the learner ended the call) and never
 * reached Layer 2, the only one that works on 3.8.
 */

import { voiceLiveModelProfile } from '@/lib/voice/live-models';

export type ReconnectLayer = 'resume' | 'fresh';

/** Whether a session on this model can be resumed with a handle (Layer 1). */
export function canResume(model: string): boolean {
  return voiceLiveModelProfile(model)?.sessionResumption === true;
}

/** The layer of the next attempt. */
export function reconnectLayer(model: string, handle: string | null): ReconnectLayer {
  return handle && canResume(model) ? 'resume' : 'fresh';
}

/** What the client knows about a socket when it closes (gemini-live.ts). */
export interface ClosedSocket {
  /** What opened it: the first connect, a reconnect by layer, or a planned restart. */
  opened: 'connect' | ReconnectLayer | 'restart';
  /** The server confirmed the setup (setupComplete). */
  setupDone: boolean;
  /** Anything the model sent on it (audio, a transcription, a turn end). */
  hadContent: boolean;
}

/**
 * A resume that never got going: its handle is spent and the next attempt is
 * Layer 2. A resumed session that closes before the server confirmed it, or
 * before the model said anything on it, did not resume anything worth a
 * second try with the same handle.
 */
export function resumeFailed(closed: ClosedSocket): boolean {
  return closed.opened === 'resume' && (!closed.setupDone || !closed.hadContent);
}

/** Time kept for the handover itself (a token, a socket, the setup) before the old socket closes. */
export const HANDOVER_MARGIN_MS = 5000;

export type GoAwayPlan =
  /** Layer 1 now, while the old socket still works. */
  | { kind: 'resume' }
  /**
   * Layer 2, planned: a fresh session fed the transcript. When the model is
   * speaking it waits for the end of that turn, at most `waitMs`, so the
   * answer is not cut in the middle; otherwise it goes now.
   */
  | { kind: 'handover'; waitMs: number };

export function planGoAway(input: {
  model: string;
  handle: string | null;
  /** What the server said is left (0 when it did not say). */
  timeLeftMs: number;
  modelSpeaking: boolean;
}): GoAwayPlan {
  if (reconnectLayer(input.model, input.handle) === 'resume') return { kind: 'resume' };
  const waitMs = input.modelSpeaking ? Math.max(0, input.timeLeftMs - HANDOVER_MARGIN_MS) : 0;
  return { kind: 'handover', waitMs };
}

/**
 * Whether the fresh session should answer as soon as it gets the transcript
 * (the text is sent with turnComplete). It should when the learner spoke last
 * (they are waiting for an answer) or when the handover cut the model in the
 * middle of a turn (it continues it). After a model turn that ended, the
 * learner speaks next: the transcript is only context and the model waits.
 */
export function handoverAsksReply(input: { lastRole: 'user' | 'model' | null; cutMidTurn: boolean }): boolean {
  return input.cutMidTurn || input.lastRole === 'user';
}

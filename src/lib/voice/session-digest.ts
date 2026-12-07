/**
 * Jarre - Voice session close and digest (server only)
 *
 * Every session with conversation must end up closed and digested, also when
 * the tab was killed or the serverless function died after responding
 * (docs/tutor/02-arquitectura.md §3.4, §4.2). On 2026-11-18: 7 of 49 sessions
 * never closed (3 with conversation, invisible to the memory, which only reads
 * closed sessions), and `ac028b04` closed without its summary because the
 * summary ran as a floating promise after the response.
 *
 * - `finalizeSession` closes one session (idempotent: the first `ended_at`
 *   wins) and marks its digest `pending`.
 * - `runSessionDigest` claims a pending digest (`running`, one more attempt),
 *   runs it and marks it `done`; a failure goes back to `pending`, and to
 *   `failed` after MAX_DIGEST_ATTEMPTS. Callers run it with `after()`.
 * - `recoverUserSessions`, called when the tutor asks for context, closes the
 *   user's sessions with no activity for 15 minutes and returns the digests
 *   still pending, for the caller to run with `after()`.
 *
 * All of it runs as the server for a user the caller has verified (the
 * session's write token, or the request's own session): `data.voice` refuses
 * a session that is not that user's.
 */

import type { DataAccess } from '@/data';
import { createLogger } from '@/lib/logger';
import { generateConversationSummary } from '@/lib/voice/memory';
import type { ClientDiag } from '@/lib/voice/session-diag';

const log = createLogger('VoiceDigest');

export const MAX_DIGEST_ATTEMPTS = 3;

type VoiceData = Pick<DataAccess, 'voice'>;
/** What a digest and its steps read and write. */
export type DigestData = Pick<DataAccess, 'voice' | 'tutorMemory'>;

/** Extra digest steps (the learner evidence, phase 2) plug in here. */
export type DigestStep = (ctx: DigestContext) => Promise<void>;

export interface DigestContext {
  data: DigestData;
  sessionId: string;
  userId: string;
  sectionId: string | null;
  resourceId: string | null;
  sessionType: string;
  startedAt: string;
  transcripts: { role: 'user' | 'model'; text: string; timestamp: string; seq: number }[];
  /** For a teaching session of a lesson: the lesson's sections in order. */
  lessonSections: { id: string; concept_id: string; section_title: string }[];
}

const extraSteps: DigestStep[] = [];
export function registerDigestStep(step: DigestStep): void {
  if (!extraSteps.includes(step)) extraSteps.push(step);
}

interface FinalizeParams {
  sessionId: string;
  userId: string;
  /** When it ended; now by default. A stale session ends at its last activity. */
  endedAt?: string;
  diag?: ClientDiag | null;
}

export interface FinalizeResult {
  /** It has conversation worth digesting, and no digest of it is running or done. */
  digest: boolean;
}

/**
 * The diagnostics as the store takes them: it refuses a key that starts with
 * `_` or `$`, and a close must never fail over a counter's name.
 */
export function storableDiag(diag: ClientDiag): ClientDiag {
  const clean = <T extends Record<string, unknown>>(flat: T): T =>
    Object.fromEntries(Object.entries(flat).filter(([key]) => !/^[_$]/.test(key))) as T;
  return { counters: clean(diag.counters), events: diag.events.map(clean), usage: clean(diag.usage) };
}

/** Closes a session. Idempotent: an `ended_at` already set is kept. Throws if it is not the user's. */
export async function finalizeSession(data: VoiceData, p: FinalizeParams): Promise<FinalizeResult> {
  const { digest } = await data.voice.end({
    session_id: p.sessionId,
    user_id: p.userId,
    ...(p.endedAt ? { ended_at: p.endedAt } : {}),
    ...(p.diag ? { diag: storableDiag(p.diag) } : {}),
  });
  return { digest };
}

/**
 * Runs the digest of one session: the prose summary (cached_summary) and the
 * registered steps. It first claims the pending digest, so two runners never
 * do it twice.
 */
export async function runSessionDigest(
  data: DigestData,
  sessionId: string,
  userId: string,
): Promise<'done' | 'skipped' | 'retry' | 'failed'> {
  const claimed = await data.voice.claimDigest(sessionId, userId);
  if (!claimed) return 'skipped';
  const { attempts } = claimed;

  try {
    await digestOnce(data, sessionId, userId);
    await data.voice.settleDigest(sessionId, userId, 'done');
    log.info(`Digest done for session ${sessionId} (attempt ${attempts})`);
    return 'done';
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const final = attempts >= MAX_DIGEST_ATTEMPTS;
    log.error(`Digest failed for session ${sessionId} (attempt ${attempts}${final ? ', giving up' : ''}): ${message}`);
    await data.voice.settleDigest(sessionId, userId, final ? 'failed' : 'pending');
    return final ? 'failed' : 'retry';
  }
}

async function digestOnce(data: DigestData, sessionId: string, userId: string): Promise<void> {
  const input = await data.voice.digestInput(sessionId, userId);
  const { session } = input;

  const transcripts = input.transcripts.map((t, i) => ({
    role: t.role as 'user' | 'model',
    text: t.text,
    timestamp: t.timestamp,
    seq: typeof t.client_seq === 'number' ? t.client_seq : i + 1,
  }));
  if (transcripts.length === 0) return;

  const sectionTitle = input.section?.section_title ?? 'Unknown section';
  const resourceId = session.resource_id ?? input.section?.resource_id ?? null;

  const summary = await generateConversationSummary(transcripts, sectionTitle, userId);
  if (!summary) throw new Error('summary generation returned nothing');
  await data.voice.saveDigest(sessionId, userId, summary);

  for (const step of extraSteps) {
    await step({
      data,
      sessionId,
      userId,
      sectionId: session.section_id ?? null,
      resourceId,
      sessionType: session.session_type,
      startedAt: session.started_at,
      transcripts,
      lessonSections: input.lesson_sections,
    });
  }
}

/**
 * Closes the user's sessions that went quiet without an `end`, and returns the
 * ids of the sessions whose digest should run now (just closed, pending past
 * the grace, or `running` long enough to be dead). Never throws: the tutor
 * must open even if this fails.
 */
export async function recoverUserSessions(data: VoiceData, userId: string, now = Date.now()): Promise<string[]> {
  try {
    const { closed, digest } = await data.voice.recover(userId, now);
    for (const sessionId of closed) log.info(`Closed stale session ${sessionId}`);
    return digest;
  } catch (err) {
    log.error('Session recovery failed:', err instanceof Error ? err.message : err);
    return [];
  }
}

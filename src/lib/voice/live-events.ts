/**
 * Jarre - What happened to a voice session's socket, told to the server as it happens.
 *
 * The close codes of a dropped session used to be only in the browser
 * console (and in the timeline sent with /session/end, which a page that dies
 * may never send). The interview mock of 2026-11-23 dropped after a GoAway
 * and three reconnects, and the server log said only which tokens were
 * minted. Now the page posts each socket close, GoAway, handover and failed
 * reconnect to /api/voice/session/event, and the server logs one line per
 * event in the [VoiceSession] style (formatLiveEvent). Numbers and short
 * codes only: never conversation text, never a token.
 */

export type LiveEventKind = 'socket_close' | 'goaway' | 'handover' | 'reconnect_failed';

const KINDS: ReadonlySet<string> = new Set<LiveEventKind>(['socket_close', 'goaway', 'handover', 'reconnect_failed']);

export interface LiveEvent {
  kind: LiveEventKind;
  model?: string;
  /** WebSocket close code and reason (socket_close). */
  code?: number;
  reason?: string;
  /** What opened the socket: connect, resume (Layer 1), fresh (Layer 2), restart. */
  opened?: string;
  /** The layer tried (handover, reconnect_failed) or planned (goaway). */
  layer?: string;
  /** Reconnect attempts counted, out of maxAttempts. */
  attempt?: number;
  maxAttempts?: number;
  setupDone?: boolean;
  hadContent?: boolean;
  goAwaySeen?: boolean;
  willRetry?: boolean;
  /** Ms since this socket opened. */
  sinceOpenMs?: number;
  /** Ms since the session started (the mic click). */
  sinceStartMs?: number;
  /** What the server said is left (goaway). */
  timeLeftMs?: number;
  /** The largest prompt the server reported so far, in tokens. */
  maxPromptTokens?: number;
  ok?: boolean;
  /** A short error message (handover, reconnect_failed). */
  error?: string;
}

function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/[^\w .:=/,()'-]/g, '').trim().slice(0, max);
  return s || undefined;
}

function cleanNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined;
}

function cleanBool(v: unknown): boolean | undefined {
  return typeof v === 'boolean' ? v : undefined;
}

/** Shapes the event defensively: the body comes from the browser. */
export function sanitizeLiveEvent(raw: unknown): LiveEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.kind !== 'string' || !KINDS.has(e.kind)) return null;
  const out: LiveEvent = { kind: e.kind as LiveEventKind };
  const text = { model: 60, reason: 120, opened: 20, layer: 20, error: 160 } as const;
  for (const [k, max] of Object.entries(text) as [keyof typeof text, number][]) {
    const v = cleanText(e[k], max);
    if (v !== undefined) out[k] = v;
  }
  for (const k of ['code', 'attempt', 'maxAttempts', 'sinceOpenMs', 'sinceStartMs', 'timeLeftMs', 'maxPromptTokens'] as const) {
    const v = cleanNumber(e[k]);
    if (v !== undefined) out[k] = v;
  }
  for (const k of ['setupDone', 'hadContent', 'goAwaySeen', 'willRetry', 'ok'] as const) {
    const v = cleanBool(e[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

const yesNo = (b: boolean | undefined) => (b === undefined ? undefined : b ? 'yes' : 'no');
const seconds = (ms: number | undefined) => (ms === undefined ? undefined : `${(ms / 1000).toFixed(1)}s`);

const TITLES: Record<LiveEventKind, string> = {
  socket_close: 'Live socket closed',
  goaway: 'Live GoAway',
  handover: 'Live handover',
  reconnect_failed: 'Live reconnect failed',
};

/** One log line: `Live socket closed sid=… code=1008 reason="…" opened=resume attempt=1/3 setup=no …`. */
export function formatLiveEvent(sessionId: string, e: LiveEvent): string {
  const fields: [string, string | number | undefined][] = [
    ['code', e.code],
    ['reason', e.reason === undefined ? undefined : `"${e.reason}"`],
    ['opened', e.opened],
    ['layer', e.layer],
    ['attempt', e.attempt === undefined ? undefined : `${e.attempt}/${e.maxAttempts ?? '?'}`],
    ['setup', yesNo(e.setupDone)],
    ['content', yesNo(e.hadContent)],
    ['goaway', yesNo(e.goAwaySeen)],
    ['retry', yesNo(e.willRetry)],
    ['ok', yesNo(e.ok)],
    ['timeLeft', seconds(e.timeLeftMs)],
    ['socketAge', seconds(e.sinceOpenMs)],
    ['sessionAge', seconds(e.sinceStartMs)],
    ['maxPrompt', e.maxPromptTokens],
    ['model', e.model],
    ['error', e.error === undefined ? undefined : `"${e.error}"`],
  ];
  const tail = fields
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
  return `${TITLES[e.kind]} sid=${sessionId}${tail ? ` ${tail}` : ''}`;
}

/** Fire and forget from the page; a lost report never touches the session. */
export function postLiveEvent(sessionId: string, writeToken: string, event: LiveEvent): void {
  if (typeof fetch === 'undefined') return;
  try {
    void fetch('/api/voice/session/event', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', 'X-Voice-Session-Token': writeToken },
      body: JSON.stringify({ sessionId, event }),
    }).catch(() => {});
  } catch {
    // Never let a diagnostic break the session.
  }
}

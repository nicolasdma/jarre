import { describe, expect, it } from 'vitest';
import { formatLiveEvent, sanitizeLiveEvent } from '@/lib/voice/live-events';

describe('live events', () => {
  it('logs a refused resume with its code, reason, layer and attempt', () => {
    const event = sanitizeLiveEvent({
      kind: 'socket_close',
      code: 1008,
      reason: 'session not found or expired',
      opened: 'resume',
      attempt: 1,
      maxAttempts: 3,
      setupDone: false,
      hadContent: false,
      goAwaySeen: false,
      willRetry: true,
      sinceOpenMs: 812,
      sinceStartMs: 95_400,
      maxPromptTokens: 12_345,
      model: 'gemini-3.8-live',
    });
    expect(event).not.toBeNull();
    expect(formatLiveEvent('sid-1', event!)).toBe(
      'Live socket closed sid=sid-1 code=1008 reason="session not found or expired" opened=resume attempt=1/3 setup=no content=no goaway=no retry=yes socketAge=0.8s sessionAge=95.4s maxPrompt=12345 model=gemini-3.8-live',
    );
  });

  it('logs a GoAway with the time left and the age of the socket', () => {
    const event = sanitizeLiveEvent({ kind: 'goaway', timeLeftMs: 50_000, sinceOpenMs: 120_000, layer: 'fresh' });
    expect(formatLiveEvent('sid-1', event!)).toBe('Live GoAway sid=sid-1 layer=fresh timeLeft=50.0s socketAge=120.0s');
  });

  it('rejects unknown kinds and drops fields of the wrong type', () => {
    expect(sanitizeLiveEvent({ kind: 'whatever' })).toBeNull();
    expect(sanitizeLiveEvent(null)).toBeNull();
    expect(sanitizeLiveEvent({ kind: 'handover', ok: 'yes', code: 'x', attempt: Number.NaN })).toEqual({ kind: 'handover' });
  });

  it('keeps only short, plain text: no quotes, newlines or long strings', () => {
    const event = sanitizeLiveEvent({ kind: 'reconnect_failed', error: 'bad "thing"\nnext line <script>' + 'x'.repeat(500) });
    expect(event!.error).not.toMatch(/["\n<>]/);
    expect(event!.error!.length).toBeLessThanOrEqual(160);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Live client's reconnect accounting, with the SDK replaced by a fake
 * socket: what the 2026-11-23 drop needed (a resume that opens and is then
 * refused is a failed attempt, the count only goes back to zero on a setup the
 * server confirms, and a close announced by a GoAway is retried).
 */

interface FakeCallbacks {
  onopen?: () => void;
  onmessage: (m: unknown) => void;
  onerror?: (e: unknown) => void;
  onclose?: (e: unknown) => void;
}

interface FakeSocket {
  params: { model: string; config: Record<string, unknown>; callbacks: FakeCallbacks };
  closed: boolean;
}

const sockets: FakeSocket[] = [];

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    live = {
      connect: async (params: FakeSocket['params']) => {
        const socket: FakeSocket = { params, closed: false };
        sockets.push(socket);
        params.callbacks.onopen?.();
        return {
          close: () => {
            socket.closed = true;
          },
          sendRealtimeInput: () => {},
          sendClientContent: () => {},
          sendToolResponse: () => {},
        };
      },
    };
  },
}));

class FakeCloseEvent extends Event {
  code: number;
  reason: string;
  constructor(code: number, reason: string) {
    super('close');
    this.code = code;
    this.reason = reason;
  }
}
if (typeof (globalThis as { CloseEvent?: unknown }).CloseEvent === 'undefined') {
  (globalThis as { CloseEvent?: unknown }).CloseEvent = FakeCloseEvent;
}
const CloseEventCtor = (globalThis as unknown as { CloseEvent: new (type: string, init: { code: number; reason: string }) => Event }).CloseEvent;
function closeEvent(code: number, reason: string): Event {
  return CloseEventCtor === (FakeCloseEvent as unknown)
    ? new FakeCloseEvent(code, reason)
    : new CloseEventCtor('close', { code, reason });
}

const { createGeminiLiveClient, MAX_RETRIES } = await import('@/lib/voice/gemini-live');
type SocketClose = Parameters<NonNullable<Parameters<typeof createGeminiLiveClient>[0]['onSocketClose']>>[0];

function makeClient() {
  const closes: SocketClose[] = [];
  const reconnects: number[] = [];
  const errors: string[] = [];
  const goAways: number[] = [];
  const client = createGeminiLiveClient({
    onAudioResponse: () => {},
    onTurnComplete: () => {},
    onInterrupted: () => {},
    onConnectionStateChange: () => {},
    onError: (e) => errors.push(e),
    onSocketClose: (c) => closes.push(c),
    onReconnectNeeded: (attempt) => reconnects.push(attempt),
    onGoAway: (t) => goAways.push(t),
  });
  return { client, closes, reconnects, errors, goAways };
}

const last = () => sockets[sockets.length - 1];
const config = { model: 'gemini-3.8-live', systemInstruction: 'x' };

beforeEach(() => {
  sockets.length = 0;
});

describe('Live client reconnects', () => {
  it('a resume that opens and is refused is a failed attempt, and the attempts run out', async () => {
    const { client, closes, reconnects, errors } = makeClient();
    await client.connect('tok', config);
    last().params.callbacks.onmessage({ setupComplete: {} });
    last().params.callbacks.onclose?.(closeEvent(1011, 'internal'));
    expect(reconnects).toEqual([0]);

    // Layer 1 with a dead handle: the socket opens, the setup is refused.
    await client.reconnect('tok', 'dead-handle');
    expect(last().params.config.sessionResumption).toEqual({ handle: 'dead-handle' });
    last().params.callbacks.onclose?.(closeEvent(1008, 'session not found or expired'));
    expect(closes[1]).toMatchObject({ opened: 'resume', setupDone: false, hadContent: false, attempt: 1, willRetry: true });
    expect(reconnects).toEqual([0, 1]);

    // Two fresh attempts that never come up either.
    await client.reconnect('tok');
    expect(last().params.config.sessionResumption).toBeUndefined();
    last().params.callbacks.onclose?.(closeEvent(1011, 'internal'));
    await client.reconnect('tok');
    last().params.callbacks.onclose?.(closeEvent(1011, 'internal'));
    expect(closes[3]).toMatchObject({ opened: 'fresh', attempt: MAX_RETRIES, willRetry: false });
    expect(reconnects).toEqual([0, 1, 2]);
    expect(errors).toHaveLength(1);
  });

  it('a setup the server confirms starts the count again', async () => {
    const { client, reconnects } = makeClient();
    await client.connect('tok', config);
    last().params.callbacks.onclose?.(closeEvent(1011, 'internal'));
    await client.reconnect('tok');
    expect(client.retries()).toBe(1);
    last().params.callbacks.onmessage({ setupComplete: {} });
    expect(client.retries()).toBe(0);
    last().params.callbacks.onclose?.(closeEvent(1011, 'internal'));
    expect(reconnects).toEqual([0, 0]);
  });

  it('a close announced by a GoAway is retried even with a normal code', async () => {
    const { client, closes, reconnects, goAways } = makeClient();
    await client.connect('tok', config);
    last().params.callbacks.onmessage({ setupComplete: {} });
    last().params.callbacks.onmessage({ goAway: { timeLeft: '50s' } });
    expect(goAways).toEqual([50_000]);
    last().params.callbacks.onclose?.(closeEvent(1000, ''));
    expect(closes[0]).toMatchObject({ goAwaySeen: true, willRetry: true, setupDone: true });
    expect(reconnects).toEqual([0]);
  });

  it('without a GoAway a normal close is not retried', async () => {
    const { client, reconnects, errors } = makeClient();
    await client.connect('tok', config);
    last().params.callbacks.onclose?.(closeEvent(1000, ''));
    expect(reconnects).toEqual([]);
    expect(errors).toHaveLength(1);
  });

  it('a planned restart closes the old socket as ours and is not a retry', async () => {
    const { client, closes, reconnects } = makeClient();
    await client.connect('tok', config);
    const old = last();
    await client.restart('tok2');
    expect(old.closed).toBe(true);
    expect(client.retries()).toBe(0);
    // The old socket's own close is stale: nothing reported, nothing retried.
    old.params.callbacks.onclose?.(closeEvent(1000, ''));
    expect(closes).toEqual([]);
    expect(reconnects).toEqual([]);
    expect(last().params.config.sessionResumption).toBeUndefined();
  });
});

describe('Live client setup: the input language', () => {
  it('an English session tells the input transcription its language, on the first socket and on every one after it', async () => {
    const { client } = makeClient();
    await client.connect('tok', { ...config, inputLanguage: 'en' });
    expect(last().params.config.inputAudioTranscription).toEqual({ languageCodes: ['en-US'] });
    expect(last().params.config.outputAudioTranscription).toEqual({});
    await client.reconnect('tok');
    expect(last().params.config.inputAudioTranscription).toEqual({ languageCodes: ['en-US'] });
    await client.restart('tok');
    expect(last().params.config.inputAudioTranscription).toEqual({ languageCodes: ['en-US'] });
  });

  it('any other session stays on automatic detection', async () => {
    const { client } = makeClient();
    await client.connect('tok', config);
    expect(last().params.config.inputAudioTranscription).toEqual({});
    await client.connect('tok', { ...config, inputLanguage: null });
    expect(last().params.config.inputAudioTranscription).toEqual({});
  });
});

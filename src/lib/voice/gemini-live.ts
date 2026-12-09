/**
 * Jarre - Gemini Live Client (SDK-based)
 *
 * Uses @google/genai SDK for Live API connection.
 * The SDK handles WebSocket auth with ephemeral tokens correctly.
 *
 * Audio flow:
 * - Client sends PCM 16kHz mono as base64 via session.sendRealtimeInput()
 * - Server responds with PCM 24kHz audio chunks via callbacks
 * - VAD and interruption are handled server-side by Gemini
 */

import type {
  Modality,
  FunctionResponseScheduling,
  Session,
  Tool,
  FunctionCall,
  FunctionResponse,
  RealtimeInputConfig,
} from '@google/genai';
import { createLogger } from '@/lib/logger';
import { voiceLiveModelProfile } from '@/lib/voice/live-models';
import type { ClosedSocket } from '@/lib/voice/reconnect-plan';
import { liveLanguageSetup, type LiveInputLanguage } from '@/lib/voice/live-language';

const log = createLogger('GeminiLive');

// The SDK (~90 kB gzip) loads when a session connects, not with the page: the
// lesson imports this module but most visits never open the voice tutor.
// preloadGeminiSdk() warms it when the tutor prefetches its token.
let sdkPromise: Promise<typeof import('@google/genai')> | null = null;
function loadGeminiSdk(): Promise<typeof import('@google/genai')> {
  sdkPromise ??= import('@google/genai').catch((err) => {
    sdkPromise = null;
    throw err;
  });
  return sdkPromise;
}
export function preloadGeminiSdk(): void {
  void loadGeminiSdk().catch(() => {});
}

// String values of the SDK enums used at runtime here.
const AUDIO = 'AUDIO' as unknown as Modality;
const SCHEDULING_SILENT = 'SILENT' as unknown as FunctionResponseScheduling;
const SCHEDULING_WHEN_IDLE = 'WHEN_IDLE' as unknown as FunctionResponseScheduling;

// ============================================================================
// Types
// ============================================================================

interface GeminiLiveConfig {
  model: string;
  systemInstruction: string;
  voiceName?: string;
  resumptionHandle?: string;
  tools?: Tool[];
  /** Voice activity detection: how long a pause ends the learner's turn. */
  realtimeInputConfig?: RealtimeInputConfig;
  /** The language the input transcription is told to expect (live-language.ts); none: automatic detection. */
  inputLanguage?: LiveInputLanguage | null;
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error';

interface GeminiLiveCallbacks {
  onAudioResponse: (pcmData: ArrayBuffer) => void;
  onTurnComplete: () => void;
  /** The model finished generating this reply: no more audio comes for it (the turn ends later, paced on playback). */
  onGenerationComplete?: () => void;
  onInterrupted: () => void;
  onConnectionStateChange: (state: ConnectionState) => void;
  onError: (error: string) => void;
  onTranscript?: (role: 'user' | 'model', text: string) => void;
  onInputTranscriptionComplete?: () => void;
  /** A close that will be retried: `attempt` reconnects were already counted (0 for the first). */
  onReconnectNeeded?: (attempt: number, closed: SocketClose) => void;
  /** The server will close this socket in `timeLeftMs` (0: it did not say). */
  onGoAway?: (timeLeftMs: number, sinceOpenMs: number) => void;
  onResumptionUpdate?: (handle: string, resumable: boolean, lastIndex?: string) => void;
  /** The server confirmed the setup of the current socket. */
  onSetupComplete?: (opened: SocketClose['opened']) => void;
  onToolCall?: (functionCalls: FunctionCall[]) => void;
  onToolCallCancellation?: (cancelledIds: string[]) => void;
  /** Token use the server reports (usageMetadata), as it comes. */
  onUsage?: (usage: LiveUsage) => void;
  /** Every socket close that was not ours, with what is known about it (before any retry). */
  onSocketClose?: (closed: SocketClose) => void;
}

/** What the client knows about a socket that closed, not by us. */
export interface SocketClose extends ClosedSocket {
  code: number;
  reason: string;
  /** Reconnect attempts counted when it closed, out of `maxAttempts`. */
  attempt: number;
  maxAttempts: number;
  /** The server had sent a GoAway on it: the close was announced. */
  goAwaySeen: boolean;
  /** Ms between its open and its close (null: it never opened). */
  sinceOpenMs: number | null;
  /** Whether the client asks for a reconnect (onReconnectNeeded). */
  willRetry: boolean;
}

/** What one usageMetadata message says, by modality. */
export interface LiveUsage {
  promptTokens: number;
  responseTokens: number;
  promptText: number;
  promptAudio: number;
  responseAudio: number;
}

function modalityTokens(details: unknown, modality: string): number {
  if (!Array.isArray(details)) return 0;
  return details
    .filter((d) => d && typeof d === 'object' && (d as Record<string, unknown>).modality === modality)
    .reduce((sum, d) => sum + (Number((d as Record<string, unknown>).tokenCount) || 0), 0);
}

// ============================================================================
// Helpers
// ============================================================================

/** Convert base64 string to ArrayBuffer */
function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/** Convert ArrayBuffer to base64 string */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/** Parse GoAway time string (e.g., "60s", "120s") to milliseconds */
function parseTimeLeft(timeStr: string): number {
  const match = timeStr.match(/^(\d+(?:\.\d+)?)s$/);
  if (match) return Math.round(parseFloat(match[1]) * 1000);
  // Fallback: try parsing as raw seconds
  const num = parseFloat(timeStr);
  return isNaN(num) ? 0 : Math.round(num * 1000);
}

// ============================================================================
// Client
// ============================================================================

/**
 * Reconnect attempts in a row without a session that came up. An attempt
 * counts when it is made and the count goes back to zero only when the server
 * confirms a setup (setupComplete): a socket that opens and is then refused
 * (a resume with a dead handle: 1008) is a failed attempt, not a success.
 */
export const MAX_RETRIES = 3;
// Codes where retrying is pointless (structural/permanent errors).
// Everything else triggers reconnection — safer than a whitelist since
// unexpected codes (like 1008 from Gemini context limits) get retried by default.
// After a GoAway every close is the one announced, and is retried.
const NON_RETRYABLE_CLOSE_CODES = new Set([1000, 1002, 1003, 1007, 1009, 1010]);

/** One socket: how it was opened and how far it got. */
interface SocketRecord {
  opened: SocketClose['opened'];
  openedAt: number | null;
  setupDone: boolean;
  hadContent: boolean;
  goAwaySeen: boolean;
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function createGeminiLiveClient(callbacks: GeminiLiveCallbacks) {
  let session: Session | null = null;
  let state: ConnectionState = 'disconnected';
  let intentionalClose = false;
  let retryCount = 0;
  let lastConfig: GeminiLiveConfig | null = null;
  let connectionEpoch = 0;
  // Whether the model has sent audio in the turn it is generating now: a tool
  // response before the first word must ask for the spoken answer (WHEN_IDLE),
  // after it must not start a second one (SILENT). Measured on gemini-3.8-live
  // in the owner's landing (avatar-landing CLAUDE.md, perform_action): a SILENT
  // response before any audio left the turn mute.
  let audioInTurn = false;

  function setState(next: ConnectionState) {
    state = next;
    callbacks.onConnectionStateChange(next);
  }

  /**
   * Open a socket with this setup. The socket it replaces, if any, is closed
   * as ours (the epoch makes its callbacks stale). Resolves when the socket is
   * open and the setup is sent, before the server confirms it (onSetupComplete).
   */
  async function open(
    ephemeralToken: string,
    config: GeminiLiveConfig,
    opened: SocketClose['opened'],
    opening: ConnectionState,
  ): Promise<void> {
    intentionalClose = false;
    const epoch = ++connectionEpoch;
    const previous = session;
    session = null;
    try {
      previous?.close();
    } catch {
      // Already closed
    }
    const record: SocketRecord = { opened, openedAt: null, setupDone: false, hadContent: false, goAwaySeen: false };
    setState(opening);
    lastConfig = config;

    try {
      // Ephemeral tokens (auth_tokens/...) only work on v1alpha's constrained endpoint.
      const { GoogleGenAI } = await loadGeminiSdk();
      const client = new GoogleGenAI({
        apiKey: ephemeralToken,
        ...(ephemeralToken.startsWith('auth_tokens/') ? { httpOptions: { apiVersion: 'v1alpha' } } : {}),
      });

      const nextSession = await client.live.connect({
        model: config.model,
        config: {
          responseModalities: [AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: config.voiceName ?? 'Kore',
              },
            },
          },
          systemInstruction: {
            parts: [{ text: config.systemInstruction }],
          },
          ...(config.tools ? { tools: config.tools } : {}),
          ...(config.realtimeInputConfig ? { realtimeInputConfig: config.realtimeInputConfig } : {}),
          // The same object the token was minted with (live-token.ts).
          ...liveLanguageSetup(config.inputLanguage ?? null),
          ...(config.resumptionHandle ? {
            sessionResumption: { handle: config.resumptionHandle },
          } : {}),
          // NOTE: contextWindowCompression removed — not supported on native audio models
          // (causes WebSocket 1008 "Operation is not implemented"). Sessions limited to ~15 min
          // without compression. Our 3-layer reconnection handles this gracefully.
          // gemini-3.8-live accepts compression and resumption in the setup, but a probe on
          // 2026-11-17 (17 min, a ping every ~100 s) still closed at 14 min with 1011 and no
          // GoAway, and every resume with the last resumable handle got 1008 "session not
          // found or expired": on 3.8 only Layer 2 (a fresh session fed the transcript) works.
        },
        callbacks: {
          onopen: () => {
            if (epoch !== connectionEpoch) return;
            log.info('Session opened');
            record.openedAt = now();
            setState('connected');
          },
          onmessage: (message) => {
            if (epoch !== connectionEpoch) return;
            // The server took the setup: this socket is a session that came up.
            if ((message as unknown as Record<string, unknown>).setupComplete && !record.setupDone) {
              record.setupDone = true;
              retryCount = 0;
              callbacks.onSetupComplete?.(record.opened);
            }
            if (message.serverContent) record.hadContent = true;
            // Audio response from model
            if (message.serverContent?.modelTurn?.parts) {
              for (const part of message.serverContent.modelTurn.parts) {
                if (part.inlineData?.data) {
                  audioInTurn = true;
                  const audioBuffer = base64ToArrayBuffer(part.inlineData.data);
                  callbacks.onAudioResponse(audioBuffer);
                }
              }
            }

            // Audio transcriptions (both input and output come as separate fields)
            const serverContent = (message as unknown as Record<string, unknown>).serverContent;
            let sc: Record<string, unknown> | null = null;
            if (serverContent && typeof serverContent === 'object') {
              sc = serverContent as Record<string, unknown>;

              // Model output audio transcription
              if ('outputTranscription' in sc) {
                const transcription = sc.outputTranscription;
                if (
                  transcription &&
                  typeof transcription === 'object' &&
                  'text' in (transcription as Record<string, unknown>)
                ) {
                  const text = (transcription as Record<string, unknown>).text;
                  // Chunks carry their own leading spaces: trimming them glued or split
                  // words ("con sul ta") in every stored transcript.
                  if (typeof text === 'string' && text.trim() && callbacks.onTranscript) {
                    callbacks.onTranscript('model', text);
                  }
                }
              }

              // User input audio transcription
              if ('inputTranscription' in sc) {
                const transcription = sc.inputTranscription;
                if (
                  transcription &&
                  typeof transcription === 'object' &&
                  'text' in (transcription as Record<string, unknown>)
                ) {
                  const text = (transcription as Record<string, unknown>).text;
                  if (typeof text === 'string' && text.trim() && callbacks.onTranscript) {
                    callbacks.onTranscript('user', text);
                  }
                }
                // Signal that user speech has been processed — model is now "thinking"
                callbacks.onInputTranscriptionComplete?.();
              }
            }

            // Token use: the Live API bills every token in the context on every turn.
            const usage = (message as unknown as Record<string, unknown>).usageMetadata as Record<string, unknown> | undefined;
            if (usage && callbacks.onUsage) {
              callbacks.onUsage({
                promptTokens: Number(usage.promptTokenCount) || 0,
                responseTokens: Number(usage.responseTokenCount) || 0,
                promptText: modalityTokens(usage.promptTokensDetails, 'TEXT'),
                promptAudio: modalityTokens(usage.promptTokensDetails, 'AUDIO'),
                responseAudio: modalityTokens(usage.responseTokensDetails, 'AUDIO'),
              });
            }

            // Interruption: model was cut off by user speech
            if (message.serverContent?.interrupted) {
              audioInTurn = false;
              callbacks.onInterrupted();
            }

            if (message.serverContent?.generationComplete) callbacks.onGenerationComplete?.();

            // Turn complete: model finished speaking
            if (message.serverContent?.turnComplete) {
              audioInTurn = false;
              callbacks.onTurnComplete();
            }

            // GoAway: server is about to close the session
            const msg = message as unknown as Record<string, unknown>;
            if (msg.goAway && callbacks.onGoAway) {
              const goAway = msg.goAway as Record<string, unknown>;
              const timeLeft = typeof goAway.timeLeft === 'string'
                ? parseTimeLeft(goAway.timeLeft)
                : 0;
              log.info(`GoAway received, time left: ${timeLeft}ms`);
              record.goAwaySeen = true;
              callbacks.onGoAway(timeLeft, record.openedAt === null ? 0 : Math.round(now() - record.openedAt));
            } else if (msg.goAway) {
              record.goAwaySeen = true;
            }

            // Tool calls from model. Different SDK versions may place this either
            // at the top-level message or nested under serverContent.
            const toolCallPayload = msg.toolCall ?? (sc ? sc.toolCall : undefined);
            if (toolCallPayload && callbacks.onToolCall) {
              const toolCall = toolCallPayload as Record<string, unknown>;
              const functionCalls = toolCall.functionCalls as FunctionCall[] | undefined;
              if (functionCalls?.length) {
                const source = msg.toolCall ? 'root' : 'serverContent';
                log.info(
                  `[ToolCall] Received ${functionCalls.length} call(s) from ${source}: ${functionCalls
                    .map((c) => c.name || 'unknown')
                    .join(', ')}`,
                );
                callbacks.onToolCall(functionCalls);
              }
            }

            // Tool call cancellation (root or serverContent).
            const cancellationPayload =
              msg.toolCallCancellation ?? (sc ? sc.toolCallCancellation : undefined);
            if (cancellationPayload && callbacks.onToolCallCancellation) {
              const cancellation = cancellationPayload as Record<string, unknown>;
              const ids = cancellation.ids as string[] | undefined;
              if (ids?.length) {
                const source = msg.toolCallCancellation ? 'root' : 'serverContent';
                log.info(`[ToolCall] Cancellation from ${source}: ${ids.join(', ')}`);
                callbacks.onToolCallCancellation(ids);
              }
            }

            // Session resumption update: new handle available
            if (msg.sessionResumptionUpdate && callbacks.onResumptionUpdate) {
              const update = msg.sessionResumptionUpdate as Record<string, unknown>;
              const handle = typeof update.newHandle === 'string' ? update.newHandle : '';
              const resumable = update.resumable === true;
              const lastIndex = typeof update.lastContentIndex === 'string'
                ? update.lastContentIndex
                : undefined;
              if (handle) {
                log.info(`Resumption handle updated (resumable: ${resumable})`);
                callbacks.onResumptionUpdate(handle, resumable, lastIndex);
              }
            }
          },
          onerror: (error) => {
            if (epoch !== connectionEpoch) return;
            log.error('Session error:', error);
            setState('error');
            const msg = error instanceof Error
              ? error.message
              : typeof error === 'object' && error !== null && 'message' in error
                ? String((error as unknown as Record<string, unknown>).message)
                : 'Session error';
            callbacks.onError(msg);
          },
          onclose: (event) => {
            if (epoch !== connectionEpoch) {
              log.info('Ignoring close event from stale session');
              return;
            }
            if (intentionalClose) {
              log.info('Session closed (user disconnected)');
              return;
            }

            const closeCode = typeof CloseEvent !== 'undefined' && event instanceof CloseEvent ? event.code : 0;
            const closeReason = typeof CloseEvent !== 'undefined' && event instanceof CloseEvent ? event.reason : '';
            const reason = closeCode ? `code=${closeCode} reason=${closeReason}` : String(event);

            // Retry unless the close code indicates a permanent/structural error
            // (an announced close, after a GoAway, always is retried).
            const willRetry =
              (record.goAwaySeen || !NON_RETRYABLE_CLOSE_CODES.has(closeCode)) &&
              retryCount < MAX_RETRIES &&
              !!callbacks.onReconnectNeeded;
            const closed: SocketClose = {
              code: closeCode,
              reason: closeReason,
              opened: record.opened,
              setupDone: record.setupDone,
              hadContent: record.hadContent,
              goAwaySeen: record.goAwaySeen,
              attempt: retryCount,
              maxAttempts: MAX_RETRIES,
              sinceOpenMs: record.openedAt === null ? null : Math.round(now() - record.openedAt),
              willRetry,
            };
            callbacks.onSocketClose?.(closed);

            if (willRetry && callbacks.onReconnectNeeded) {
              log.info(`Retryable disconnect (${reason}), attempt ${retryCount + 1}/${MAX_RETRIES}`);
              session = null;
              setState('reconnecting');
              callbacks.onReconnectNeeded(retryCount, closed);
              return;
            }

            log.error('Session closed unexpectedly:', reason);
            if (state !== 'disconnected') {
              callbacks.onError(`Disconnected: ${reason}`);
              setState('disconnected');
            }
          },
        },
      });

      // If another connect/reconnect happened while awaiting this one, discard safely.
      if (epoch !== connectionEpoch) {
        try {
          nextSession.close();
        } catch {
          // Session may already be closed
        }
        return;
      }

      session = nextSession;

      // If onopen hasn't fired yet, session creation success means connected
      if (state === 'connecting') {
        setState('connected');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed';
      log.error('Connect failed:', msg);
      setState('error');
      throw err;
    }
  }

  return {
    /** The first socket of a session: the reconnect count starts at zero. */
    async connect(ephemeralToken: string, config: GeminiLiveConfig, opening: ConnectionState = 'connecting'): Promise<void> {
      retryCount = 0;
      await open(ephemeralToken, config, 'connect', opening);
    },

    /**
     * One reconnect attempt, counted now: with a handle it resumes (Layer 1),
     * without one it is a fresh session (Layer 2) and the caller feeds it the
     * conversation. The count goes back to zero only when the server confirms
     * the setup; a socket that opens and is then refused stays counted.
     */
    async reconnect(ephemeralToken: string, resumptionHandle?: string): Promise<void> {
      if (!lastConfig) {
        throw new Error('No previous config to reconnect with');
      }
      retryCount++;
      // Reuse the stored config with this handle, or none: a reconnect without a
      // handle is a fresh session, never the handle of an earlier resume.
      await open(ephemeralToken, { ...lastConfig, resumptionHandle }, resumptionHandle ? 'resume' : 'fresh', 'reconnecting');
    },

    /**
     * Drop this socket and open a fresh session with the same setup and no
     * resumption handle, planned by the page (not a retry): for a session
     * that stopped hearing the microphone (src/lib/voice/mic-activity.ts,
     * `unheard`) and for the handover after a GoAway on a model that does not
     * resume (reconnect-plan.ts). The caller feeds the new session the
     * conversation so far.
     */
    async restart(ephemeralToken: string): Promise<void> {
      if (!lastConfig) throw new Error('No previous config to restart with');
      await open(ephemeralToken, { ...lastConfig, resumptionHandle: undefined }, 'restart', 'reconnecting');
    },

    /** Reconnect attempts counted since the last session that came up. */
    retries(): number {
      return retryCount;
    },

    sendAudio(base64Audio: string) {
      if (!session || state !== 'connected') return;

      try {
        session.sendRealtimeInput({
          audio: {
            mimeType: 'audio/pcm;rate=16000',
            data: base64Audio,
          },
        });
      } catch (err) {
        log.error('Failed to send audio:', err);
      }
    },

    /**
     * Mark the start or the end of the learner's turn, for a session whose
     * automatic activity detection is disabled (TURN_TAKING.adaptive).
     */
    sendActivity(edge: 'start' | 'end') {
      if (!session || state !== 'connected') return;

      try {
        session.sendRealtimeInput(edge === 'start' ? { activityStart: {} } : { activityEnd: {} });
      } catch (err) {
        log.error('Failed to send activity signal:', err);
      }
    },

    /** Send tool responses back to Gemini after processing tool calls */
    sendToolResponse(responses: FunctionResponse[]) {
      if (!session || state !== 'connected') return;

      try {
        const scheduled = voiceLiveModelProfile(lastConfig?.model ?? '')?.toolScheduling
          ? responses.map((r) => ({
              ...r,
              scheduling: audioInTurn ? SCHEDULING_SILENT : SCHEDULING_WHEN_IDLE,
            }))
          : responses;
        session.sendToolResponse({ functionResponses: scheduled });
      } catch (err) {
        log.error('Failed to send tool response:', err);
      }
    },

    /**
     * Send text into the conversation. `turnComplete` (default) asks the model
     * to respond now (a greeting, an opener); false only adds context it reads
     * on its next turn (the coding mock's editor snapshots).
     */
    sendText(text: string, turnComplete = true): boolean {
      if (!session || state !== 'connected') return false;

      try {
        session.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete });
        return true;
      } catch (err) {
        log.error('Failed to send text:', err);
        return false;
      }
    },

    disconnect() {
      intentionalClose = true;
      connectionEpoch++;
      setState('disconnected');
      if (session) {
        try {
          session.close();
        } catch {
          // Session may already be closed
        }
        session = null;
      }
    },

    getState(): ConnectionState {
      return state;
    },
  };
}

export type GeminiLiveClientInstance = ReturnType<typeof createGeminiLiveClient>;

import { describe, expect, it } from 'vitest';
import {
  canResume,
  handoverAsksReply,
  HANDOVER_MARGIN_MS,
  planGoAway,
  reconnectLayer,
  resumeFailed,
} from '@/lib/voice/reconnect-plan';

const V38 = 'gemini-3.8-live';
const V25 = 'gemini-2.5-flash-native-audio-preview-12-2025';

describe('reconnect plan', () => {
  it('never resumes on 3.8 Live, even with a handle', () => {
    expect(canResume(V38)).toBe(false);
    expect(reconnectLayer(V38, 'handle-1')).toBe('fresh');
    expect(planGoAway({ model: V38, handle: 'handle-1', timeLeftMs: 50_000, modelSpeaking: false })).toEqual({
      kind: 'handover',
      waitMs: 0,
    });
  });

  it('resumes on 2.5 only with a handle', () => {
    expect(canResume(V25)).toBe(true);
    expect(reconnectLayer(V25, 'handle-1')).toBe('resume');
    expect(reconnectLayer(V25, null)).toBe('fresh');
    expect(planGoAway({ model: V25, handle: 'handle-1', timeLeftMs: 50_000, modelSpeaking: true })).toEqual({ kind: 'resume' });
  });

  it('an unknown model is never resumed', () => {
    expect(reconnectLayer('some-other-model', 'handle-1')).toBe('fresh');
  });

  it('a handover waits for the end of the model turn, up to the time left minus a margin', () => {
    expect(planGoAway({ model: V38, handle: null, timeLeftMs: 50_000, modelSpeaking: true })).toEqual({
      kind: 'handover',
      waitMs: 50_000 - HANDOVER_MARGIN_MS,
    });
    // The server did not say how long: no waiting.
    expect(planGoAway({ model: V38, handle: null, timeLeftMs: 0, modelSpeaking: true })).toEqual({ kind: 'handover', waitMs: 0 });
  });

  it('a resume that never came up spends its handle', () => {
    expect(resumeFailed({ opened: 'resume', setupDone: false, hadContent: false })).toBe(true);
    expect(resumeFailed({ opened: 'resume', setupDone: true, hadContent: false })).toBe(true);
    expect(resumeFailed({ opened: 'resume', setupDone: true, hadContent: true })).toBe(false);
    expect(resumeFailed({ opened: 'fresh', setupDone: false, hadContent: false })).toBe(false);
    expect(resumeFailed({ opened: 'connect', setupDone: false, hadContent: false })).toBe(false);
  });

  it('the fresh session answers at once only when the learner spoke last or the model was cut', () => {
    expect(handoverAsksReply({ lastRole: 'model', cutMidTurn: false })).toBe(false);
    expect(handoverAsksReply({ lastRole: 'user', cutMidTurn: false })).toBe(true);
    expect(handoverAsksReply({ lastRole: 'model', cutMidTurn: true })).toBe(true);
    expect(handoverAsksReply({ lastRole: null, cutMidTurn: false })).toBe(false);
  });
});

/**
 * Watch on the Live API's input transcription: today it takes no hints.
 *
 * The interview report repairs names the recognizer misheard after the call
 * (src/lib/interview/call-reading.ts) because Gemini Live's
 * `inputAudioTranscription` is `AudioTranscriptionConfig`, an empty interface
 * in @google/genai (no phrase list, no vocabulary). The day it gets a field,
 * this file stops compiling under `npm run typecheck`, and that is the moment
 * to feed it `callVocabulary` (src/lib/interview/learner.ts) in
 * src/lib/voice/gemini-live.ts and src/lib/voice/live-token.ts: the same list
 * the report and the real-call interviewer already read.
 */

import { describe, expect, it } from 'vitest';
import type { AudioTranscriptionConfig } from '@google/genai';

type HasNoFields = keyof AudioTranscriptionConfig extends never ? true : false;
const transcriptionTakesNoHints: HasNoFields = true;

describe('Live input transcription', () => {
  it('still takes no vocabulary hints (the type check is the real test)', () => {
    expect(transcriptionTakesNoHints).toBe(true);
  });
});

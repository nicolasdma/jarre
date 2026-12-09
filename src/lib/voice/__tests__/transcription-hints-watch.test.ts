/**
 * Watch on the SDK's type of the Live API's input transcription.
 *
 * The API takes hints on `inputAudioTranscription` since late 2026
 * (ai.google.dev/api/live#AudioTranscriptionConfig: `languageCodes`,
 * `customVocabulary`), and @google/genai types them from 3.x. The version
 * installed here (1.41) still types `AudioTranscriptionConfig` as an empty
 * interface and sends whatever object it is given, so
 * src/lib/voice/live-language.ts declares the one field it sends
 * (`languageCodes`, the language of an English session).
 *
 * The day the SDK is upgraded this file stops compiling under
 * `npm run typecheck`. That is the moment to drop LiveTranscriptionConfig for
 * the SDK's type and to feed `customVocabulary` with `callVocabulary`
 * (src/lib/interview/learner.ts) in live-language.ts: the same names the
 * report and the real-call interviewer already read. It is not sent today: the
 * token locks the transcription setup (live-token.ts), so the names would
 * have to reach the token route, and it has not been measured.
 */

import { describe, expect, it } from 'vitest';
import type { AudioTranscriptionConfig } from '@google/genai';

type HasNoFields = keyof AudioTranscriptionConfig extends never ? true : false;
const sdkTypesNoHints: HasNoFields = true;

describe('Live input transcription', () => {
  it('is still typed without fields by the installed SDK (the type check is the real test)', () => {
    expect(sdkTypesNoHints).toBe(true);
  });
});

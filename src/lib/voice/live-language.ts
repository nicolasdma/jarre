/**
 * Jarre - The language a Live session's input transcription is told to expect.
 *
 * `inputAudioTranscription: {}` is automatic language detection
 * (ai.google.dev/api/live#AudioTranscriptionConfig: "languageCodes ... If
 * omitted or empty, defaults to automatic language detection"). For a Spanish
 * speaker answering in English that detection drifts: in production session
 * 9a4af344 (2026-12-09, an English mock interview) "Eh, no, no" came back as
 * "É, não, não", "What?" as "¿Qué?", and a 37 s answer in English as the two
 * Portuguese words "É, isso.", so the interviewer asked again and the report
 * scored an answer nobody could read.
 *
 * The API takes BCP-47 hints for the input (`languageCodes`, same reference;
 * guide: ai.google.dev/gemini-api/docs/live-api/capabilities). A session in
 * English that is not bilingual sends `en-US`. A Spanish session and a
 * bilingual one stay on automatic detection: there the learner really does
 * switch languages.
 *
 * It is a hint, not a lock: the reference promises no more. Measured with
 * scripts/probe-live-input-language.ts (docs/research/voice-probe/input-language-*.json).
 *
 * The same setup goes in the ephemeral token (live-token.ts locks
 * `inputAudioTranscription`) and in the socket's setup (gemini-live.ts): one
 * function for both, so they cannot disagree.
 *
 * @google/genai 1.41 types `AudioTranscriptionConfig` as an empty interface
 * and sends the object as is (its converter copies `inputAudioTranscription`
 * whole); `languageCodes` is typed from 3.x. LiveTranscriptionConfig is that
 * one field until the SDK is upgraded.
 */

import type { AudioTranscriptionConfig } from '@google/genai';

export type LiveInputLanguage = 'en';

export interface LiveTranscriptionConfig extends AudioTranscriptionConfig {
  /** BCP-47 codes of the languages the audio is expected in. */
  languageCodes?: string[];
}

const INPUT_LOCALE: Record<LiveInputLanguage, string> = { en: 'en-US' };

export function isLiveInputLanguage(value: unknown): value is LiveInputLanguage {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(INPUT_LOCALE, value);
}

/**
 * The language to tell the recognizer, or null for automatic detection: an
 * English session whose learner is not expected to switch languages.
 */
export function liveInputLanguage(session: { language: string; bilingual?: boolean }): LiveInputLanguage | null {
  return session.language === 'en' && !session.bilingual ? 'en' : null;
}

/** Both transcriptions on; the input told its language when the session has one. */
export function liveLanguageSetup(input: LiveInputLanguage | null): {
  inputAudioTranscription: LiveTranscriptionConfig;
  outputAudioTranscription: LiveTranscriptionConfig;
} {
  return {
    inputAudioTranscription: input ? { languageCodes: [INPUT_LOCALE[input]] } : {},
    outputAudioTranscription: {},
  };
}

import { describe, expect, it } from 'vitest';
import { isLiveInputLanguage, liveInputLanguage, liveLanguageSetup } from '../live-language';
import { buildVoiceTokenConfig } from '../live-token';

describe('the language a Live session tells its input transcription', () => {
  it('an English session that is not bilingual is told English', () => {
    expect(liveInputLanguage({ language: 'en' })).toBe('en');
    expect(liveInputLanguage({ language: 'en', bilingual: false })).toBe('en');
  });

  it('a Spanish session and a bilingual one stay on automatic detection', () => {
    expect(liveInputLanguage({ language: 'es' })).toBeNull();
    expect(liveInputLanguage({ language: 'en', bilingual: true })).toBeNull();
  });

  it('sends the BCP-47 hint on the input only, and both transcriptions stay on', () => {
    expect(liveLanguageSetup('en')).toEqual({ inputAudioTranscription: { languageCodes: ['en-US'] }, outputAudioTranscription: {} });
    expect(liveLanguageSetup(null)).toEqual({ inputAudioTranscription: {}, outputAudioTranscription: {} });
  });

  it('the token locks the same setup the socket sends', () => {
    const now = Date.UTC(2026, 11, 9, 12, 0, 0);
    const locked = (language: 'en' | null) => {
      const { inputAudioTranscription, outputAudioTranscription } = buildVoiceTokenConfig('gemini-3.8-live', now, 'Charon', language).liveConnectConstraints.config;
      return { inputAudioTranscription, outputAudioTranscription };
    };
    expect(locked('en')).toEqual(liveLanguageSetup('en'));
    expect(locked(null)).toEqual(liveLanguageSetup(null));
    expect(buildVoiceTokenConfig('gemini-3.8-live', now).liveConnectConstraints.config.inputAudioTranscription).toEqual({});
  });

  it('takes only a language it knows from a request', () => {
    expect(isLiveInputLanguage('en')).toBe(true);
    expect(isLiveInputLanguage('es')).toBe(false);
    expect(isLiveInputLanguage('toString')).toBe(false);
    expect(isLiveInputLanguage(undefined)).toBe(false);
  });
});

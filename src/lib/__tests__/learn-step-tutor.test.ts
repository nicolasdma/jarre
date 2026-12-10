import { describe, expect, it } from 'vitest';
import { normalizeLearnStep, tutorModeFromParam } from '../learn-progress';

describe('normalizeLearnStep', () => {
  it('opens the Tutor step in the mode an old saved step or link implies', () => {
    expect(normalizeLearnStep('practice-eval')).toEqual({ step: 'tutor', tutorMode: 'practice' });
    expect(normalizeLearnStep('evaluate')).toEqual({ step: 'tutor', tutorMode: 'evaluate' });
  });

  it('keeps today’s steps as they are, without a mode', () => {
    for (const step of ['activate', 'learn', 'apply', 'tutor', 'interview', 'coding']) {
      expect(normalizeLearnStep(step)).toEqual({ step });
    }
  });

  it('is null for anything else', () => {
    expect(normalizeLearnStep(null)).toBeNull();
    expect(normalizeLearnStep(undefined)).toBeNull();
    expect(normalizeLearnStep('review')).toBeNull();
    expect(normalizeLearnStep('')).toBeNull();
  });
});

describe('tutorModeFromParam', () => {
  it('reads only the two Tutor modes, never a drill mode', () => {
    expect(tutorModeFromParam('practice')).toBe('practice');
    expect(tutorModeFromParam('evaluate')).toBe('evaluate');
    expect(tutorModeFromParam('repeat')).toBeNull();
    expect(tutorModeFromParam(null)).toBeNull();
  });
});

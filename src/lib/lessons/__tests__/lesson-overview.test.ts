import { describe, expect, it } from 'vitest';
import { parseLessonOverview, sectionBlurb } from '../lesson-overview';

describe('parseLessonOverview', () => {
  it('reads the summary and the blurb of each numbered section', () => {
    const overview = parseLessonOverview({
      summary: '  Media hora con Alan.  ',
      sections: [
        { number: 1, title: 'La ronda', description: 'La ronda: qué es' },
        { number: 2, title: 'Sorpresas', description: '' },
        { title: 'Sin número', description: 'x' },
      ],
    });
    expect(overview.summary).toBe('Media hora con Alan.');
    expect(overview.sectionBlurbs).toEqual({ 1: 'La ronda: qué es' });
  });

  it('is empty for a lesson without the block, or with another shape', () => {
    expect(parseLessonOverview(null)).toEqual({ summary: null, sectionBlurbs: {} });
    expect(parseLessonOverview(undefined)).toEqual({ summary: null, sectionBlurbs: {} });
    expect(parseLessonOverview('text')).toEqual({ summary: null, sectionBlurbs: {} });
    expect(parseLessonOverview({ summary: 3, sections: 'no' })).toEqual({ summary: null, sectionBlurbs: {} });
  });
});

describe('sectionBlurb', () => {
  it('drops the title a description repeats as its prefix', () => {
    expect(sectionBlurb('La ronda', 'La ronda: qué es y qué se califica')).toBe('Qué es y qué se califica');
  });
  it('keeps a description that does not repeat the title', () => {
    expect(sectionBlurb('Sorpresas', 'Conceptos que tenés que poder explicar')).toBe('Conceptos que tenés que poder explicar');
  });
  it('shows nothing when there is no description or it is only the title', () => {
    expect(sectionBlurb('La ronda', undefined)).toBeNull();
    expect(sectionBlurb('La ronda', 'la ronda')).toBeNull();
    expect(sectionBlurb('La ronda', 'La ronda:')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { buildCodingMockSession } from '../mock-session';
import {
  DEFAULT_INTERVIEWER_STYLE,
  INTERVIEWER_STYLES,
  INTERVIEWER_STYLE_IDS,
  INTERVIEWER_TRAIT_IDS,
  interviewerStyle,
  interviewerStyleSection,
  isInterviewerStyleId,
} from '../interviewer-styles';
import type { CodingConfig } from '../format';
import { SUM_PROBLEM } from './fixture';

/**
 * Who runs the round is the candidate's choice: the same problem with an
 * interviewer who changes the rules, asks why, asks for the simple version,
 * stays quiet or cuts in, and one who is all of them. A style is a section of
 * the voice prompt and nothing else.
 */
const config = {
  context: 'A 30-minute live coding round at senior bar.',
  interviewer: { name: 'Sam', role: 'a staff engineer running the coding round', tone: 'friendly, informal' },
  minutes: 30,
  problems: [SUM_PROBLEM],
} as unknown as CodingConfig;

const prompt = (style?: Parameters<typeof buildCodingMockSession>[0]['style']) =>
  buildCodingMockSession({ config, problem: SUM_PROBLEM, minutes: 30, style }).instruction;

describe('coding mock: interviewer styles', () => {
  it('has one style per id, the standard one first, each with a label and a line for the picker', () => {
    expect(INTERVIEWER_STYLES.map((s) => s.id)).toEqual([...INTERVIEWER_STYLE_IDS]);
    expect(INTERVIEWER_STYLES[0].id).toBe(DEFAULT_INTERVIEWER_STYLE);
    for (const s of INTERVIEWER_STYLES) {
      expect(s.label.length).toBeGreaterThan(0);
      expect(s.blurb.length).toBeGreaterThan(0);
    }
    expect(new Set(INTERVIEWER_STYLES.map((s) => s.label)).size).toBe(INTERVIEWER_STYLES.length);
  });

  it('leaves the standard round as it was: no section, and the same prompt as with no style given', () => {
    expect(interviewerStyleSection('standard')).toBe('');
    expect(prompt('standard')).toBe(prompt());
    expect(prompt()).not.toContain('# Your style in this round');
  });

  it('adds one section for a style, after the steps of the round and before the notes', () => {
    for (const s of INTERVIEWER_STYLES.filter((x) => x.traits.length > 0)) {
      const text = prompt(s.id);
      const at = text.indexOf('# Your style in this round');
      expect(at, s.id).toBeGreaterThan(text.indexOf('# How the round goes'));
      expect(at, s.id).toBeLessThan(text.indexOf('# What arrives as text during the call'));
      expect(text.split('# Your style in this round').length, s.id).toBe(2);
      // The style changes how the round is run, and takes nothing out of it.
      expect(text.replace(`${interviewerStyleSection(s.id)}\n\n`, ''), s.id).toBe(prompt());
    }
  });

  it('says where the style holds over the round, and what it never changes', () => {
    const section = interviewerStyleSection('changes');
    expect(section).toContain('this section holds');
    expect(section).toContain('you never evaluate out loud');
    expect(section).toContain('you never give the solution');
    expect(section).toContain('you ask for the complexity');
    expect(section).toContain('you follow the clock');
    expect(section).toContain('never use the same wording twice');
  });

  it('writes each trait once: the last style is the others together, not a copy', () => {
    const final = interviewerStyle('final');
    expect(final.traits.length).toBeGreaterThan(2);
    const section = interviewerStyleSection('final');
    for (const trait of final.traits) {
      const alone = interviewerStyleSection(trait);
      const body = alone.split('\n')[2];
      expect(section, trait).toContain(body);
    }
    // Saying almost nothing and cutting in often cannot be one person.
    expect(final.traits).not.toContain('quiet');
    // Every trait is a style of its own, so each can be practised alone.
    for (const trait of INTERVIEWER_TRAIT_IDS) expect(interviewerStyle(trait).traits).toEqual([trait]);
  });

  it('reads a stored style only when it is one of the styles', () => {
    expect(isInterviewerStyleId('final')).toBe(true);
    expect(isInterviewerStyleId('boss')).toBe(false);
    expect(isInterviewerStyleId(undefined)).toBe(false);
  });
});

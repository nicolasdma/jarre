import { describe, expect, it } from 'vitest';
import { phoneticKey, SOUNDS_ALIKE_MAX, soundDistance, soundsAlike } from '../sounds-alike';

describe('sounds alike', () => {
  // What the recognizer wrote on 2026-12-08, against what was said.
  it.each([
    ['Bali', 'Palley'],
    ['Disco', 'Tisko'],
    ['Ingest', 'Inngest'],
    ['Vanguard', 'the guard'],
    ['community code', 'committed code'],
    ['PG Vector', 'pgvector'],
    // 2026-12-09: "a calling agent has no production credential".
    ['calling', 'coding'],
  ])('%s sounds like %s', (heard, meant) => {
    expect(soundsAlike(heard, meant)).toBe(true);
  });

  // A swap between different things is a content change, never a recognition fix.
  it.each([
    ['Temporal', 'Inngest'],
    ['Postgres', 'pgvector'],
    ['Gmail', 'HIPAA'],
    ['AWS', 'Supabase'],
    ['Kotlin', 'TypeScript'],
  ])('%s does not sound like %s', (heard, meant) => {
    expect(soundsAlike(heard, meant)).toBe(false);
  });

  it('folds case, accents, doubled letters and vowels', () => {
    expect(phoneticKey('Flópiti')).toBe(phoneticKey('flopity'));
    expect(soundDistance('Inngest', 'INGEST')).toBe(0);
    expect(SOUNDS_ALIKE_MAX).toBeLessThan(0.5);
  });

  it('never matches empty text', () => {
    expect(soundsAlike('', '')).toBe(false);
    expect(soundsAlike('...', 'Tisko')).toBe(false);
  });
});

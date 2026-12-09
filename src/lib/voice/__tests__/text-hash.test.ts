import { describe, expect, it } from 'vitest';
import { textHash } from '../text-hash';

describe('textHash', () => {
  it('is 16 hex characters and the same for the same text', () => {
    const h = textHash('You are Josh, an engineering manager.');
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(textHash('You are Josh, an engineering manager.')).toBe(h);
  });

  it('changes with one character, with the order and with the empty text', () => {
    const base = textHash('Ask about AWS.');
    expect(textHash('Ask about AWS!')).not.toBe(base);
    expect(textHash('AWS about Ask.')).not.toBe(base);
    expect(textHash('')).not.toBe(base);
  });

  it('survives what the diagnostics sanitizer keeps (letters and digits only)', () => {
    expect(textHash('ñ → “quotes”\n'.repeat(2000))).toMatch(/^[0-9a-f]{16}$/);
  });
});

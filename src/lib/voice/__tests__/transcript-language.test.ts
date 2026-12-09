/**
 * Lines of an English call that came back in another language (production
 * session 9a4af344, 2026-12-09, and the one before it, 9f9931b9), against
 * English lines that must never be called drift.
 */
import { describe, expect, it } from 'vitest';
import { foreignLanguageOf, lostToLanguage, readLanguage } from '../transcript-language';

describe('foreignLanguageOf', () => {
  it.each([
    ['¿Qué?', 'es'],
    ['É, isso.', 'pt'],
    ["É, não, não. Thanks for clarifying that and I'm ready to start.", 'pt'],
    ['¿Eh? So, yes, I use I build a PDF translator pipeline.', 'es'],
    ['Bueno, entonces I keep the file short.', 'es'],
    ['Да, конечно.', 'other'],
  ] as const)('%s → %s', (line, language) => {
    expect(foreignLanguageOf(line, 'en')).toBe(language);
  });

  it('says another language without having to tell which (the report only says "otro idioma")', () => {
    expect(foreignLanguageOf('É, só basicamente, like the agents never write to the database.', 'en')).not.toBeNull();
  });

  it.each([
    'Eh, yes, I do. Nice to meet you too. Everything is fine in my end. Thank you.',
    'No, no. Thanks for clarifying that.',
    "I just told you. What's going on?",
    'The pros and cons, a SIM card, gmail dot com, and a todo list in Los Angeles.',
    'We ship to the EU and the algo is linear. Yo, that is all.',
    'I sent my résumé from a café.',
    'eh so basically I make most of it a a workflow not a free agent.',
    'Si.',
  ])('English, never drift: %s', (line) => {
    expect(foreignLanguageOf(line, 'en')).toBeNull();
  });

  it('a name the call carries with an accent is not drift', () => {
    expect(foreignLanguageOf('I built Gatonomía last year.', 'en')).toBe('es');
    expect(foreignLanguageOf('I built Gatonomía last year.', 'en', ['Gatonomía'])).toBeNull();
  });

  it('a word English also writes counts only next to a sure mark', () => {
    expect(readLanguage('Hola, gracias.', 'en').foreign).toBe(0);
    expect(readLanguage('¡Hola! Gracias, pero no.', 'en')).toMatchObject({ language: 'es', foreign: 3 });
  });
});

describe('lostToLanguage', () => {
  it('a line with nothing left in English is lost', () => {
    expect(lostToLanguage('É, isso.')).toBe(true);
    expect(lostToLanguage('¿Qué?')).toBe(true);
  });

  it('an answer that lost one word is not', () => {
    expect(lostToLanguage('¿Eh? So, yes, I use I build a PDF translator pipeline.')).toBe(false);
    expect(lostToLanguage("É, não, não. Thanks for clarifying that and I'm ready to start.")).toBe(false);
    expect(lostToLanguage('I keep the instructions file short.')).toBe(false);
  });

  it('what is left of a line is its English', () => {
    expect(readLanguage("É, não, não. Thanks for clarifying that and I'm ready to start.").rest).toBe("Thanks for clarifying that and I'm ready to start");
  });
});

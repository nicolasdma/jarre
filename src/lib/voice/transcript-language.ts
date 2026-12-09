/**
 * Jarre - Whether a transcribed line came back in another language than the
 * one the call is held in.
 *
 * The Live API's input transcription detects the language by itself unless it
 * is told one (live-language.ts), and for a Spanish speaker answering in
 * English it drifts: "Eh, no, no" came back as "É, não, não", "What?" as
 * "¿Qué?", a whole answer as "É, isso." (production session 9a4af344,
 * 2026-12-09). A line like that is the recognizer's, not the learner's: the
 * interview report never scores it (src/lib/interview/call-reading.ts) and
 * the call says so while it happens.
 *
 * A cheap test on the text, no model: marks that English does not write
 * (¿ ¡ ñ ã õ ç and accented vowels, outside the names the caller knows and a
 * few loanwords), function words of Spanish and Portuguese that are not
 * English words, and other scripts. Words that are also English ("no", "me",
 * "con", "sim", "a") are left out on purpose: a false alarm on an English
 * answer costs more than a missed drift.
 */

export type CallLanguage = 'en';
export type ForeignLanguage = 'es' | 'pt' | 'other';

const OTHER_SCRIPTS = /[Ͱ-ϿЀ-ӿ֐-׿؀-ۿऀ-ॿ฀-๿぀-ヿ一-鿿가-힯]/u;
const NON_ENGLISH_LETTERS = /[áéíóúüñãõçâêôàèìòù]/u;
const PORTUGUESE_LETTERS = /[ãõçâêô]/u;
/** English writes these with their accents. */
const LOANWORDS = new Set(['café', 'résumé', 'resumé', 'cliché', 'fiancé', 'fiancée', 'déjà', 'voilà', 'jalapeño', 'piñata', 'señor', 'touché', 'sauté', 'à']);

const SPANISH_WORDS = new Set([
  'que', 'pero', 'porque', 'como', 'esta', 'estoy', 'esto', 'eso', 'bueno', 'entonces', 'tambien', 'gracias', 'hola', 'nada', 'muy', 'yo', 'usted',
  'los', 'las', 'del', 'pues', 'claro', 'vale', 'dale', 'ahora', 'aqui', 'hacer', 'tengo', 'puedo', 'cuando', 'donde', 'todo', 'si', 'creo', 'digo',
  'bien', 'algo', 'mismo', 'cosa', 'cosas', 'hace', 'tiene', 'vamos', 'listo', 'perdon', 'disculpa',
]);
const PORTUGUESE_WORDS = new Set([
  'isso', 'nao', 'voce', 'obrigado', 'obrigada', 'entao', 'tambem', 'uma', 'muito', 'eu', 'isto', 'agora', 'tudo', 'ne', 'ta', 'voces', 'esse', 'essa',
  'aquilo', 'porque', 'mesmo', 'coisa', 'tenho', 'posso', 'quando', 'onde', 'desculpa', 'certo',
]);
/** Words of the lists above that English also writes: they count only next to another mark. */
const ALSO_ENGLISH = new Set(['como', 'si', 'vale', 'todo', 'ta', 'ne', 'uma', 'esta', 'hace', 'del', 'dale', 'bueno', 'nada', 'gracias', 'hola', 'yo', 'los', 'las', 'algo', 'eu', 'certo', 'claro']);

function fold(word: string): string {
  return word.normalize('NFD').replace(/\p{M}+/gu, '');
}

export interface LanguageRead {
  /** Words of the line (letters and digits). */
  words: number;
  /** Words written in another language than the call's. */
  foreign: number;
  /** The language those words look like, or null when there are none. */
  language: ForeignLanguage | null;
  /** The line without its foreign words and marks: what is left of it in the call's language. */
  rest: string;
}

/**
 * Read one transcribed line. `names`: proper names the call carries (a
 * project spelled with an accent is not drift).
 */
export function readLanguage(text: string, expected: CallLanguage = 'en', names: readonly string[] = []): LanguageRead {
  void expected; // One call language today; the parameter keeps the callers honest about which.
  const line = text;
  const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
  // The words of the call's names: said in an answer, they are the call's language.
  const nameWords = new Set(names.flatMap((n) => n.toLowerCase().match(WORD) ?? []));
  const tokens = line.match(WORD) ?? [];
  const marks = /[¿¡]/u.test(line);
  let spanish = marks ? 1 : 0;
  let portuguese = 0;
  let other = 0;
  const flags = tokens.map((token) => {
    const lower = token.toLowerCase();
    if (nameWords.has(lower)) return 'no';
    if (OTHER_SCRIPTS.test(lower)) {
      other += 1;
      return 'sure';
    }
    if (NON_ENGLISH_LETTERS.test(lower) && !LOANWORDS.has(lower)) {
      if (PORTUGUESE_LETTERS.test(lower) || lower === 'é') portuguese += 1;
      else spanish += 1;
      return 'sure';
    }
    // Capitals only is an acronym ("EU", "LOS"), never a function word.
    if (token.length >= 2 && token === token.toUpperCase() && /\p{Lu}/u.test(token)) return 'no';
    const folded = fold(lower);
    const es = SPANISH_WORDS.has(folded);
    const pt = PORTUGUESE_WORDS.has(folded);
    if (!es && !pt) return 'no';
    if (ALSO_ENGLISH.has(folded)) return pt && !es ? 'weak-pt' : 'weak-es';
    if (pt && !es) portuguese += 1;
    else spanish += 1;
    return 'sure';
  });
  // A word English also writes is foreign only in a line that has a sure mark of its own.
  const anySure = marks || flags.includes('sure');
  const isForeign = flags.map((f) => f === 'sure' || (anySure && f.startsWith('weak')));
  flags.forEach((f, i) => {
    if (!isForeign[i] || f === 'sure') return;
    if (f === 'weak-pt') portuguese += 1;
    else spanish += 1;
  });
  const foreign = isForeign.filter(Boolean).length;
  const language: ForeignLanguage | null = !anySure ? null : other > 0 ? 'other' : portuguese > spanish ? 'pt' : 'es';
  const rest = tokens.filter((_, i) => !isForeign[i]).join(' ');
  return { words: tokens.length, foreign: anySure ? Math.max(foreign, marks ? 1 : 0) : 0, language, rest };
}

/** The other language a line came back in, or null when it reads as the call's. */
export function foreignLanguageOf(text: string, expected: CallLanguage = 'en', names: readonly string[] = []): ForeignLanguage | null {
  return readLanguage(text, expected, names).language;
}

/**
 * Whether the line was lost to the other language: nothing, or next to
 * nothing, of it is left in the call's (the whole of "É, isso."; not
 * "¿Eh? So, yes, I built a pipeline…", which lost one word).
 */
export function lostToLanguage(text: string, expected: CallLanguage = 'en', names: readonly string[] = []): boolean {
  const read = readLanguage(text, expected, names);
  return read.language !== null && read.foreign * 2 >= read.words;
}

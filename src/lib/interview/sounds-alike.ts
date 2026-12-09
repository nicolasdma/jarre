/**
 * Does what a speech recognizer wrote sound like what the speaker meant?
 *
 * The report's reading step proposes repairs of the transcript (a project name
 * heard as a common word, "Vanguard" for "the guard"); code accepts one only when the two sound
 * alike (src/lib/interview/call-reading.ts). This is that test: a phonetic key
 * that folds the confusions of an English recognizer listening to a Spanish
 * speaker, and an edit distance on the keys.
 *
 * The key: accents and case out; "ph" → f, "th" → a sound that matches both
 * the b/v and the d/t class ("the guard" heard as "Vanguard", "the" said as
 * "de"); b/v/p one class, d/t one, k/g/c/q one, s/z/c-before-e-or-i one, f
 * alone; h silent; every vowel (and y between consonants) one symbol, runs
 * collapsed; doubled letters collapsed; spaces out. A substitution inside a
 * class is free. Two strings sound alike when the distance is at most
 * `SOUNDS_ALIKE_MAX` of the longer key.
 *
 * Pairs that fixed the threshold, from the session that failed on 2026-12-08
 * (`__tests__/sounds-alike.test.ts`, with the project names anonymized):
 * Ingest/Inngest, Vanguard/"the guard", "community code"/"committed code" and
 * two project names heard as common words pass; Temporal/Inngest,
 * Postgres/pgvector, Gmail/HIPAA fail. Sounding alike is not enough to
 * repair: call-reading.ts also refuses a swap that could change what was said.
 *
 * Pure module.
 */

/** Largest distance, as a share of the longer key, that still sounds alike. */
export const SOUNDS_ALIKE_MAX = 0.3;

const VOWEL = 'a';
/** "th": matches the b/v class and the d/t class. */
const TH = 'D';

function letterClass(ch: string, next: string): string {
  switch (ch) {
    case 'b':
    case 'v':
    case 'p':
    case 'w':
      return 'b';
    case 'd':
    case 't':
      return 't';
    case 'k':
    case 'g':
    case 'q':
    case 'j':
      return 'k';
    case 'c':
      return next === 'e' || next === 'i' || next === 'y' ? 's' : 'k';
    case 's':
    case 'z':
      return 's';
    case 'x':
      return 'ks';
    case 'h':
      return '';
    case 'a':
    case 'e':
    case 'i':
    case 'o':
    case 'u':
    case 'y':
      return VOWEL;
    default:
      return ch;
  }
}

/** The phonetic key of a word or phrase. */
export function phoneticKey(text: string): string {
  const plain = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  let out = '';
  for (let i = 0; i < plain.length; i++) {
    const ch = plain[i];
    const next = plain[i + 1] ?? '';
    let sound: string;
    if (ch === 'p' && next === 'h') {
      sound = 'f';
      i++;
    } else if (ch === 't' && next === 'h') {
      sound = TH;
      i++;
    } else {
      sound = letterClass(ch, next);
    }
    for (const s of sound) if (out[out.length - 1] !== s) out += s;
  }
  return out;
}

function same(a: string, b: string): boolean {
  if (a === b) return true;
  if (a === TH) return b === 'b' || b === 't';
  if (b === TH) return a === 'b' || a === 't';
  return false;
}

/** Edit distance on two keys, a substitution inside a class free. */
function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (same(a[i - 1], b[j - 1]) ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/** How far the two sound, 0 (the same) to 1. */
export function soundDistance(heard: string, meant: string): number {
  const a = phoneticKey(heard);
  const b = phoneticKey(meant);
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 1;
  return distance(a, b) / longest;
}

export function soundsAlike(heard: string, meant: string): boolean {
  return soundDistance(heard, meant) <= SOUNDS_ALIKE_MAX;
}

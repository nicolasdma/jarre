/**
 * Where the problem is written during a coding mock. Real rounds differ: most
 * platforms show the statement in a panel beside the editor, some interviewers
 * paste it as a comment at the top of a shared pad, and some only say it.
 * The candidate picks which one to practise; the interviewer is told the same
 * thing (mock-session.ts), so it never says "it is on your screen" when it is not.
 */

import type { CodeLanguage } from './languages';
import type { CodingProblem } from './format';
import { starterFor } from './starters';

export type StatementPlace = 'panel' | 'comment' | 'spoken';

export const DEFAULT_STATEMENT_PLACE: StatementPlace = 'panel';

export const STATEMENT_PLACES: readonly { id: StatementPlace; label: string; blurb: string }[] = [
  { id: 'panel', label: 'En un panel', blurb: 'El enunciado y los ejemplos al lado del editor.' },
  { id: 'comment', label: 'Comentario en el editor', blurb: 'Pegado arriba del código, como en un pad compartido.' },
  { id: 'spoken', label: 'Solo dicho', blurb: 'No está escrito: lo dice el entrevistador y nada más.' },
];

export function isStatementPlace(value: unknown): value is StatementPlace {
  return STATEMENT_PLACES.some((p) => p.id === value);
}

/** What the interviewer is told about where the candidate can read the problem. */
export function statementPlaceNote(place: StatementPlace): string {
  switch (place) {
    case 'panel':
      return 'The statement and its examples are written on their screen, in a panel beside the editor: mention that it is on their screen too.';
    case 'comment':
      return 'The statement and its first example are written on their screen, as a comment at the top of the editor: mention that it is at the top of their editor too.';
    case 'spoken':
      return 'The problem is NOT written anywhere on their screen: they only have what you say. Say it slowly and completely, give the numbers of the example one at a time, never say that it is on their screen, and repeat any part they ask for.';
  }
}

function commentMark(language: CodeLanguage): string {
  return language === 'python' ? '#' : '//';
}

/** The statement and its first example as comment lines of `language`, wrapped under 88 columns. */
export function statementComment(problem: Pick<CodingProblem, 'statement' | 'examples'>, language: CodeLanguage): string {
  const mark = commentMark(language);
  const lines: string[] = [];
  for (const paragraph of problem.statement.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && (line + ' ' + word).length > 84) {
        lines.push(line);
        line = word;
      } else {
        line = line ? line + ' ' + word : word;
      }
    }
    lines.push(line);
  }
  const first = problem.examples[0];
  if (first) {
    lines.push('');
    lines.push(`Example: ${first.input} -> ${first.output}`);
  }
  return lines.map((l) => (l ? `${mark} ${l}` : mark)).join('\n');
}

/**
 * The editor's first content for a mock: the language's starter, with the
 * statement pasted above it when the candidate practises that form. Null when
 * the problem has no starter in that language (as `starterFor`).
 */
export function mockStarter(
  problem: Pick<CodingProblem, 'starter' | 'starters' | 'statement' | 'examples'>,
  language: CodeLanguage,
  place: StatementPlace,
): string | null {
  const starter = starterFor(problem, language);
  if (starter === null || place !== 'comment') return starter;
  return `${statementComment(problem, language)}\n\n${starter}`;
}

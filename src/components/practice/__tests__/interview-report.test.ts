/**
 * What the written closing shows for a question whose answer the recognizer
 * lost, and for lines that came back in another language (the call of
 * 2026-12-09, src/lib/interview/__tests__/report-lost-answer.test.ts).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InterviewReportSchema, type InterviewReport as Report } from '@/lib/interview/report';
import { InterviewReport } from '../interview-report';

const base: Report = InterviewReportSchema.parse({
  summary: 'Resumen.',
  total: 3,
  max: 3,
  questions: [{ turn: 6, question: 'What rules do you maintain?', score: 3, good: 'Bien.', missing: [], could_add: [], order_problem: null, better: '' }],
  claims: [],
  unverified: [],
  to_check: [],
  must_know: [],
  terms: [],
  language: [],
  practice: [],
  unconfirmed: [],
});

const render = (report: Report) =>
  renderToStaticMarkup(createElement(InterviewReport, { report, error: null, onRetry: () => {}, drillTitles: new Map(), onPracticeDrill: () => {} }));

describe('InterviewReport', () => {
  it('lists a lost answer in its place, with no score and no missing points', () => {
    const html = render({
      ...base,
      unheard: [{ turn: 4, question: 'Could you walk me through your workflow?', heard: 'É, isso.', asked: 2, other_language: true }],
      other_language_lines: 3,
    });
    expect(html).toContain('No se escuchó tu respuesta.');
    expect(html).toContain('El reconocedor la escribió en otro idioma y la perdió (quedó “É, isso.”), y te la preguntó 2 veces. No cuenta en el puntaje');
    expect(html).toContain('Parte de lo que dijiste se transcribió en otro idioma: el reconocedor pudo perder esas respuestas.');
    expect(html).toContain('Cierre de la entrevista · 3/3');
    // In the order of the call: turn 4 before turn 6.
    expect(html.indexOf('walk me through your workflow')).toBeLessThan(html.indexOf('What rules do you maintain?'));
    const lost = html.slice(html.indexOf('walk me through your workflow'), html.indexOf('What rules do you maintain?'));
    expect(lost).not.toMatch(/0\/3|Faltó|Mejor así/);
  });

  it('says nothing of it when everything was heard', () => {
    const html = render(base);
    expect(html).not.toMatch(/No se escuchó|otro idioma|Sin puntaje/);
  });
});

'use client';

/**
 * The written closing of an interview mock (POST /api/interview/report, through
 * useInterviewClosing), the only feedback of the mock: the interviewer never
 * evaluates on the call. On top the summary and the total over the questions
 * that were scored (small talk, logistics and statements never are); then, per
 * question, what was right, the essential points missing, what would add, and
 * how to say it better; then the claims a fact, a gap, the key or the lesson
 * contradicts, the own-experience claims nothing backs, the technical claims
 * that look wrong but nothing in the lesson settles, what was not known by heart, the
 * names the recognizer misheard (never scored), recurring English errors and
 * three drills to practice next. A question whose answer the recognizer lost
 * is listed in its place as "No se escuchó tu respuesta", with no score and
 * no missing points; and one line on top says when part of what was said came
 * back in another language.
 */

import { cn } from '@/lib/utils';
import type { InterviewReport as Report } from '@/lib/interview/report';

interface InterviewReportProps {
  report: Report | null;
  error: string | null;
  onRetry: () => void;
  /** Drill titles by slug, for the practice links. */
  drillTitles: Map<string, string>;
  onPracticeDrill: (slug: string) => void;
}

const SCORE_LABEL = ['Mal', 'Flojo', 'Incompleto', 'Completo'];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-tertiary">{title}</h3>
      {children}
    </section>
  );
}

export function InterviewReport({ report, error, onRetry, drillTitles, onPracticeDrill }: InterviewReportProps) {
  if (error) {
    return (
      <div className="space-y-2 border border-j-border p-4" data-testid="interview-report">
        <p className="text-sm text-red-600">{error}</p>
        <button type="button" onClick={onRetry} className="min-h-[44px] font-mono text-[11px] uppercase tracking-[0.15em] text-j-accent">
          Reintentar
        </button>
      </div>
    );
  }
  if (!report) {
    return (
      <p className="border border-j-border p-4 text-sm text-j-text-secondary" aria-live="polite" data-testid="interview-report">
        Armando el cierre de la entrevista…
      </p>
    );
  }

  // In the order of the call: the scored questions and, in their place, the ones whose answer was not heard.
  const rows = [
    ...report.questions.map((entry) => ({ kind: 'scored' as const, turn: entry.turn, entry })),
    ...(report.unheard ?? []).map((entry) => ({ kind: 'unheard' as const, turn: entry.turn, entry })),
  ].sort((a, b) => a.turn - b.turn);

  return (
    <div className="space-y-6 border border-j-border p-4" data-testid="interview-report">
      <div className="space-y-1">
        <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-tertiary">
          Cierre de la entrevista{report.max ? ` · ${report.total}/${report.max}` : ''}
        </p>
        {report.other_language_lines > 0 && (
          <p className="text-sm text-j-text-secondary" data-testid="interview-report-other-language">
            Parte de lo que dijiste se transcribió en otro idioma: el reconocedor pudo perder esas respuestas.
          </p>
        )}
        {report.summary && <p className="text-sm leading-relaxed text-j-text">{report.summary}</p>}
      </div>

      {rows.length > 0 && (
        <Section title="Pregunta por pregunta">
          <ol className="space-y-4">
            {rows.map((row, i) => {
              if (row.kind === 'unheard') {
                const u = row.entry;
                return (
                  <li key={i} className="space-y-1 text-sm" data-testid="interview-report-unheard">
                    <p>
                      <span className="mr-2 inline-block min-w-[84px] font-mono text-[10px] uppercase tracking-[0.12em] text-j-text-tertiary">Sin puntaje</span>
                      <span className="font-medium text-j-text">{u.question}</span>
                    </p>
                    <p className="text-j-text">No se escuchó tu respuesta.</p>
                    <p className="text-xs text-j-text-tertiary">
                      {u.other_language ? 'El reconocedor la escribió en otro idioma y la perdió' : 'El reconocedor no la tomó'}
                      {u.heard ? ` (quedó “${u.heard}”)` : ''}
                      {u.asked > 1 ? `, y te la preguntó ${u.asked} veces` : ''}. No cuenta en el puntaje: si te pasa en la llamada, decila de nuevo, más despacio.
                    </p>
                  </li>
                );
              }
              const q = row.entry;
              return (
                <li key={i} className="space-y-1 text-sm">
                  <p>
                    <span
                      className={cn(
                        'mr-2 inline-block min-w-[84px] font-mono text-[10px] uppercase tracking-[0.12em]',
                        q.score >= 3 ? 'text-j-accent' : q.score === 2 ? 'text-j-text-secondary' : 'text-red-600',
                      )}
                    >
                      {q.score}/3 {SCORE_LABEL[q.score]}
                    </span>
                    <span className="font-medium text-j-text">{q.question}</span>
                  </p>
                  {q.good && (
                    <p className="text-j-text-secondary">
                      <span className="mr-1 font-mono text-[10px] uppercase tracking-[0.12em] text-j-text-tertiary">Bien</span>
                      {q.good}
                    </p>
                  )}
                  {q.missing.length > 0 && (
                    <p className="text-j-text-secondary">
                      <span className="mr-1 font-mono text-[10px] uppercase tracking-[0.12em] text-j-text-tertiary">Faltó</span>
                      {q.missing.join(' · ')}
                    </p>
                  )}
                  {q.order_problem && (
                    <p className="text-j-text-secondary">
                      <span className="mr-1 font-mono text-[10px] uppercase tracking-[0.12em] text-j-text-tertiary">Orden</span>
                      {q.order_problem}
                    </p>
                  )}
                  {q.could_add.length > 0 && (
                    <p className="text-xs text-j-text-tertiary">
                      <span className="mr-1 font-mono text-[10px] uppercase tracking-[0.12em]">Para sumar</span>
                      {q.could_add.join(' · ')}
                    </p>
                  )}
                  {q.better && (
                    <p className="border-l-2 border-j-accent pl-2 text-j-text">
                      <span className="mr-1 font-mono text-[10px] uppercase tracking-[0.12em] text-j-text-tertiary">Mejor así</span>
                      {q.better}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </Section>
      )}

      {report.practice.length > 0 && (
        <Section title="Practicá ahora">
          <ul className="space-y-2">
            {report.practice.map((p) => (
              <li key={p.drill}>
                <button
                  type="button"
                  onClick={() => onPracticeDrill(p.drill)}
                  className="min-h-[44px] w-full border border-j-accent px-3 py-2 text-left hover:bg-j-accent/10"
                >
                  <span className="block text-sm font-medium text-j-text">{drillTitles.get(p.drill) ?? p.drill} →</span>
                  {p.why && <span className="block text-xs text-j-text-secondary">{p.why}</span>}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {report.claims.length > 0 && (
        <Section title="Conceptos a corregir">
          <ul className="space-y-2 text-sm">
            {report.claims.map((c, i) => (
              <li key={i}>
                <span className="text-j-text-secondary line-through decoration-j-text-tertiary">{c.said}</span>
                <span className="block text-j-text">{c.right}</span>
                {c.verdict === 'overclaim' && <span className="block text-xs text-j-text-tertiary">Va más lejos de lo que hiciste</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {report.unverified.length > 0 && (
        <Section title="No lo pude verificar">
          <p className="text-xs text-j-text-tertiary">Nada de lo que la lección sabe de vos lo respalda ni lo contradice: asegurate de poder sostenerlo con un caso.</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-j-text-secondary">
            {report.unverified.map((u, i) => (
              <li key={i}>{u.said}</li>
            ))}
          </ul>
        </Section>
      )}

      {report.to_check.length > 0 && (
        <Section title="Revisá esto">
          <p className="text-xs text-j-text-tertiary">Afirmaciones técnicas que parecen equivocadas pero que la lección no alcanza a confirmar. No bajan el puntaje.</p>
          <ul className="space-y-2 text-sm">
            {report.to_check.map((c, i) => (
              <li key={i}>
                <span className="text-j-text-secondary">{c.said}</span>
                {c.right && <span className="block text-j-text">{c.right}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {report.unconfirmed.length > 0 && (
        <Section title="Esperaba que confirmaras">
          <ul className="list-disc space-y-1 pl-5 text-sm text-j-text-secondary">
            {report.unconfirmed.map((u) => (
              <li key={u.turn}>{u.said}</li>
            ))}
          </ul>
        </Section>
      )}

      {report.must_know.some((m) => m.missing.length > 0) && (
        <Section title="Lo que tenés que saber de memoria">
          {report.must_know
            .filter((m) => m.missing.length > 0)
            .map((m, i) => (
              <div key={i} className="text-sm">
                <p className="text-j-text">{m.topic}: te faltó</p>
                <ul className="list-disc pl-5 text-j-text-secondary">
                  {m.missing.map((x, j) => (
                    <li key={j}>{x}</li>
                  ))}
                </ul>
              </div>
            ))}
        </Section>
      )}

      {(report.terms.length > 0 || report.language.length > 0) && (
        <Section title="Inglés">
          <ul className="space-y-1 text-sm">
            {report.terms.map((t, i) => (
              <li key={`t${i}`} className="text-j-text">
                {t.say ? (
                  <>
                    Decí claro <strong>{t.say}</strong> <span className="text-j-text-secondary">(se escuchó “{t.heard}”)</span>
                  </>
                ) : (
                  <>
                    No se entendió <span className="text-j-text-secondary">“{t.heard}”</span>
                  </>
                )}
              </li>
            ))}
            {report.language.map((l, i) => (
              <li key={`l${i}`} className="text-j-text">
                <span className="text-j-text-secondary">“{l.said}”</span> → {l.say}
                {l.times > 1 && <span className="text-j-text-tertiary"> · {l.times} veces</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

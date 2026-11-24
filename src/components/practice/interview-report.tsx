'use client';

/**
 * The written closing of an interview mock (POST /api/interview/report), the
 * only feedback of the mock: the interviewer never evaluates on the call. On
 * top a short summary; then, per question, what was right, what was missing
 * against the key points and how to say it better; then the misconceptions,
 * what was not known by heart, key terms that came out wrong, recurring
 * English errors and three drills to practice next.
 */

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import type { InterviewReport as Report, ReportTranscriptLine } from '@/lib/interview/report';

interface InterviewReportProps {
  resourceId: string;
  personaId: string;
  depth: number;
  /** The interview style (INTERVIEW_STYLES); the report reads its own setup from it. */
  style: string;
  transcript: ReportTranscriptLine[];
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

export function InterviewReport({ resourceId, personaId, depth, style, transcript, drillTitles, onPracticeDrill }: InterviewReportProps) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetch('/api/interview/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Only role and text: the report route takes nothing else per line.
      body: JSON.stringify({ resourceId, personaId, depth, style, transcript: transcript.map(({ role, text }) => ({ role, text })) }),
    })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'No se pudo armar el reporte');
        if (!cancelled) setReport(data.report as Report);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
    // The transcript is final once the interview is done; re-run only on retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  if (error) {
    return (
      <div className="space-y-2 border border-j-border p-4" data-testid="interview-report">
        <p className="text-sm text-red-600">{error}</p>
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-[44px] font-mono text-[11px] uppercase tracking-[0.15em] text-j-accent">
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

  const total = report.questions.length ? report.questions.reduce((a, q) => a + q.score, 0) : 0;
  const max = report.questions.length * 3;

  return (
    <div className="space-y-6 border border-j-border p-4" data-testid="interview-report">
      <div className="space-y-1">
        <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-tertiary">
          Cierre de la entrevista{max ? ` · ${total}/${max}` : ''}
        </p>
        {report.summary && <p className="text-sm leading-relaxed text-j-text">{report.summary}</p>}
      </div>

      {report.questions.length > 0 && (
        <Section title="Pregunta por pregunta">
          <ol className="space-y-4">
            {report.questions.map((q, i) => (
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
                {q.better && (
                  <p className="border-l-2 border-j-accent pl-2 text-j-text">
                    <span className="mr-1 font-mono text-[10px] uppercase tracking-[0.12em] text-j-text-tertiary">Mejor así</span>
                    {q.better}
                  </p>
                )}
              </li>
            ))}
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

      {report.misconceptions.length > 0 && (
        <Section title="Conceptos a corregir">
          <ul className="space-y-2 text-sm">
            {report.misconceptions.map((m, i) => (
              <li key={i}>
                <span className="text-j-text-secondary line-through decoration-j-text-tertiary">{m.said}</span>
                <span className="block text-j-text">{m.right}</span>
              </li>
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
                Decí claro <strong>{t.say}</strong> <span className="text-j-text-secondary">(se escuchó “{t.heard}”)</span>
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

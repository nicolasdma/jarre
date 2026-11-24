'use client';

/**
 * After a real-call interview mock: what each interviewer turn was (POST
 * /api/interview/turn-notes) and a button that downloads the call as JSON
 * (the turn notes with their times and the whole transcript;
 * src/lib/interview/turn-notes.ts). The download works also when the labels
 * fail: the file then says why and keeps the timed transcript.
 */

import { useEffect, useState } from 'react';
import type { InterviewSetup } from '@/lib/interview/personas';
import {
  buildTurnNotesExport,
  turnNotesFileName,
  type TimedTranscriptLine,
  type TurnKind,
  type TurnNote,
} from '@/lib/interview/turn-notes';

interface InterviewTurnNotesProps {
  resourceId: string;
  resourceTitle: string;
  sessionId: string | null;
  setup: InterviewSetup;
  transcript: TimedTranscriptLine[];
}

const KIND_LABEL: Record<TurnKind, string> = {
  question: 'Pregunta',
  statement_expects_confirmation: 'Afirma y espera un sí',
  statement_informs: 'Informa',
  small_talk: 'Charla',
  logistics: 'Logística',
  closing: 'Cierre',
};

export function InterviewTurnNotes({ resourceId, resourceTitle, sessionId, setup, transcript }: InterviewTurnNotesProps) {
  const [notes, setNotes] = useState<TurnNote[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetch('/api/interview/turn-notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resourceId, personaId: setup.persona.id, depth: setup.depth, style: setup.style, transcript }),
    })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'No se pudieron etiquetar los turnos');
        if (!cancelled) setNotes(data.notes as TurnNote[]);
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

  const download = () => {
    const file = buildTurnNotesExport({
      setup,
      lesson: { id: resourceId, title: resourceTitle },
      sessionId,
      transcript,
      notes,
      labelsError: error,
    });
    const blob = new Blob([`${JSON.stringify(file, null, 2)}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = turnNotesFileName(resourceId, setup.persona.id, transcript);
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3 border border-j-border p-4" data-testid="interview-turn-notes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-tertiary">
          Turnos del entrevistador{notes ? ` · ${notes.length}` : ''}
        </p>
        <button
          type="button"
          onClick={download}
          className="min-h-[44px] border border-j-accent px-3 font-mono text-[11px] uppercase tracking-[0.15em] text-j-accent hover:bg-j-accent/10"
        >
          Descargar JSON
        </button>
      </div>
      {error ? (
        <div className="space-y-1 text-sm">
          <p className="text-red-600">{error}. El JSON igual trae la transcripción con sus horas.</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-[44px] font-mono text-[11px] uppercase tracking-[0.15em] text-j-accent">
            Reintentar
          </button>
        </div>
      ) : !notes ? (
        <p className="text-sm text-j-text-secondary" aria-live="polite">Etiquetando cada turno…</p>
      ) : (
        <ol className="max-h-[40vh] space-y-2 overflow-y-auto text-sm">
          {notes.map((n) => (
            <li key={n.turn} className="space-y-0.5">
              <p>
                <span className="mr-2 inline-block min-w-[150px] font-mono text-[10px] uppercase tracking-[0.12em] text-j-text-tertiary">
                  {n.kind ? KIND_LABEL[n.kind] : 'Sin etiqueta'}
                </span>
                <span className="text-j-text">{n.topic}</span>
                {n.asks_for && <span className="text-j-text-secondary"> · pide: {n.asks_for}</span>}
              </p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

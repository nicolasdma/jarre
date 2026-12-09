'use client';

/**
 * After a real-call interview mock: what each interviewer turn was (the
 * reading of the call that the report makes, so the labels arrive with it:
 * useInterviewClosing) and a button that downloads the call as JSON (the turn
 * notes with their times and the whole transcript;
 * src/lib/interview/turn-notes.ts). The download works also when the labels
 * fail or there is no report: the file then says why and keeps the timed
 * transcript.
 */

import type { InterviewSetup } from '@/lib/interview/personas';
import type { TimedTranscriptLine, TurnKind } from '@/lib/interview/call-reading';
import { buildTurnNotesExport, turnNotesFileName, type TurnNote } from '@/lib/interview/turn-notes';

interface InterviewTurnNotesProps {
  resourceId: string;
  resourceTitle: string;
  sessionId: string | null;
  setup: InterviewSetup;
  transcript: readonly TimedTranscriptLine[];
  /** Null while the reading runs, or when there is none (`error` says why). */
  notes: TurnNote[] | null;
  error: string | null;
  /** Null when no reading is coming (a call without answers has no report). */
  onRetry: (() => void) | null;
}

const KIND_LABEL: Record<TurnKind, string> = {
  question: 'Pregunta',
  statement_expects_confirmation: 'Afirma y espera un sí',
  statement_informs: 'Informa',
  small_talk: 'Charla',
  logistics: 'Logística',
  closing: 'Cierre',
};

export function InterviewTurnNotes({ resourceId, resourceTitle, sessionId, setup, transcript, notes, error, onRetry }: InterviewTurnNotesProps) {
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
          {onRetry && (
            <button type="button" onClick={onRetry} className="min-h-[44px] font-mono text-[11px] uppercase tracking-[0.15em] text-j-accent">
              Reintentar
            </button>
          )}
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

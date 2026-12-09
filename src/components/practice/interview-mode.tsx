'use client';

/**
 * Interview mock: a voice session where the tutor plays an interviewer from
 * the lesson (style + persona + depth). In the guided style it asks one
 * question at a time in English,
 * like a real call: no feedback during it. When the interview ends (the
 * interviewer closes it, or Terminar), the written closing appears
 * (InterviewReport): per question what was right, what was missing and how to
 * say it better.
 *
 * The real-call style runs the call as a real one, from the job alone, and
 * after it the interviewer's turns are labeled (by the same reading of the call
 * that makes the report) and downloadable as JSON (InterviewTurnNotes).
 *
 * Styles and personas are data (src/lib/interview/personas.ts + the lesson's
 * `interview` block); the prompt is buildInterviewSession.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useUnifiedVoiceSession } from '@/components/voice/use-unified-voice-session';
import { useVoiceOrbLevels } from '@/components/ai-orb';
import { StageCaption, StageEndButton, StageLabel, StageNote, StageStatus, VoiceStage } from '@/components/voice/voice-stage';
import {
  availableInterviewStyles,
  BRIEFING_DEPTHS,
  INTERVIEW_DEPTHS,
  INTERVIEW_STYLES,
  resolveInterviewSetup,
  type InterviewDepth,
  type InterviewStyle,
} from '@/lib/interview/personas';
import { hasAnswers } from '@/lib/interview/report';
import { lostToLanguage } from '@/lib/voice/transcript-language';
import type { TutorLesson } from '@/lib/llm/voice-tutor-session';
import { InterviewReport } from './interview-report';
import { InterviewTurnNotes } from './interview-turn-notes';
import { useInterviewClosing } from './use-interview-closing';
import { countAnswers, interviewEarlyCloseNote } from '@/lib/interview/early-close';
import { AGENDA_VERSION, agendaConfig, moveDiag, planMove, type PlannedMove } from '@/lib/interview/agenda';

interface InterviewModeProps {
  resourceId: string;
  resourceTitle: string;
  lesson: TutorLesson;
  /** `resources.interview` as stored; null or invalid → default personas. */
  interviewConfig: unknown;
  /** Open a drill the report suggests. */
  onPracticeDrill: (slug: string) => void;
}

const DEPTHS: InterviewDepth[] = [1, 2, 3];

const TUTOR_STATE_LABEL: Record<string, string> = {
  idle: '',
  listening: 'Te escucha: respondé en inglés, tomate tu tiempo',
  thinking: 'Pensando…',
  speaking: 'Hablando…',
};

export function InterviewMode({ resourceId, resourceTitle, lesson, interviewConfig, onPracticeDrill }: InterviewModeProps) {
  const initial = useMemo(() => resolveInterviewSetup(interviewConfig), [interviewConfig]);
  const [personaId, setPersonaId] = useState(initial.persona.id);
  const [depth, setDepth] = useState<InterviewDepth>(initial.depth);
  const [style, setStyle] = useState<InterviewStyle>(initial.style);
  const setup = useMemo(
    () => resolveInterviewSetup(interviewConfig, { personaId, depth, style }),
    [interviewConfig, personaId, depth, style],
  );
  const realCall = setup.style === 'real-call';
  // A discussion of the company's document: like the real call, it never sees the prepared answers.
  const briefing = setup.style === 'briefing';
  const freeCall = realCall || briefing;
  const styleIds = useMemo(() => availableInterviewStyles(interviewConfig), [interviewConfig]);
  const interview = useMemo(() => ({ lesson, setup }), [lesson, setup]);
  const presentation = setup.mode === 'presentation';

  // The guided interview runs on an agenda (src/lib/interview/agenda.ts): the page counts what the
  // voice model cannot count and tells it which kind of question comes next. The real call, the
  // briefing discussion and the presentation do not have one yet.
  const agenda = useMemo(() => (presentation || freeCall ? null : agendaConfig(setup)), [presentation, freeCall, setup]);
  const plannedRef = useRef<PlannedMove[]>([]);
  const [interviewerTurns, setInterviewerTurns] = useState(0);
  const onModelTurnComplete = useCallback(() => setInterviewerTurns((n) => n + 1), []);

  // What was chosen for this call, kept with the session's diagnostics (voice_sessions.client_diag).
  const diagFacts = useMemo(
    () => ({ persona: setup.persona.id, style: setup.style, depth: setup.depth, interviewMode: setup.mode, ...(agenda ? { agenda: AGENDA_VERSION } : {}) }),
    [setup.persona.id, setup.style, setup.depth, setup.mode, agenda],
  );

  const session = useUnifiedVoiceSession({
    mode: 'interview',
    diagFacts,
    onModelTurnComplete,
    language: 'en',
    resourceId,
    resourceTitle,
    interview,
    voiceName: setup.persona.voice,
    // The interviewer's "interview complete" counts only once the depth's questions are answered or the
    // candidate asked to stop (src/lib/interview/early-close.ts); Terminar always ends it.
    endGate: ({ lastLearnerText }) => {
      if (presentation) return null;
      const answers = countAnswers(transcriptRef.current);
      const questions = INTERVIEW_DEPTHS[setup.depth].questions;
      const note = interviewEarlyCloseNote({ answers, questions, lastCandidateText: lastLearnerText });
      // The refusal and its count stay on the session's timeline (`end_refused`).
      return note ? { note, diag: { answers, questions } } : null;
    },
  });
  const transcriptRef = useRef(session.transcript);
  transcriptRef.current = session.transcript;

  const drillTitles = useMemo(
    () => new Map((lesson.drills ?? []).filter((d) => d.slug).map((d) => [d.slug as string, d.title])),
    [lesson.drills],
  );
  const showReport = session.state === 'done' && hasAnswers(session.transcript);
  const showTurnNotes = freeCall && session.state === 'done' && session.transcript.some((l) => l.role === 'model' && l.text.trim());
  // One reading of the call gives the report and the turn labels.
  const closing = useInterviewClosing({
    enabled: showReport,
    resourceId,
    sessionId: session.sessionId,
    personaId: setup.persona.id,
    depth: setup.depth,
    style: setup.style,
    transcript: session.transcript,
  });

  const live = session.state === 'loading' || session.state === 'connecting' || session.state === 'active';
  const transcriptEnd = useRef<HTMLDivElement>(null);
  useEffect(() => {
    transcriptEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [session.transcript]);

  // The recognizer wrote the candidate's last line in another language (src/lib/voice/
  // transcript-language.ts): say so while the call goes on, without stopping anything.
  const lastLineLost = useMemo(() => {
    // Until the candidate's next line: the interviewer's reply comes within a second or two.
    const last = session.transcript.findLast((l) => l.role === 'user');
    return live && !!last && lostToLanguage(last.text, 'en');
  }, [live, session.transcript]);

  // The interviewer just finished a turn: its audio is still playing and the candidate has not started,
  // which is the quiet moment for the note with the next move (docs/research/2026-12-09-entrevistador-y-
  // trazabilidad.md, 3.4). Read after the render, so the transcript has the turn's last words. A note
  // is never sent late: when the candidate is already answering, planMove returns nothing.
  const { sendText, sessionId, markDiag } = session;
  useEffect(() => {
    plannedRef.current = [];
  }, [sessionId]);
  useEffect(() => {
    if (!agenda || !live || interviewerTurns === 0) return;
    const move = planMove(agenda, transcriptRef.current, plannedRef.current);
    if (!move) return;
    plannedRef.current = [...plannedRef.current, move];
    sendText(move.note, { kind: 'agenda' });
    markDiag('agenda_move', moveDiag(move));
    // Only a finished interviewer turn plans: the other values are read as they are at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interviewerTurns]);

  // Each line the recognizer lost stays on the session's timeline, once per line.
  const lostLineCount = useMemo(
    () => session.transcript.filter((l) => l.role === 'user' && lostToLanguage(l.text, 'en')).length,
    [session.transcript],
  );
  const lostMarked = useRef(0);
  useEffect(() => {
    if (!live) {
      lostMarked.current = 0;
      return;
    }
    if (lostLineCount > lostMarked.current) markDiag('lang_lost', { lines: lostLineCount });
    lostMarked.current = Math.max(lostMarked.current, lostLineCount);
  }, [live, lostLineCount, markDiag]);

  const levels = useVoiceOrbLevels(session.getPlaybackAnalyser);
  const connecting = session.state === 'loading' || session.state === 'connecting';

  return (
    <div className="space-y-6" data-testid="interview-mode">
      {live && (
        <VoiceStage
          state={connecting ? 'thinking' : session.tutorState}
          levels={levels}
          header={
            <StageLabel>
              {setup.persona.name}
            </StageLabel>
          }
        >
          <StageStatus label={connecting ? 'Conectando…' : TUTOR_STATE_LABEL[session.tutorState]} elapsed={session.elapsed} />
          <StageCaption transcript={session.transcript} userLabel={presentation ? 'Tú' : 'Vos'} modelLabel={setup.persona.name} />
          <StageEndButton onClick={() => session.stop()} label="Terminar" />
          {session.error && <StageNote tone="error">{session.error}</StageNote>}
          {!session.error && lastLineLost && (
            <StageNote>Lo último se transcribió en otro idioma: si no te entendió, repetilo más despacio.</StageNote>
          )}
        </VoiceStage>
      )}
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-j-text">{presentation ? 'Simulacro de la presentación' : 'Simulacro de entrevista'}</h1>
        <p className="text-sm text-j-text-secondary">
          {presentation
            ? 'Presentas en inglés tus diapositivas de corrido, sin interrupciones; después te hacen unas preguntas sobre el tema, como en la reunión real. Durante el simulacro no hay feedback. Al terminar (cuando cierra quien te escucha o tocas Terminar) aparece el cierre por escrito: la presentación y cada respuesta, qué estuvo bien, qué faltó y cómo decirlo mejor.'
            : briefing
              ? 'Una charla en inglés sobre el documento que te mandó la empresa: si lo leíste, si entendés el stack y los problemas que describe, y cómo trabajarías con sus reglas. No es sobre tu CV: el entrevistador ve solo el documento y su papel, no tus respuestas preparadas. Al terminar: el cierre por escrito y los turnos del entrevistador etiquetados.'
              : realCall
              ? 'Una llamada como la real, en inglés: charla, te cuentan la empresa y el puesto a veces varios minutos seguidos, mezclan preguntas con afirmaciones (algunas esperan que confirmes), hablan de proceso, beneficios, logística y plata, y te preguntan cosas que no preparaste. El entrevistador ve solo el aviso y su papel, no tus respuestas preparadas. Al terminar: el cierre por escrito y los turnos del entrevistador etiquetados, para descargar en JSON.'
              : 'Te entrevistan en inglés sobre esta lección y te tiran preguntas que no preparaste, como en una llamada real: durante la entrevista no hay feedback. Al terminar (cuando cierra el entrevistador o tocás Terminar) aparece el cierre por escrito: pregunta por pregunta, qué estuvo bien, qué faltó y cómo decirlo mejor.'}
        </p>
      </div>

      {!presentation && (
        <fieldset disabled={live} className="space-y-2 disabled:opacity-60">
          <legend className="font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-tertiary">Cómo es la llamada</legend>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Cómo es la llamada">
            {styleIds.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={id === setup.style}
                onClick={() => setStyle(id)}
                className={cn(
                  'min-h-[56px] border px-3 py-2 text-left transition-colors',
                  id === setup.style ? 'border-j-accent bg-j-accent/10' : 'border-j-border-input hover:border-j-accent',
                )}
              >
                <span className="block text-sm font-medium text-j-text">{INTERVIEW_STYLES[id].label}</span>
                <span className="block text-xs text-j-text-secondary">{INTERVIEW_STYLES[id].blurb}</span>
              </button>
            ))}
          </div>
        </fieldset>
      )}

      <fieldset disabled={live} className="space-y-2 disabled:opacity-60">
        <legend className="font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-tertiary">{presentation ? 'Quién te escucha' : 'Quién te entrevista'}</legend>
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={presentation ? 'Quién te escucha' : 'Entrevistador'}>
          {setup.personas.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={p.id === setup.persona.id}
              onClick={() => setPersonaId(p.id)}
              className={cn(
                'min-h-[56px] border px-3 py-2 text-left transition-colors',
                p.id === setup.persona.id ? 'border-j-accent bg-j-accent/10' : 'border-j-border-input hover:border-j-accent',
              )}
            >
              <span className="block text-sm font-medium text-j-text">{p.label}</span>
              <span className="block text-xs text-j-text-secondary">{p.blurb}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={live} className="space-y-2 disabled:opacity-60">
        <legend className="font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-tertiary">Profundidad</legend>
        <div className="flex gap-1" role="radiogroup" aria-label="Profundidad">
          {DEPTHS.map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={d === depth}
              onClick={() => setDepth(d)}
              className={cn(
                'min-h-[44px] flex-1 border px-2 py-1 text-left transition-colors',
                d === depth ? 'border-j-accent bg-j-accent/10' : 'border-j-border-input hover:border-j-accent',
              )}
            >
              <span className="block font-mono text-[10px] uppercase tracking-[0.12em] text-j-text">{INTERVIEW_DEPTHS[d].label}</span>
              <span className="block text-xs text-j-text-secondary">{briefing ? BRIEFING_DEPTHS[d].blurb : realCall ? INTERVIEW_DEPTHS[d].callBlurb : INTERVIEW_DEPTHS[d].blurb}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <div className="flex items-center gap-3">
        {live ? (
          <button
            type="button"
            onClick={() => session.stop()}
            className="min-h-[44px] border border-j-accent px-4 font-mono text-[11px] uppercase tracking-[0.15em] text-j-accent hover:bg-j-accent/10"
          >
            Terminar
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void session.start()}
            className="min-h-[44px] bg-j-accent px-4 font-mono text-[11px] uppercase tracking-[0.15em] text-j-text-on-accent transition-colors hover:bg-j-accent-hover"
          >
            {presentation
              ? session.state === 'done' ? 'Otro simulacro' : 'Empezar simulacro'
              : session.state === 'done' ? 'Otra entrevista' : 'Empezar entrevista'}
          </button>
        )}
        <span className="text-sm text-j-text-secondary" aria-live="polite">
          {session.state === 'loading' || session.state === 'connecting'
            ? 'Conectando…'
            : session.state === 'active'
              ? TUTOR_STATE_LABEL[session.tutorState]
              : ''}
        </span>
      </div>

      {session.error && <p className="text-sm text-red-600">{session.error}</p>}

      {showReport && (
        <InterviewReport
          report={closing.report}
          error={closing.error}
          onRetry={closing.retry}
          drillTitles={drillTitles}
          onPracticeDrill={onPracticeDrill}
        />
      )}

      {showTurnNotes && (
        <InterviewTurnNotes
          resourceId={resourceId}
          resourceTitle={resourceTitle}
          sessionId={session.sessionId}
          setup={setup}
          transcript={session.transcript}
          notes={closing.notes}
          error={showReport ? closing.error : 'Sin respuestas no hay lectura de la llamada'}
          onRetry={showReport ? closing.retry : null}
        />
      )}

      {session.transcript.length > 0 && (
        <div className="max-h-[50vh] space-y-3 overflow-y-auto border-t border-j-border pt-4" aria-label="Transcripción">
          {session.transcript.map((line, i) => (
            <p key={i} className={cn('text-sm leading-relaxed', line.role === 'user' ? 'text-j-text-secondary' : 'text-j-text')}>
              <span className="mr-2 font-mono text-[10px] uppercase tracking-[0.12em] text-j-text-tertiary">
                {line.role === 'user' ? (presentation ? 'Tú' : 'Vos') : setup.persona.name}
              </span>
              {line.text}
            </p>
          ))}
          <div ref={transcriptEnd} />
        </div>
      )}
    </div>
  );
}

'use client';

import { useEffect, useCallback, useMemo } from 'react';
import { useVoiceSession } from './use-voice-session';
import { useVoiceOrbLevels } from '@/components/ai-orb';
import { StageEndButton, StageNote, StageStatus, VoiceStage } from './voice-stage';
import type { Language } from '@/lib/translations';
import { useTutorContext } from '@/lib/tutor-context';
import { SECTION_TOOLS } from '@/lib/tutor/section-tools';
import { useLessonOnDemand } from './use-lesson-on-demand';

// ============================================================================
// Types
// ============================================================================

interface VoicePanelProps {
  sectionId: string;
  sectionContent: string;
  sectionTitle: string;
  language: Language;
  onSessionComplete?: () => void;
  onSkip?: () => void;
}

// ============================================================================
// Mic button with pulse ring animation
// ============================================================================

function MicButton({ onClick, disabled, language }: {
  onClick: () => void;
  disabled: boolean;
  language: Language;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="group relative w-16 h-16 flex items-center justify-center rounded-full bg-j-accent text-j-text-on-accent hover:bg-j-accent-hover transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed"
      aria-label={language === 'es' ? 'Iniciar sesión de voz' : 'Start voice session'}
    >
      {/* Pulse ring */}
      <span className="absolute inset-0 rounded-full border-2 border-j-accent animate-ping opacity-20 group-hover:opacity-40 group-disabled:animate-none group-disabled:opacity-0" />

      {disabled ? (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="animate-spin">
          <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" strokeLinecap="round" />
        </svg>
      ) : (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <rect x="9" y="1" width="6" height="11" rx="3" />
          <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
          <line x1="12" y1="19" x2="12" y2="23" />
          <line x1="8" y1="23" x2="16" y2="23" />
        </svg>
      )}
    </button>
  );
}

// ============================================================================
// Component
// ============================================================================

export function VoicePanel({
  sectionId,
  sectionContent,
  sectionTitle,
  language,
  onSessionComplete,
  onSkip,
}: VoicePanelProps) {
  // The whole lesson, published by learn-flow: the tutor gets its map and
  // knows every section, not only this one (docs/tutor/02-arquitectura.md §1.2).
  const { override } = useTutorContext();
  const lesson = useMemo(() => {
    const sections = override?.lessonSections;
    if (!sections?.length || !sections.some((s) => s.id === sectionId)) return null;
    return { title: override?.resourceTitle, sections, resourceId: override?.resourceId };
  }, [override?.lessonSections, override?.resourceTitle, override?.resourceId, sectionId]);

  // Other sections on demand, the lesson tools and the "Ir a la sección N" chip.
  const onDemand = useLessonOnDemand(lesson, sectionId);

  const {
    connectionState,
    tutorState,
    error,
    elapsed,
    connect,
    disconnect,
    stream,
    getPlaybackAnalyser,
    sessionId: liveSessionId,
    sendText,
    sendToolResponse,
    lessonMemory,
  } = useVoiceSession({
    sectionId,
    sectionContent,
    sectionTitle,
    language,
    onSessionComplete,
    endPolicy: 'learning',
    lessonTitle: lesson?.title,
    lessonSections: lesson?.sections,
    // Memory is per lesson: the session is stored with its lesson, and the
    // context brings the learner's evidence for all of it.
    resourceId: lesson?.resourceId,
    ...(onDemand.enabled
      ? {
          lessonTools: true,
          tools: SECTION_TOOLS,
          onToolCall: onDemand.onToolCall,
          onUtterance: onDemand.onUtterance,
          onModelTurnComplete: onDemand.onModelTurnComplete,
          onReconnected: onDemand.reset,
        }
      : {}),
  });

  const { bind: bindOnDemand, reset: resetOnDemand } = onDemand;
  useEffect(() => {
    bindOnDemand({ sendText, sendToolResponse, lessonMemory: lessonMemory ?? null });
  }, [bindOnDemand, sendText, sendToolResponse, lessonMemory]);
  // A new session starts with none of the notes in its context. Only on a new
  // session: the lesson object can change identity mid-call (learn-flow
  // republishes it), and that must not resend notes already sent.
  useEffect(() => {
    if (liveSessionId) resetOnDemand();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSessionId]);

  const levels = useVoiceOrbLevels(stream, getPlaybackAnalyser);

  const handleDisconnect = useCallback(() => {
    disconnect();
  }, [disconnect]);

  // Keyboard shortcut: Escape to disconnect
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && connectionState === 'connected') {
        handleDisconnect();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [connectionState, handleDisconnect]);

  const isConnected = connectionState === 'connected';
  const isConnecting = connectionState === 'connecting';
  const isReconnecting = connectionState === 'reconnecting';

  // ---- Idle state: CTA to start ----
  if (!isConnected && !isConnecting && !isReconnecting) {
    return (
      <div className="flex flex-col items-center py-10">
        <p className="font-mono text-[10px] tracking-[0.2em] text-j-text-tertiary uppercase mb-2">
          {language === 'es' ? 'Antes del quiz' : 'Before the quiz'}
        </p>
        <p className="text-sm text-j-text-secondary mb-6 text-center max-w-sm">
          {language === 'es'
            ? 'Conversá con el tutor sobre lo que leíste. Te va a desafiar con preguntas.'
            : 'Talk to the tutor about what you read. They\'ll challenge you with questions.'}
        </p>

        <MicButton onClick={connect} disabled={false} language={language} />

        <p className="font-mono text-[10px] text-j-text-tertiary mt-4">
          {language === 'es' ? 'Toca para hablar' : 'Tap to speak'}
        </p>

        {error && (
          <p className="text-xs text-j-error mt-3 max-w-xs text-center">{error}</p>
        )}

        {onSkip && (
          <button
            type="button"
            onClick={onSkip}
            className="mt-6 font-mono text-[10px] text-j-text-tertiary hover:text-j-text-secondary transition-colors underline underline-offset-2"
          >
            {language === 'es' ? 'Saltar al quiz' : 'Skip to quiz'}
          </button>
        )}
      </div>
    );
  }

  // ---- Connecting state ----
  if (isConnecting) {
    return (
      <div className="flex flex-col items-center py-10">
        <MicButton onClick={() => {}} disabled={true} language={language} />
        <p className="font-mono text-[10px] text-j-text-tertiary mt-4 animate-pulse">
          {language === 'es' ? 'Conectando...' : 'Connecting...'}
        </p>
      </div>
    );
  }

  // ---- Connected / Reconnecting state: live session ----
  const statusLabel = (() => {
    if (isReconnecting) {
      return language === 'es' ? 'Reconectando...' : 'Reconnecting...';
    }
    switch (tutorState) {
      case 'listening': return language === 'es' ? 'Tu turno — hablá' : 'Your turn — speak';
      case 'thinking': return language === 'es' ? 'Pensando...' : 'Thinking...';
      case 'speaking': return language === 'es' ? 'Tutor hablando...' : 'Tutor speaking...';
      default: return '';
    }
  })();

  return (
    <VoiceStage state={isReconnecting ? 'thinking' : tutorState} levels={levels}>
      <StageStatus label={statusLabel} elapsed={elapsed} tone={isReconnecting ? 'alert' : 'normal'} />

      {/* A section the tutor pointed to: opening it is the learner's call (it ends this talk). */}
      {onDemand.chip && override?.goToSection && (
        <button
          type="button"
          onClick={() => {
            const n = onDemand.chip!.n;
            onDemand.clearChip();
            override.goToSection?.(n - 1);
          }}
          className="mb-5 min-h-[44px] rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm text-white backdrop-blur-md transition-colors hover:bg-white/20"
          data-testid="tutor-section-chip"
        >
          {language === 'es'
            ? `Ir a la sección ${onDemand.chip.n} · ${onDemand.chip.short} →`
            : `Go to section ${onDemand.chip.n} · ${onDemand.chip.short} →`}
        </button>
      )}

      <StageEndButton onClick={handleDisconnect} label={language === 'es' ? 'Terminar sesión' : 'End session'} />
      <StageNote>{language === 'es' ? 'Esc para terminar' : 'Esc to end'}</StageNote>
      {error && <StageNote tone="error">{error}</StageNote>}
    </VoiceStage>
  );
}

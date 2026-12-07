'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useUnifiedVoiceSession } from './use-unified-voice-session';
import { useVoiceOrbLevels } from '@/components/ai-orb';
import { StageCaption, StageEndButton, StageNote, StageStatus, VoiceStage } from './voice-stage';
import type { Language } from '@/lib/translations';

interface VoiceSessionOverlayProps {
  mode: 'freeform' | 'debate';
  onClose: () => void;
  language: Language;
  debateTopic?: {
    topic: string;
    position: string;
    conceptIds: string[];
  };
}

const PILL =
  'min-h-[44px] rounded-full border border-white/20 bg-white/10 px-6 py-2.5 font-mono text-xs uppercase tracking-[0.15em] text-white backdrop-blur-md transition-colors hover:bg-white/20';

function VoiceSessionContent({
  mode,
  onClose,
  language,
  debateTopic,
}: VoiceSessionOverlayProps) {
  const isEs = language === 'es';
  const autoStarted = useRef(false);

  const session = useUnifiedVoiceSession({
    mode,
    language,
    debateTopic,
  });

  const levels = useVoiceOrbLevels(session.stream, session.getPlaybackAnalyser);

  useEffect(() => {
    if (!autoStarted.current) {
      autoStarted.current = true;
      session.start();
    }
  }, []);

  const { state, transcript } = session;

  const stateLabels: Record<string, { es: string; en: string }> = {
    idle: { es: 'Preparando...', en: 'Preparing...' },
    loading: { es: 'Cargando contexto...', en: 'Loading context...' },
    connecting: { es: 'Conectando...', en: 'Connecting...' },
    active: { es: mode === 'debate' ? 'Debatiendo' : 'Conversando', en: mode === 'debate' ? 'Debating' : 'Exploring' },
    done: { es: 'Sesión terminada', en: 'Session ended' },
    error: { es: 'Error', en: 'Error' },
  };

  const isActive = state === 'active';
  const isDone = state === 'done';
  const isError = state === 'error';
  const isConnecting = state === 'idle' || state === 'loading' || state === 'connecting';

  const header = (
    <>
      <p className="pt-3 font-mono text-[10px] uppercase tracking-[0.3em] text-white/50">
        {mode === 'freeform' ? (isEs ? 'Sesión libre' : 'Freeform session') : 'Debate'}
      </p>
      <button
        type="button"
        onClick={() => {
          if (isActive) session.stop();
          onClose();
        }}
        className="flex h-11 w-11 items-center justify-center rounded-full text-white/60 transition-colors hover:text-white"
        aria-label={isEs ? 'Cerrar' : 'Close'}
      >
        <X size={22} />
      </button>
    </>
  );

  return (
    <VoiceStage state={isConnecting ? 'thinking' : isActive ? session.tutorState : 'idle'} levels={levels} header={header}>
      {mode === 'debate' && debateTopic && (
        <p className="mb-3 text-center font-mono text-[11px] text-white/45">&quot;{debateTopic.position}&quot;</p>
      )}

      <StageStatus
        label={stateLabels[state]?.[isEs ? 'es' : 'en'] || state}
        elapsed={session.elapsed}
        tone={isError ? 'alert' : 'normal'}
      />

      {isActive && <StageCaption transcript={transcript} userLabel={isEs ? 'Vos' : 'You'} modelLabel="Tutor" />}

      {isError && session.error && <StageNote tone="error">{session.error}</StageNote>}

      {isActive && <StageEndButton onClick={() => session.stop()} label={isEs ? 'Terminar sesión' : 'End session'} />}

      {isDone && (
        <button type="button" onClick={onClose} className={PILL}>
          {isEs ? 'Cerrar' : 'Close'}
        </button>
      )}

      {isError && (
        <div className="mt-4 flex gap-3">
          <button type="button" onClick={() => session.start()} className={PILL}>
            {isEs ? 'Reintentar' : 'Retry'}
          </button>
          <button type="button" onClick={onClose} className={PILL}>
            {isEs ? 'Cerrar' : 'Close'}
          </button>
        </div>
      )}
    </VoiceStage>
  );
}

export function VoiceSessionOverlay(props: VoiceSessionOverlayProps) {
  return <VoiceSessionContent {...props} />;
}

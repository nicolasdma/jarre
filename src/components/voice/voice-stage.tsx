'use client';

/**
 * VoiceStage: the screen of a conversation with the AI. The orb sits in the
 * middle of a near-black screen with room around it; the flow's status, the
 * last line said and the end button sit quietly below, inside the safe areas.
 *
 * Rendered into <body> so it covers the page whatever its parent is, and it
 * locks the page scroll while open. Every voice conversation uses it: lesson
 * tutor, practice, evaluation, teach, interview, freeform and debate.
 */

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  VoiceOrb,
  ORB_STYLES,
  type OrbLayout,
  type OrbLevelsSource,
  type VoiceOrbProps,
  type VoiceOrbState,
} from '@/components/ai-orb';
import { cn } from '@/lib/utils';

export interface VoiceStageProps {
  state: VoiceOrbState;
  /** From useVoiceOrbLevels(stream, getPlaybackAnalyser), or any source. */
  levels: OrbLevelsSource | null;
  /** Below the orb: status, captions, controls. */
  children: ReactNode;
  /** Top bar: a label on the left, a close button on the right, etc. */
  header?: ReactNode;
  className?: string;
  /** Mount-time orb options (style, reduced motion, fallback): read once. */
  orbOptions?: VoiceOrbProps['options'];
  /** The orb's controller once mounted (stats), null when it goes. */
  onOrb?: VoiceOrbProps['onReady'];
}

// The orb never fills the screen: a calm object with air around it.
const PORTRAIT: OrbLayout = { radius: 0.3, x: 0.5, y: 0.38 };
const LANDSCAPE: OrbLayout = { radius: 0.2, x: 0.5, y: 0.4 };

function subscribeResize(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}
const readPortrait = () => window.innerHeight > window.innerWidth * 1.1;
const serverPortrait = () => true;
const noSubscribe = () => () => {};
const onClient = () => true;
const onServer = () => false;

export function VoiceStage({ state, levels, children, header, className, orbOptions, onOrb }: VoiceStageProps) {
  const isClient = useSyncExternalStore(noSubscribe, onClient, onServer);
  const portrait = useSyncExternalStore(subscribeResize, readPortrait, serverPortrait);
  const layout = portrait ? PORTRAIT : LANDSCAPE;
  const background = ORB_STYLES[orbOptions?.style ?? 'a'].palette.background;

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  if (!isClient) return null;

  return createPortal(
    <div
      className={cn(
        'dark fixed inset-0 z-[70] flex flex-col font-sans text-white antialiased animate-in fade-in-0 duration-700 ease-out',
        className,
      )}
      style={{ background }}
      data-testid="voice-stage"
      data-orb-state={state}
    >
      <VoiceOrb state={state} levels={levels} layout={layout} options={orbOptions} onReady={onOrb} />

      <div
        className="relative z-10 flex min-h-[56px] items-start justify-between px-5"
        style={{ paddingTop: 'max(env(safe-area-inset-top), 14px)' }}
      >
        {header}
      </div>

      <div className="flex-1" />

      <div
        className="relative z-10 flex flex-col items-center px-6"
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 28px)' }}
      >
        <div className="relative flex w-full max-w-md flex-col items-center text-center">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

// ============================================================================
// Dock pieces: the same status, captions and end button in every flow
// ============================================================================

function formatClock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** A small, quiet label for the header. */
export function StageLabel({ children }: { children: ReactNode }) {
  return <p className="pt-3 text-[13px] font-medium text-white/45">{children}</p>;
}

/** The state in words, and the clock. */
export function StageStatus({ label, elapsed, tone = 'normal' }: { label: string; elapsed?: number; tone?: 'normal' | 'alert' }) {
  return (
    <p
      className={cn('mb-2 flex items-center gap-2 text-[13px]', tone === 'alert' ? 'text-amber-200/80' : 'text-white/50')}
      aria-live="polite"
    >
      <span>{label}</span>
      {elapsed !== undefined && (
        <>
          <span className="text-white/20">·</span>
          <span className="tabular-nums text-white/35">{formatClock(elapsed)}</span>
        </>
      )}
    </p>
  );
}

interface CaptionLine {
  role: 'user' | 'model';
  text: string;
}

/**
 * The last line said, as a caption (up to three lines), and the whole
 * transcript one tap away.
 */
export function StageCaption({
  transcript,
  userLabel,
  modelLabel,
}: {
  transcript: CaptionLine[];
  userLabel: string;
  modelLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const last = transcript.length > 0 ? transcript[transcript.length - 1] : null;

  useEffect(() => {
    if (open && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [open, transcript.length]);

  if (!last) return <div className="mb-6 min-h-[3.2em]" />;

  return (
    <div className="mb-6 w-full">
      {open && (
        <div
          ref={listRef}
          className="mb-4 max-h-[36vh] space-y-3 overflow-y-auto rounded-2xl bg-white/[0.04] px-4 py-3 text-left ring-1 ring-white/[0.06]"
        >
          {transcript.map((line, i) => (
            <p key={i} className={cn('text-[14px] leading-relaxed', line.role === 'user' ? 'text-white/50' : 'text-white/85')}>
              <span className="mr-2 text-[12px] font-medium text-white/35">{line.role === 'user' ? userLabel : modelLabel}</span>
              {line.text}
            </p>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="block w-full text-center"
        aria-expanded={open}
        aria-label={open ? 'Ocultar transcripción' : 'Ver transcripción'}
      >
        <span
          className={cn(
            'line-clamp-3 text-[17px] leading-snug tracking-[-0.01em]',
            last.role === 'user' ? 'text-white/55' : 'text-white/90',
          )}
        >
          {last.text}
        </span>
        <span className="mt-2 block text-[12px] text-white/30">{open ? 'Ocultar transcripción' : 'Transcripción'}</span>
      </button>
    </div>
  );
}

/** Ends the conversation: a quiet round button with a stop square. */
export function StageEndButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.07] text-white/80 ring-1 ring-white/10 transition-colors hover:bg-white/15 hover:text-white"
    >
      <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
        <rect x="0" y="0" width="12" height="12" rx="2.5" />
      </svg>
    </button>
  );
}

/** A secondary line under the controls (Esc hint, errors). */
export function StageNote({ children, tone = 'normal' }: { children: ReactNode; tone?: 'normal' | 'error' }) {
  return (
    <p className={cn('mt-3 max-w-xs text-center text-[12px]', tone === 'error' ? 'text-amber-200/80' : 'text-white/30')}>
      {children}
    </p>
  );
}

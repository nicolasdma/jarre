'use client';

/**
 * VoiceStage: the screen of a conversation with the AI. The orb fills the
 * viewport; whatever the flow needs (status, captions, end button) sits in a
 * dock at the bottom, over a scrim, in the dark theme, inside the safe areas.
 *
 * Rendered into <body> so it covers the page whatever its parent is, and it
 * locks the page scroll while open. Every voice conversation uses it: lesson
 * tutor, practice, evaluation, teach, interview, freeform and debate.
 */

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  VoiceOrb,
  JARRE_PALETTE,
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
  /** Bottom dock: status, captions, controls. */
  children: ReactNode;
  /** Top bar: a label on the left, a close button on the right, etc. */
  header?: ReactNode;
  className?: string;
  /** Mount-time orb options (reduced motion, fallback): read once. */
  orbOptions?: VoiceOrbProps['options'];
  /** The orb's controller once mounted (stats), null when it goes. */
  onOrb?: VoiceOrbProps['onReady'];
}

const PORTRAIT: OrbLayout = { radius: 0.41, x: 0.5, y: 0.37 };
const LANDSCAPE: OrbLayout = { radius: 0.3, x: 0.5, y: 0.4 };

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
  // Portrait screens put the orb higher and bigger: the dock takes the bottom.
  const portrait = useSyncExternalStore(subscribeResize, readPortrait, serverPortrait);
  const layout = portrait ? PORTRAIT : LANDSCAPE;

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
        'dark fixed inset-0 z-[70] flex flex-col text-j-text animate-in fade-in-0 duration-500 ease-out',
        className,
      )}
      style={{ background: JARRE_PALETTE.background }}
      data-testid="voice-stage"
      data-orb-state={state}
    >
      <VoiceOrb state={state} levels={levels} layout={layout} options={orbOptions} onReady={onOrb} />

      <div
        className="relative z-10 flex min-h-[56px] items-start justify-between px-4"
        style={{ paddingTop: 'max(env(safe-area-inset-top), 12px)' }}
      >
        {header}
      </div>

      <div className="flex-1" />

      <div
        className="relative z-10 flex flex-col items-center px-5"
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 20px)' }}
      >
        {/* Scrim: the captions read over the halo without dimming the orb. */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 -top-16"
          style={{ background: `linear-gradient(to bottom, transparent, ${JARRE_PALETTE.background}cc 45%, ${JARRE_PALETTE.background}f2)` }}
          aria-hidden="true"
        />
        <div className="relative flex w-full max-w-md flex-col items-center">{children}</div>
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

/** The state in words, and the clock. */
export function StageStatus({ label, elapsed, tone = 'normal' }: { label: string; elapsed?: number; tone?: 'normal' | 'alert' }) {
  return (
    <p
      className={cn(
        'mb-3 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em]',
        tone === 'alert' ? 'text-amber-300' : 'text-white/70',
      )}
      aria-live="polite"
    >
      <span>{label}</span>
      {elapsed !== undefined && (
        <>
          <span className="text-white/30">·</span>
          <span className="tabular-nums text-white/50">{formatClock(elapsed)}</span>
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

  if (!last) return <div className="mb-4 min-h-[3.2em]" />;

  return (
    <div className="mb-4 w-full">
      {open && (
        <div
          ref={listRef}
          className="mb-3 max-h-[38vh] space-y-2 overflow-y-auto rounded-2xl border border-white/10 bg-black/55 px-4 py-3 text-left backdrop-blur-md"
        >
          {transcript.map((line, i) => (
            <p key={i} className={cn('text-sm leading-relaxed', line.role === 'user' ? 'text-white/55' : 'text-white/90')}>
              <span className="mr-2 font-mono text-[10px] uppercase tracking-[0.12em] text-white/40">
                {line.role === 'user' ? userLabel : modelLabel}
              </span>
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
            'line-clamp-3 text-[16px] leading-snug sm:text-[17px]',
            last.role === 'user' ? 'text-white/55' : 'text-white/90',
          )}
        >
          {last.text}
        </span>
        <span className="mt-1 block font-mono text-[9px] uppercase tracking-[0.2em] text-white/35">
          {open ? 'ocultar transcripción' : 'transcripción'}
        </span>
      </button>
    </div>
  );
}

/** Ends the conversation: a round button with a stop square. */
export function StageEndButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-white/10 text-red-300 backdrop-blur-md transition-colors hover:bg-red-500/80 hover:text-white"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <rect x="4" y="4" width="16" height="16" rx="3" />
      </svg>
    </button>
  );
}

/** A secondary line under the controls (Esc hint, errors). */
export function StageNote({ children, tone = 'normal' }: { children: ReactNode; tone?: 'normal' | 'error' }) {
  return (
    <p className={cn('mt-3 max-w-xs text-center font-mono text-[10px]', tone === 'error' ? 'text-amber-300' : 'text-white/40')}>
      {children}
    </p>
  );
}

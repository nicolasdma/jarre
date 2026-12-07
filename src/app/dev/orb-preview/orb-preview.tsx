'use client';

/**
 * DEV ONLY: the voice stage with the orb, driven by a synthetic voice (or a
 * real mic, or any audio file), to look at every state without calling an AI.
 *
 * URL params: ?v=a|b|c (the design), ?state=idle|listening|thinking|speaking,
 * ?auto=1 (cycle the states), ?reduced=1 (reduced motion), ?fallback=1 (the
 * CSS orb, no WebGL), ?stats=1 (frame timing).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { StageLabel, StageStatus, VoiceStage } from '@/components/voice/voice-stage';
import {
  createAnalyserLevels,
  createStreamAnalyser,
  ORB_STATES,
  ORB_STYLES,
  type OrbStyleId,
  type VoiceOrbController,
  type VoiceOrbState,
} from '@/components/ai-orb';
import { cn } from '@/lib/utils';
import { SampleVoice } from './sample-voice';

const AUTO_STEPS: { state: VoiceOrbState; ms: number }[] = [
  { state: 'idle', ms: 3500 },
  { state: 'listening', ms: 5500 },
  { state: 'thinking', ms: 3000 },
  { state: 'speaking', ms: 8000 },
];

const LABEL: Record<VoiceOrbState, string> = {
  idle: 'En reposo',
  listening: 'Te escucha',
  thinking: 'Pensando…',
  speaking: 'Hablando',
};

const STATE_NAME: Record<VoiceOrbState, string> = {
  idle: 'Reposo',
  listening: 'Escucha',
  thinking: 'Piensa',
  speaking: 'Habla',
};

const VARIANT_NAME: Record<OrbStyleId, string> = {
  a: 'A · Cielo ámbar',
  b: 'B · Cielo marea',
  c: 'C · Perla',
};

function isVariant(v: string | null): v is OrbStyleId {
  return !!v && v in ORB_STYLES;
}

const CAPTION: Record<VoiceOrbState, string> = {
  idle: '',
  listening: 'So in that project I owned the whole pipeline, from the upload to the…',
  thinking: '',
  speaking: 'Good. Now walk me through how you would make that pipeline idempotent, step by step.',
};

interface Audio {
  ctx: AudioContext;
  ai: SampleVoice;
  person: SampleVoice;
}

function isState(v: string | null): v is VoiceOrbState {
  return !!v && (ORB_STATES as readonly string[]).includes(v);
}

export function OrbPreview() {
  const params = useSearchParams();
  const initialState = params.get('state');
  const [state, setState] = useState<VoiceOrbState>(isState(initialState) ? initialState : 'idle');
  const [auto, setAuto] = useState(params.get('auto') === '1');
  const [audible, setAudible] = useState(true);
  const [micOn, setMicOn] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [stats, setStats] = useState('');
  const [started, setStarted] = useState(false);
  const initialVariant = params.get('v');
  const [variant, setVariant] = useState<OrbStyleId>(isVariant(initialVariant) ? initialVariant : 'a');
  const showStats = params.get('stats') === '1';

  const audioRef = useRef<Audio | null>(null);
  const micRef = useRef<{ analyser: AnalyserNode; dispose: () => void; stream: MediaStream } | null>(null);
  const fileRef = useRef<{ analyser: AnalyserNode; source: AudioBufferSourceNode } | null>(null);
  const orbRef = useRef<VoiceOrbController | null>(null);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // Read every frame through the refs, never during render.
  const [levels] = useState(() =>
    createAnalyserLevels({
      input: () => {
        if (stateRef.current !== 'listening') return micRef.current?.analyser ?? null;
        return micRef.current?.analyser ?? audioRef.current?.person.analyser ?? null;
      },
      output: () => fileRef.current?.analyser ?? audioRef.current?.ai.analyser ?? null,
    }),
  );

  // The synthetic voices follow the state: the person talks while listening, the AI while speaking.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (state === 'listening' && !micRef.current) audio.person.start();
    else audio.person.stop();
    if (state === 'speaking' && !fileRef.current) audio.ai.start();
    else audio.ai.stop();
  }, [state, started, micOn, fileName]);

  useEffect(() => {
    audioRef.current?.ai.setAudible(audible);
    audioRef.current?.person.setAudible(audible);
  }, [audible, started]);

  useEffect(() => {
    if (!auto) return;
    let i = Math.max(0, AUTO_STEPS.findIndex((s) => s.state === stateRef.current));
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      i = (i + 1) % AUTO_STEPS.length;
      setState(AUTO_STEPS[i].state);
      timer = setTimeout(next, AUTO_STEPS[i].ms);
    };
    timer = setTimeout(next, AUTO_STEPS[i].ms);
    return () => clearTimeout(timer);
  }, [auto]);

  useEffect(() => {
    const id = setInterval(() => {
      const s = orbRef.current?.stats();
      if (!s) return;
      setStats(
        `${s.renderer} · ${s.width}×${s.height} (dpr ${s.pixelRatio.toFixed(2)} × ${s.renderScale.toFixed(2)}) · ` +
          `frame ${s.intervalAvg.toFixed(1)} ms (p95 ${s.intervalP95.toFixed(1)}) · cpu ${s.cpuAvg.toFixed(2)} ms`,
      );
    }, 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(
    () => () => {
      micRef.current?.dispose();
      micRef.current?.stream.getTracks().forEach((t) => t.stop());
      audioRef.current?.ai.dispose();
      audioRef.current?.person.dispose();
      audioRef.current?.ctx.close().catch(() => {});
    },
    [],
  );

  const ensureAudio = useCallback((): Audio => {
    if (!audioRef.current) {
      const ctx = new AudioContext();
      audioRef.current = { ctx, ai: new SampleVoice(ctx, 118), person: new SampleVoice(ctx, 190) };
      audioRef.current.person.setAudible(audible);
      audioRef.current.ai.setAudible(audible);
      setStarted(true);
    }
    void audioRef.current.ctx.resume();
    return audioRef.current;
  }, [audible]);

  const toggleMic = async () => {
    ensureAudio();
    if (micRef.current) {
      micRef.current.dispose();
      micRef.current.stream.getTracks().forEach((t) => t.stop());
      micRef.current = null;
      setMicOn(false);
      return;
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    micRef.current = { ...createStreamAnalyser(stream, audioRef.current!.ctx), stream };
    setMicOn(true);
    setState('listening');
    setAuto(false);
  };

  const playFile = async (file: File) => {
    const { ctx } = ensureAudio();
    fileRef.current?.source.stop();
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);
    analyser.connect(ctx.destination);
    source.onended = () => {
      if (fileRef.current?.source === source) {
        fileRef.current = null;
        setFileName(null);
        setState('listening');
      }
    };
    fileRef.current = { analyser, source };
    source.start();
    setFileName(file.name);
    setState('speaking');
    setAuto(false);
  };

  const segment = 'h-8 rounded-full px-3 text-[12px] transition-colors';
  const quiet = 'text-[12px] text-white/40 underline-offset-4 transition-colors hover:text-white/80';
  const pickVariant = (v: OrbStyleId) => {
    setVariant(v);
    const url = new URL(window.location.href);
    url.searchParams.set('v', v);
    window.history.replaceState(null, '', url);
  };

  return (
    <VoiceStage
      key={variant}
      state={state}
      levels={levels}
      orbOptions={{
        style: variant,
        reducedMotion: params.get('reduced') === '1' ? true : 'auto',
        forceFallback: params.get('fallback') === '1',
      }}
      onOrb={(orb) => {
        orbRef.current = orb;
        (window as unknown as { __voiceOrb?: VoiceOrbController | null }).__voiceOrb = orb;
      }}
      header={
        <>
          <StageLabel>{VARIANT_NAME[variant]}</StageLabel>
          <div className="mt-1.5 flex rounded-full bg-white/[0.06] p-1 ring-1 ring-white/10" role="radiogroup" aria-label="Variante">
            {(Object.keys(ORB_STYLES) as OrbStyleId[]).map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={variant === v}
                onClick={() => pickVariant(v)}
                className={cn(segment, 'w-8 px-0 uppercase', variant === v ? 'bg-white text-black' : 'text-white/55 hover:text-white')}
              >
                {v}
              </button>
            ))}
          </div>
        </>
      }
    >
      {!started && (
        <button
          type="button"
          onClick={() => ensureAudio()}
          className="mb-6 h-10 rounded-full bg-white px-5 text-[13px] font-medium text-black transition-opacity hover:opacity-90"
        >
          Activar el audio de muestra
        </button>
      )}

      <StageStatus label={LABEL[state]} />
      <p className="mb-7 min-h-[3.2em] text-[17px] leading-snug tracking-[-0.01em] text-white/90">{CAPTION[state]}</p>

      <div className="mb-4 flex rounded-full bg-white/[0.06] p-1 ring-1 ring-white/10" role="radiogroup" aria-label="Estado">
        {ORB_STATES.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={state === s && !auto}
            onClick={() => {
              setAuto(false);
              setState(s);
            }}
            className={cn(segment, state === s && !auto ? 'bg-white text-black' : 'text-white/55 hover:text-white')}
          >
            {STATE_NAME[s]}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setAuto((a) => !a)}
          className={cn(segment, auto ? 'bg-white text-black' : 'text-white/55 hover:text-white')}
        >
          Auto
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
        <button type="button" onClick={() => setAudible((a) => !a)} className={quiet}>
          {audible ? 'Silenciar' : 'Con sonido'}
        </button>
        <button type="button" onClick={() => void toggleMic()} className={cn(quiet, micOn && 'text-white/85')}>
          {micOn ? 'Micrófono activo' : 'Usar micrófono'}
        </button>
        <label className={cn(quiet, 'cursor-pointer')}>
          {fileName ? fileName.slice(0, 22) : 'Audio como IA'}
          <input
            type="file"
            accept="audio/*"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void playFile(f);
            }}
          />
        </label>
      </div>

      {showStats && (
        <p className="mt-4 text-[11px] tabular-nums text-white/25" data-testid="orb-stats">
          {stats}
        </p>
      )}
    </VoiceStage>
  );
}

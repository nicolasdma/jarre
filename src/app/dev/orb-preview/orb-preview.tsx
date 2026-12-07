'use client';

/**
 * DEV ONLY: the voice stage with the orb, driven by a synthetic voice (or a
 * real mic, or any audio file), to look at every state without calling an AI.
 *
 * URL params: ?state=idle|listening|thinking|speaking, ?auto=1 (cycle the
 * states), ?reduced=1 (reduced motion), ?fallback=1 (the CSS orb, no WebGL).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { VoiceStage } from '@/components/voice/voice-stage';
import {
  createAnalyserLevels,
  createStreamAnalyser,
  ORB_STATES,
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

  const pill = 'min-h-[40px] rounded-full border px-3 font-mono text-[10px] uppercase tracking-[0.14em] transition-colors';

  return (
    <VoiceStage
      state={state}
      levels={levels}
      orbOptions={{
        reducedMotion: params.get('reduced') === '1' ? true : 'auto',
        forceFallback: params.get('fallback') === '1',
      }}
      onOrb={(orb) => {
        orbRef.current = orb;
        (window as unknown as { __voiceOrb?: VoiceOrbController | null }).__voiceOrb = orb;
      }}
      header={
        <>
          <span className="pt-3 font-mono text-[10px] uppercase tracking-[0.3em] text-white/60">AI orb · dev</span>
          <span className="max-w-[60%] pt-3 text-right font-mono text-[9px] leading-tight text-white/40" data-testid="orb-stats">
            {stats}
          </span>
        </>
      }
    >
      {!started && (
        <button
          type="button"
          onClick={() => ensureAudio()}
          className="mb-4 min-h-[44px] rounded-full bg-white px-5 font-mono text-[11px] uppercase tracking-[0.15em] text-black"
        >
          Tocar para activar el audio
        </button>
      )}

      <p className="mb-1 font-mono text-[11px] uppercase tracking-[0.2em] text-white/70" aria-live="polite">
        {LABEL[state]}
      </p>
      <p className="mb-5 min-h-[3em] text-center text-[15px] leading-snug text-white/90">{CAPTION[state]}</p>

      <div className="mb-3 flex flex-wrap justify-center gap-2" role="radiogroup" aria-label="Estado">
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
            className={cn(pill, state === s && !auto ? 'border-white bg-white text-black' : 'border-white/30 text-white/80')}
          >
            {s}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setAuto((a) => !a)}
          className={cn(pill, auto ? 'border-white bg-white text-black' : 'border-white/30 text-white/80')}
        >
          auto
        </button>
      </div>

      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" onClick={() => setAudible((a) => !a)} className={cn(pill, 'border-white/30 text-white/80')}>
          {audible ? 'sonido on' : 'sonido off'}
        </button>
        <button type="button" onClick={() => void toggleMic()} className={cn(pill, micOn ? 'border-white bg-white text-black' : 'border-white/30 text-white/80')}>
          {micOn ? 'mic on' : 'mic real'}
        </button>
        <label className={cn(pill, 'flex cursor-pointer items-center border-white/30 text-white/80')}>
          {fileName ? fileName.slice(0, 18) : 'audio como IA'}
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
    </VoiceStage>
  );
}

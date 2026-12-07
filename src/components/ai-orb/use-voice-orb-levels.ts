'use client';

/**
 * The orb's levels from a voice session: the mic stream it already opened
 * (tapped, never captured again) and a getter for the AI's playback analyser.
 * Returns a stable source the orb reads every frame, with no React renders.
 */

import { useEffect, useMemo, useRef } from 'react';
import { createAnalyserLevels, createStreamAnalyser, type OrbLevelsSource } from './core';

export function useVoiceOrbLevels(
  stream: MediaStream | null,
  getPlaybackAnalyser?: (() => AnalyserNode | null) | null,
): OrbLevelsSource {
  const micRef = useRef<AnalyserNode | null>(null);
  const playbackRef = useRef(getPlaybackAnalyser);

  useEffect(() => {
    playbackRef.current = getPlaybackAnalyser;
  }, [getPlaybackAnalyser]);

  useEffect(() => {
    if (!stream || typeof AudioContext === 'undefined') {
      micRef.current = null;
      return;
    }
    const tap = createStreamAnalyser(stream);
    micRef.current = tap.analyser;
    return () => {
      micRef.current = null;
      tap.dispose();
    };
  }, [stream]);

  return useMemo(
    () =>
      createAnalyserLevels({
        input: () => micRef.current,
        output: () => playbackRef.current?.() ?? null,
      }),
    [],
  );
}

'use client';

/**
 * The orb's levels from a voice session: only the AI's own voice, through a
 * getter for its playback analyser. The orb reacts to what the AI says, never
 * to the person (owner, 2026-12-07), so it never taps the microphone.
 * Returns a stable source the orb reads every frame, with no React renders.
 */

import { useEffect, useMemo, useRef } from 'react';
import { createAnalyserLevels, type OrbLevelsSource } from './core';

export function useVoiceOrbLevels(getPlaybackAnalyser?: (() => AnalyserNode | null) | null): OrbLevelsSource {
  const playbackRef = useRef(getPlaybackAnalyser);

  useEffect(() => {
    playbackRef.current = getPlaybackAnalyser;
  }, [getPlaybackAnalyser]);

  return useMemo(
    () =>
      createAnalyserLevels({
        input: () => null,
        output: () => playbackRef.current?.() ?? null,
      }),
    [],
  );
}

'use client';

/**
 * React wrapper over the framework-agnostic orb (./core). Fills its parent;
 * the parent decides the size. Props flow into the running orb without
 * remounting it: state, levels, layout and palette are pushed on change.
 */

import { useEffect, useRef } from 'react';
import {
  mountVoiceOrb,
  type OrbLayout,
  type OrbLevelsSource,
  type VoiceOrbController,
  type VoiceOrbOptions,
  type VoiceOrbPalette,
  type VoiceOrbState,
} from './core';

export interface VoiceOrbProps {
  state: VoiceOrbState;
  levels?: OrbLevelsSource | null;
  layout?: Partial<OrbLayout>;
  palette?: Partial<VoiceOrbPalette>;
  className?: string;
  /** Mount-time options (style, look, reduced motion, fallback, pixel ratio cap): read once. */
  options?: Pick<VoiceOrbOptions, 'style' | 'look' | 'reducedMotion' | 'forceFallback' | 'maxPixelRatio' | 'minRenderScale'>;
  /** Receives the controller (stats, imperative calls) once mounted, and null when it goes. */
  onReady?: (orb: VoiceOrbController | null) => void;
}

export function VoiceOrb({ state, levels = null, layout, palette, className, options, onReady }: VoiceOrbProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const orbRef = useRef<VoiceOrbController | null>(null);
  const initial = useRef({ state, levels, layout, palette, options, onReady });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const first = initial.current;
    const orb = mountVoiceOrb(host, {
      ...first.options,
      state: first.state,
      levels: first.levels,
      layout: first.layout,
      palette: first.palette,
    });
    orbRef.current = orb;
    first.onReady?.(orb);
    return () => {
      first.onReady?.(null);
      orb.destroy();
      orbRef.current = null;
    };
  }, []);

  useEffect(() => {
    orbRef.current?.setState(state);
  }, [state]);

  useEffect(() => {
    orbRef.current?.setLevels(levels);
  }, [levels]);

  const layoutKey = layout ? `${layout.radius ?? ''}|${layout.x ?? ''}|${layout.y ?? ''}` : '';
  useEffect(() => {
    if (layout) orbRef.current?.setLayout(layout);
    // The key carries the values; the object identity may change every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);

  const paletteKey = palette ? JSON.stringify(palette) : '';
  useEffect(() => {
    if (palette) orbRef.current?.setPalette(palette);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteKey]);

  return <div ref={hostRef} className={className} style={{ position: 'absolute', inset: 0 }} aria-hidden="true" />;
}

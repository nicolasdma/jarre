/**
 * The orb's colors. Hex strings in, linear-ish RGB triplets out for the shader.
 *
 * The default is Jarre's own: the deep teal of its dark theme, a living teal,
 * its orange turned to molten amber, cream highlights, and a violet that only
 * shows in the thin-film rim.
 */

export interface VoiceOrbPalette {
  /** The screen behind the orb. */
  background: string;
  /** Depth pockets inside the liquid. */
  deep: string;
  /** The listening side of the liquid. */
  cool: string;
  /** The speaking side of the liquid. */
  warm: string;
  /** Highlights, filaments, specular. */
  light: string;
  /** Thin-film rim tint. */
  iris: string;
}

export const JARRE_PALETTE: VoiceOrbPalette = {
  background: '#04090a',
  deep: '#06272b',
  cool: '#1d8f86',
  warm: '#f6833b',
  light: '#fff0dc',
  iris: '#7a6cff',
};

export type Rgb = [number, number, number];

export function hexToRgb(hex: string): Rgb {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = Number.parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n) || h.length < 6) return [0, 0, 0];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function resolvePalette(partial?: Partial<VoiceOrbPalette>): VoiceOrbPalette {
  return { ...JARRE_PALETTE, ...(partial ?? {}) };
}

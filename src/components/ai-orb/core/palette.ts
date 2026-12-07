/**
 * The orb's colors (hex in, 0..1 RGB out for the shader) and its looks: which
 * shader fills the circle and with which colors.
 *
 * The sky looks read their palette top to bottom: `light` is the pale top,
 * `cool` the middle, `warm` the saturated bottom and `deep` its deepest shade.
 * The pearl is monochrome: `light` lit, `deep` in shadow. The sun: `warm` its
 * body, `cool` the clouds, `light` the orbiting light, `deep` the dusk at the
 * bottom, `iris` a faint spark in the light.
 */

import type { VoiceOrbLook } from './shader';

export interface VoiceOrbPalette {
  /** The screen behind the orb. */
  background: string;
  /** Deepest shade (sky: very bottom; pearl: the shadow side). */
  deep: string;
  /** Middle tone of the sky. */
  cool: string;
  /** Saturated tone of the sky. */
  warm: string;
  /** The pale top of the sky; the pearl's light. */
  light: string;
  /** Reserved for looks that need a second accent. */
  iris: string;
}

/**
 * Nicolás's own sun: the flat orange sun of his site's hero, peach clouds,
 * a violet dusk at the bottom and a lime spark in the orbiting light (his
 * site's color blocks: lime #e3ff89, blue #73a6ff, peach #ffc0a5, orange
 * #ff7a3d, violet #d59cff).
 */
export const SUN_PALETTE: VoiceOrbPalette = {
  background: '#0b0b0b',
  deep: '#b98cf0',
  cool: '#ffc0a5',
  warm: '#ff7a3d',
  light: '#fff4ec',
  iris: '#e3ff89',
};

/** Jarre's own sky: cream into its orange. */
export const AMBER_PALETTE: VoiceOrbPalette = {
  background: '#0c0c0c',
  deep: '#e2601f',
  cool: '#f8b585',
  warm: '#f3843f',
  light: '#fff7ef',
  iris: '#ffffff',
};

/** The deep teal of Jarre's dark theme, as a sky. */
export const TIDE_PALETTE: VoiceOrbPalette = {
  background: '#0c0c0c',
  deep: '#0d6a63',
  cool: '#86d6c8',
  warm: '#1c9486',
  light: '#f0fbf8',
  iris: '#ffffff',
};

/** Light only. */
export const PEARL_PALETTE: VoiceOrbPalette = {
  background: '#0a0a0a',
  deep: '#121315',
  cool: '#8a8f96',
  warm: '#cfd3d8',
  light: '#eef0f2',
  iris: '#ffffff',
};

/** The default palette (kept under its old name for existing imports). */
export const JARRE_PALETTE = SUN_PALETTE;

export interface OrbStyle {
  look: VoiceOrbLook;
  palette: VoiceOrbPalette;
}

/** The designs to choose from: a = sun (the default, his own), b = amber sky, c = pearl. */
export const ORB_STYLES = {
  a: { look: 'sun', palette: SUN_PALETTE },
  b: { look: 'sky', palette: AMBER_PALETTE },
  c: { look: 'pearl', palette: PEARL_PALETTE },
} as const satisfies Record<string, OrbStyle>;

export type OrbStyleId = keyof typeof ORB_STYLES;

export type Rgb = [number, number, number];

export function hexToRgb(hex: string): Rgb {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = Number.parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n) || h.length < 6) return [0, 0, 0];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function resolvePalette(partial?: Partial<VoiceOrbPalette>, base: VoiceOrbPalette = JARRE_PALETTE): VoiceOrbPalette {
  return { ...base, ...(partial ?? {}) };
}

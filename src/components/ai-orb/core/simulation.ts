/**
 * The orb's motion, without any drawing: states blend into each other, audio
 * goes through attack/release envelopes, the size rides a soft spring, and
 * every phase is integrated (speed changes never make anything jump).
 *
 * Pure and allocation-free per step, so both renderers (WebGL2 and the CSS
 * fallback) read the same motion and it can be unit-tested.
 */

import type { OrbLevels } from './levels';

export type VoiceOrbState = 'idle' | 'listening' | 'thinking' | 'speaking';

export const ORB_STATES: readonly VoiceOrbState[] = ['idle', 'listening', 'thinking', 'speaking'];

/** What the renderers draw. */
export interface OrbFrame {
  /** Size multiplier around the base radius (breath + voice + spring). */
  scale: number;
  /** Surface displacement amplitude, as a fraction of the radius. */
  disp: number;
  /** Surface noise frequency around the rim. */
  dispFreq: number;
  /** Integrated phases. */
  wobble: number;
  flow: number;
  swirl: number;
  /** Thinking's inner vortex strength, 0..1. */
  twist: number;
  /** Reactive energy 0..1: filaments, core light, halo. */
  energy: number;
  /** Palette bias: -1 cool (listening) .. +1 warm (speaking). */
  warm: number;
  /** Halo strength 0..1. */
  glow: number;
  /** High band of the active voice, smoothed: fine ripples. */
  high: number;
  /** State weights (sum 1), for anything a renderer wants to key off. */
  weights: Record<VoiceOrbState, number>;
}

export interface SimulationOptions {
  reducedMotion?: boolean;
}

/** Envelope time constants, seconds: fast enough to follow syllables. */
const ATTACK_S = 0.035;
const RELEASE_S = 0.13;
/** The slow envelope the onsets are measured against. */
const SLOW_S = 0.55;
/** State crossfade time constant, seconds (~95% in 3τ ≈ 1.2 s). */
const STATE_S = 0.4;
/** Size spring: stiffness and damping (ζ ≈ 0.5: a liquid overshoot, never a bounce). */
const SPRING_K = 110;
const SPRING_C = 10.5;
/** The orb is born small and swells into place. */
const BIRTH_SCALE = 0.55;

function approach(current: number, target: number, dt: number, tau: number): number {
  return current + (target - current) * (1 - Math.exp(-dt / tau));
}

function envelope(current: number, target: number, dt: number): number {
  return approach(current, target, dt, target > current ? ATTACK_S : RELEASE_S);
}

export class OrbSimulation {
  readonly frame: OrbFrame;
  private target: VoiceOrbState = 'idle';
  private reduced: boolean;
  private inEnv = 0;
  private outEnv = 0;
  private lowEnv = 0;
  private highEnv = 0;
  private inSlow = 0;
  private outSlow = 0;
  private breath = 0;
  private velocity = 0;
  private twistNow = 0;

  constructor(state: VoiceOrbState = 'idle', options: SimulationOptions = {}) {
    this.reduced = !!options.reducedMotion;
    const weights = { idle: 0, listening: 0, thinking: 0, speaking: 0 };
    weights[state] = 1;
    this.target = state;
    this.frame = {
      scale: this.reduced ? 1 : BIRTH_SCALE,
      disp: 0.02,
      dispFreq: 1.3,
      wobble: 0,
      flow: 0,
      swirl: 0,
      twist: 0,
      energy: 0,
      warm: 0,
      glow: 0.3,
      high: 0,
      weights,
    };
  }

  setState(state: VoiceOrbState): void {
    this.target = state;
  }

  get state(): VoiceOrbState {
    return this.target;
  }

  setReducedMotion(reduced: boolean): void {
    this.reduced = reduced;
  }

  /** Advance by `dt` seconds with this frame's raw levels. */
  step(dtIn: number, levels: OrbLevels): OrbFrame {
    const dt = dtIn > 0.1 ? 0.1 : dtIn < 0 ? 0 : dtIn;
    const f = this.frame;
    const w = f.weights;
    const reduced = this.reduced;

    // States crossfade; the weights always sum to 1.
    for (let i = 0; i < ORB_STATES.length; i++) {
      const s = ORB_STATES[i];
      w[s] = approach(w[s], s === this.target ? 1 : 0, dt, STATE_S);
    }
    const wI = w.idle;
    const wL = w.listening;
    const wT = w.thinking;
    const wS = w.speaking;

    // Envelopes: fast attack, slow release. Reduced motion barely listens.
    const gain = reduced ? 0.25 : 1;
    this.inEnv = envelope(this.inEnv, levels.input * gain, dt);
    this.outEnv = envelope(this.outEnv, levels.output * gain, dt);
    this.lowEnv = envelope(this.lowEnv, levels.low * gain, dt);
    this.highEnv = envelope(this.highEnv, levels.high * gain, dt);

    // Onsets: how far the voice is above its own recent average. A syllable kicks, a held vowel does not.
    this.inSlow = approach(this.inSlow, this.inEnv, dt, SLOW_S);
    this.outSlow = approach(this.outSlow, this.outEnv, dt, SLOW_S);
    const inKick = Math.max(0, this.inEnv - this.inSlow);
    const outKick = Math.max(0, this.outEnv - this.outSlow);

    // Each state listens to its own voice: listening to the person, speaking to the AI.
    const inE = this.inEnv * (wL + 0.35 * wI);
    const outE = this.outEnv * (wS + 0.35 * wI);
    const kick = inKick * (wL + 0.35 * wI) * 0.7 + outKick * (wS + 0.35 * wI);
    const energy = Math.min(1, Math.max(inE * 0.85, outE));
    f.energy = energy;
    f.high = this.highEnv * (wS + 0.5 * wL);

    // Breath: slowest when idle, almost still when thinking.
    const motion = reduced ? 0.15 : 1;
    this.breath += dt * Math.PI * 2 * 0.17 * (reduced ? 0.5 : 1);
    const breathAmp = (0.022 * wI + 0.012 * wL + 0.006 * wT + 0.01 * wS) * (reduced ? 0.4 : 1);
    const target =
      1 +
      Math.sin(this.breath) * breathAmp +
      0.04 * inE +
      0.07 * outE +
      0.16 * kick +
      0.04 * this.lowEnv * wS -
      0.06 * wT;

    if (reduced) {
      f.scale = approach(f.scale, target, dt, 0.5);
      this.velocity = 0;
    } else {
      // Semi-implicit Euler, sub-stepped so a long frame cannot blow the spring up.
      const steps = Math.max(1, Math.ceil(dt / 0.012));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        this.velocity += ((target - f.scale) * SPRING_K - this.velocity * SPRING_C) * h;
        f.scale += this.velocity * h;
      }
    }

    f.disp = Math.min(0.11, (0.024 * wI + 0.028 * wL + 0.02 * wT + 0.03 * wS + 0.04 * inE + 0.06 * outE + 0.07 * kick) * (reduced ? 0.5 : 1));
    f.dispFreq = 1.1 + 0.5 * f.high;

    f.wobble += dt * motion * (0.16 + 0.12 * wT + 0.9 * inE + 1.5 * outE);
    f.flow += dt * motion * (0.22 + 0.75 * wT + 0.55 * outE + 0.3 * inE);
    f.swirl += dt * motion * 1.3 * wT;
    this.twistNow = approach(this.twistNow, wT, dt, 0.5);
    f.twist = this.twistNow;

    f.warm = 0.75 * wS - 0.65 * wL + 0.15 * wI - 0.15 * wT;
    f.glow = Math.min(1, 0.26 * wI + 0.34 * wL + 0.3 * wT + 0.42 * wS + 0.55 * energy);
    return f;
  }
}

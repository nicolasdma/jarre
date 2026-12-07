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

/** Envelope time constants, seconds: it follows phrases, not syllables. */
const ATTACK_S = 0.09;
const RELEASE_S = 0.42;
/** State crossfade time constant, seconds (~95% in 3τ ≈ 1.8 s). */
const STATE_S = 0.6;
/**
 * The pulse the size follows: quicker than the envelopes above so the circle
 * visibly swells and eases back with the voice's phrases and stresses, but
 * still smooth (no single-sample jumps; the spring rounds it off).
 */
const PULSE_ATTACK_S = 0.05;
const PULSE_RELEASE_S = 0.2;
/** Size spring: stiffness and damping (ζ ≈ 0.76: settles softly, no overshoot you can see). */
const SPRING_K = 140;
const SPRING_C = 18;
/** How far the voice swells it: about 0.96 between phrases to 1.10 at a loud peak. */
const PULSE_OUT = 0.1;
/** Accent gain over a slower mean of the pulse (its time constant, seconds). */
const ACCENT_MEAN_S = 0.7;
const ACCENT_OUT = 0.2;
/** Listening: a steady, attentive size, not driven by the person's voice. */
const LISTEN_SCALE = 0.012;
/** The orb is born a little small and settles into place. */
const BIRTH_SCALE = 0.86;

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
  private outEnv = 0;
  private lowEnv = 0;
  private highEnv = 0;
  private outPulse = 0;
  private outMean = 0;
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
    // Only the AI's own voice moves the orb (owner, 2026-12-07: it reacts to
    // its own voice, never to the person's). `levels.input` is ignored.
    this.outEnv = envelope(this.outEnv, levels.output * gain, dt);
    this.lowEnv = envelope(this.lowEnv, levels.low * gain, dt);
    this.highEnv = envelope(this.highEnv, levels.high * gain, dt);
    const outE = this.outEnv * (wS + 0.35 * wI);
    f.high = this.highEnv * wS;

    // The pulse: the AI voice's level on a quick, eased envelope.
    const outNow = levels.output * gain;
    this.outPulse = approach(this.outPulse, outNow, dt, outNow > this.outPulse ? PULSE_ATTACK_S : PULSE_RELEASE_S);
    const outP = this.outPulse * (wS + 0.35 * wI);
    // Accents: the pulse above its own slower mean, so the stressed parts of a
    // phrase swell a little more and the soft ones ease back, inside a phrase.
    this.outMean = approach(this.outMean, this.outPulse, dt, ACCENT_MEAN_S);
    const outAcc = Math.max(-0.08, Math.min(0.3, this.outPulse - this.outMean)) * wS;
    // Brightness and light follow the pulse too, in real time.
    const energy = Math.min(1, outP);
    f.energy = energy;

    // Breath: slow when idle, almost still when thinking. The AI's voice swells
    // it up and lets it ease back a little below rest between phrases.
    // Listening: a steady, attentive cue (a hair larger, a little livelier),
    // the same whether the person talks or not.
    const motion = reduced ? 0.15 : 1;
    this.breath += dt * Math.PI * 2 * 0.12 * (reduced ? 0.5 : 1);
    const breathAmp = (0.015 * wI + 0.012 * wL + 0.005 * wT + 0.008 * wS) * (reduced ? 0.4 : 1);
    const target =
      1 -
      0.02 * wS +
      LISTEN_SCALE * wL +
      Math.sin(this.breath) * breathAmp +
      PULSE_OUT * outP +
      ACCENT_OUT * outAcc +
      0.012 * this.lowEnv * wS -
      0.025 * wT;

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

    // A barely-there ripple of the outline (only the looks that have one read it).
    f.disp = Math.min(0.03, (0.006 * wI + 0.008 * wL + 0.005 * wT + 0.008 * wS + 0.016 * outE) * (reduced ? 0.5 : 1));
    f.dispFreq = 1.0 + 0.3 * f.high;

    // The clouds always drift, a little livelier while listening, faster while
    // thinking, and they rush with the AI's voice in real time (on the pulse).
    f.wobble += dt * motion * (0.09 + 0.03 * wL + 0.05 * wT + 0.35 * outP);
    f.flow += dt * motion * (0.6 + 0.15 * wL + 0.5 * wT + 1.3 * outP);
    f.swirl += dt * motion * 0.5 * wT;
    this.twistNow = approach(this.twistNow, wT, dt, 0.8);
    f.twist = this.twistNow;

    f.warm = 0.75 * wS - 0.65 * wL + 0.15 * wI - 0.15 * wT;
    f.glow = Math.min(1, 0.25 * wI + 0.32 * wL + 0.28 * wT + 0.38 * wS + 0.4 * energy);
    return f;
  }
}

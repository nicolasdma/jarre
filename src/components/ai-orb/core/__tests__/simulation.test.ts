import { describe, expect, it } from 'vitest';
import { OrbSimulation, ORB_STATES } from '../simulation';
import { emptyLevels, rmsToLevel, type OrbLevels } from '../levels';

const DT = 1 / 60;

function run(sim: OrbSimulation, seconds: number, levels: OrbLevels = emptyLevels()) {
  const frames = Math.round(seconds / DT);
  for (let i = 0; i < frames; i++) sim.step(DT, levels);
  return sim.frame;
}

function weightSum(sim: OrbSimulation): number {
  return ORB_STATES.reduce((s, k) => s + sim.frame.weights[k], 0);
}

describe('OrbSimulation', () => {
  it('keeps the state weights summing to 1 through every change', () => {
    const sim = new OrbSimulation('idle');
    for (const s of ['listening', 'thinking', 'speaking', 'idle'] as const) {
      sim.setState(s);
      for (let i = 0; i < 40; i++) {
        sim.step(DT, emptyLevels());
        expect(weightSum(sim)).toBeCloseTo(1, 6);
      }
    }
  });

  it('crossfades instead of switching: no frame jumps on a state change', () => {
    const sim = new OrbSimulation('listening');
    run(sim, 3);
    sim.setState('speaking');
    let prevWarm = sim.frame.warm;
    let prevScale = sim.frame.scale;
    for (let i = 0; i < 120; i++) {
      sim.step(DT, emptyLevels());
      expect(Math.abs(sim.frame.warm - prevWarm)).toBeLessThan(0.06);
      expect(Math.abs(sim.frame.scale - prevScale)).toBeLessThan(0.02);
      prevWarm = sim.frame.warm;
      prevScale = sim.frame.scale;
    }
    expect(sim.frame.weights.speaking).toBeGreaterThan(0.9);
  });

  it('is born small and swells into place', () => {
    const sim = new OrbSimulation('idle');
    expect(sim.frame.scale).toBeLessThan(0.9);
    run(sim, 2);
    expect(sim.frame.scale).toBeGreaterThan(0.95);
  });

  it('reacts to the AI voice while speaking, never to the person', () => {
    const speaking = new OrbSimulation('speaking');
    run(speaking, 2);
    const quiet = speaking.frame.scale;
    run(speaking, 0.4, { input: 0, output: 0.8, low: 0.5, mid: 0.5, high: 0.3 });
    expect(speaking.frame.energy).toBeGreaterThan(0.5);
    // A visible swell with the voice, eased, and bounded.
    expect(speaking.frame.scale).toBeGreaterThan(quiet + 0.05);
    expect(speaking.frame.scale).toBeLessThan(1.16);

    const ignoresPerson = new OrbSimulation('speaking');
    run(ignoresPerson, 2);
    run(ignoresPerson, 0.1, { input: 0.8, output: 0, low: 0, mid: 0, high: 0 });
    expect(ignoresPerson.frame.energy).toBeLessThan(0.05);
  });

  it('pulses with the voice: swells on each phrase and eases back in the pauses', () => {
    const sim = new OrbSimulation('speaking');
    run(sim, 2);
    const voice: OrbLevels = { input: 0, output: 0.7, low: 0.4, mid: 0.4, high: 0.2 };
    for (let phrase = 0; phrase < 3; phrase++) {
      run(sim, 0.5, voice);
      const up = sim.frame.scale;
      run(sim, 0.5);
      const down = sim.frame.scale;
      expect(up - down).toBeGreaterThan(0.06);
      expect(up).toBeLessThan(1.16);
      expect(down).toBeGreaterThan(0.93);
    }
  });

  it('never follows the person: listening with or without their voice looks the same', () => {
    const silent = new OrbSimulation('listening');
    const talking = new OrbSimulation('listening');
    run(silent, 2);
    run(talking, 2);
    const person: OrbLevels = { input: 0.8, output: 0, low: 0.4, mid: 0.4, high: 0.2 };
    for (let phrase = 0; phrase < 3; phrase++) {
      run(silent, 0.5);
      run(talking, 0.5, person);
      expect(talking.frame.energy).toBe(0);
      expect(talking.frame.scale).toBeCloseTo(silent.frame.scale, 6);
      expect(talking.frame.flow).toBeCloseTo(silent.frame.flow, 6);
      run(silent, 0.5);
      run(talking, 0.5);
    }
  });

  it('thinking ignores audio and twists inside', () => {
    const sim = new OrbSimulation('thinking');
    run(sim, 3, { input: 0.9, output: 0.9, low: 0.5, mid: 0.5, high: 0.5 });
    expect(sim.frame.energy).toBeLessThan(0.05);
    expect(sim.frame.twist).toBeGreaterThan(0.9);
  });

  it('settles back after the voice stops (release)', () => {
    const sim = new OrbSimulation('speaking');
    run(sim, 2);
    run(sim, 0.3, { input: 0, output: 0.9, low: 0.5, mid: 0.5, high: 0.3 });
    run(sim, 2);
    expect(sim.frame.energy).toBeLessThan(0.02);
  });

  it('reduced motion moves far less on the same voice', () => {
    const loud: OrbLevels = { input: 0, output: 0.9, low: 0.5, mid: 0.5, high: 0.4 };
    const full = new OrbSimulation('speaking');
    const reduced = new OrbSimulation('speaking', { reducedMotion: true });
    run(full, 2);
    run(reduced, 2);
    const f0 = full.frame.flow;
    const r0 = reduced.frame.flow;
    run(full, 1, loud);
    run(reduced, 1, loud);
    expect(reduced.frame.energy).toBeLessThan(full.frame.energy * 0.5);
    expect(reduced.frame.flow - r0).toBeLessThan((full.frame.flow - f0) * 0.3);
  });

  it('survives a huge frame gap without blowing up', () => {
    const sim = new OrbSimulation('speaking');
    sim.step(5, { input: 0, output: 1, low: 1, mid: 1, high: 1 });
    expect(Number.isFinite(sim.frame.scale)).toBe(true);
    expect(sim.frame.scale).toBeGreaterThan(0.3);
    expect(sim.frame.scale).toBeLessThan(1.6);
  });
});

describe('rmsToLevel', () => {
  it('maps silence to 0 and loud speech to 1, on a dB scale', () => {
    expect(rmsToLevel(0)).toBe(0);
    expect(rmsToLevel(10 ** (-60 / 20))).toBe(0);
    expect(rmsToLevel(10 ** (-6 / 20))).toBe(1);
    const mid = rmsToLevel(10 ** (-30 / 20));
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
  });
});

/**
 * Audio levels for the voice orb, read from Web Audio AnalyserNodes.
 *
 * Framework-agnostic: no React, no app imports. The orb calls the source once
 * per frame with a reused object; nothing is allocated per frame.
 */

/** What the orb reads every frame. All values 0..1, raw (the orb smooths them). */
export interface OrbLevels {
  /** The person's voice (mic). */
  input: number;
  /** The AI's voice (playback). */
  output: number;
  /** Frequency bands of the louder of the two voices. */
  low: number;
  mid: number;
  high: number;
}

/** Fills `out` with this frame's levels. */
export type OrbLevelsSource = (out: OrbLevels) => void;

export function emptyLevels(): OrbLevels {
  return { input: 0, output: 0, low: 0, mid: 0, high: 0 };
}

/** The analyser is usable: present and its context not closed. */
function live(node: AnalyserNode | null | undefined): node is AnalyserNode {
  return !!node && node.context.state !== 'closed';
}

/** Silence floor and full-scale for speech, in dBFS. Speech RMS sits around -40..-12 dBFS. */
const FLOOR_DB = -48;
const CEIL_DB = -12;

/** RMS of a time-domain buffer mapped to 0..1 on a dB scale (perceptual, not linear). */
export function rmsToLevel(rms: number): number {
  if (rms <= 1e-7) return 0;
  const db = 20 * Math.log10(rms);
  const v = (db - FLOOR_DB) / (CEIL_DB - FLOOR_DB);
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

interface Reader {
  node: AnalyserNode | null;
  time: Float32Array<ArrayBuffer>;
  freq: Uint8Array<ArrayBuffer>;
}

function reader(): Reader {
  return { node: null, time: new Float32Array(0), freq: new Uint8Array(0) };
}

/** Points the reader at `node`, resizing its buffers only when the node changes size. */
function attach(r: Reader, node: AnalyserNode): void {
  if (r.node === node && r.time.length === node.fftSize) return;
  r.node = node;
  if (r.time.length !== node.fftSize) r.time = new Float32Array(node.fftSize);
  if (r.freq.length !== node.frequencyBinCount) r.freq = new Uint8Array(node.frequencyBinCount);
}

function rmsOf(r: Reader): number {
  const node = r.node!;
  node.getFloatTimeDomainData(r.time);
  let sum = 0;
  const t = r.time;
  for (let i = 0; i < t.length; i++) sum += t[i] * t[i];
  return Math.sqrt(sum / t.length);
}

/** Mean of the byte spectrum between two frequencies, 0..1, remapped so speech spans the range. */
function band(r: Reader, fromHz: number, toHz: number): number {
  const node = r.node!;
  const hzPerBin = node.context.sampleRate / node.fftSize;
  const n = r.freq.length;
  let a = Math.max(1, Math.floor(fromHz / hzPerBin));
  let b = Math.min(n - 1, Math.ceil(toHz / hzPerBin));
  if (b < a) b = a;
  if (a >= n) a = n - 1;
  let sum = 0;
  for (let i = a; i <= b; i++) sum += r.freq[i];
  const mean = sum / ((b - a + 1) * 255);
  // Byte bins span minDecibels..maxDecibels (-100..-30 dB by default): speech lives in the top half.
  const v = (mean - 0.42) / 0.5;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export interface AnalyserLevelsOptions {
  /** The mic analyser, read every frame (a getter, so it can change or close). */
  input?: () => AnalyserNode | null;
  /** The AI voice analyser, read every frame. */
  output?: () => AnalyserNode | null;
}

/**
 * Levels from one or two AnalyserNodes. Getters, not nodes: a voice session
 * creates and closes its playback context during the call, and the orb always
 * reads the current one.
 */
export function createAnalyserLevels(options: AnalyserLevelsOptions): OrbLevelsSource {
  const inR = reader();
  const outR = reader();
  return (out) => {
    const inNode = options.input?.();
    const outNode = options.output?.();
    let inRms = 0;
    let outRms = 0;
    if (live(inNode)) {
      attach(inR, inNode);
      inRms = rmsOf(inR);
    }
    if (live(outNode)) {
      attach(outR, outNode);
      outRms = rmsOf(outR);
    }
    out.input = rmsToLevel(inRms);
    out.output = rmsToLevel(outRms);
    const loud = outRms >= inRms ? (live(outNode) ? outR : null) : live(inNode) ? inR : null;
    if (loud && Math.max(inRms, outRms) > 1e-5) {
      loud.node!.getByteFrequencyData(loud.freq);
      out.low = band(loud, 80, 400);
      out.mid = band(loud, 400, 2000);
      out.high = band(loud, 2000, 6000);
    } else {
      out.low = out.mid = out.high = 0;
    }
  };
}

/**
 * An AnalyserNode over a MediaStream (the mic a voice session already opened):
 * no second capture, only a tap on the same stream. `dispose` closes the
 * context it created.
 */
export function createStreamAnalyser(stream: MediaStream, context?: AudioContext): { analyser: AnalyserNode; dispose: () => void } {
  const ctx = context ?? new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.5;
  source.connect(analyser);
  return {
    analyser,
    dispose: () => {
      source.disconnect();
      if (!context) ctx.close().catch(() => {});
    },
  };
}

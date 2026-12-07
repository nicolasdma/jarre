/**
 * DEV ONLY: a synthetic voice for the orb preview. A glottal buzz through three
 * formant filters, shaped into syllables, phrases and pauses with a falling
 * pitch contour, plus short fricative bursts: no words, but the loudness and
 * spectrum move like speech, so the orb reacts as it would to a real voice.
 * No files, no network, no API.
 */

const VOWELS: [number, number, number][] = [
  [800, 1200, 2500], // a
  [450, 1900, 2550], // e
  [300, 2300, 3000], // i
  [500, 900, 2400], // o
  [330, 850, 2300], // u
];

export class SampleVoice {
  readonly analyser: AnalyserNode;
  private ctx: AudioContext;
  private master: GainNode;
  private env: GainNode;
  private fric: GainNode;
  private osc: OscillatorNode;
  private noise: AudioBufferSourceNode;
  private formants: BiquadFilterNode[];
  private timer: ReturnType<typeof setInterval> | null = null;
  private cursor = 0;
  private phraseLeft = 0;
  private basePitch: number;

  constructor(ctx: AudioContext, basePitch = 125) {
    this.ctx = ctx;
    this.basePitch = basePitch;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.6;
    this.master = ctx.createGain();
    this.master.gain.value = 0.35;
    this.env = ctx.createGain();
    this.env.gain.value = 0;
    this.fric = ctx.createGain();
    this.fric.gain.value = 0;

    this.osc = ctx.createOscillator();
    this.osc.type = 'sawtooth';
    this.osc.frequency.value = basePitch;
    this.formants = [0, 1, 2].map((i) => {
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = VOWELS[0][i];
      f.Q.value = i === 0 ? 6 : 9;
      const g = ctx.createGain();
      g.gain.value = [1, 0.55, 0.3][i];
      this.osc.connect(f);
      f.connect(g);
      g.connect(this.env);
      return f;
    });

    const len = ctx.sampleRate;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = ctx.createBufferSource();
    this.noise.buffer = buf;
    this.noise.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3500;
    this.noise.connect(hp);
    hp.connect(this.fric);

    this.env.connect(this.analyser);
    this.fric.connect(this.analyser);
    this.analyser.connect(this.master);
    this.master.connect(ctx.destination);
    this.osc.start();
    this.noise.start();
  }

  setAudible(audible: boolean): void {
    this.master.gain.setTargetAtTime(audible ? 0.35 : 0, this.ctx.currentTime, 0.05);
  }

  get speaking(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer) return;
    this.cursor = this.ctx.currentTime + 0.05;
    this.phraseLeft = 0;
    this.schedule();
    this.timer = setInterval(() => this.schedule(), 200);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const t = this.ctx.currentTime;
    this.env.gain.cancelScheduledValues(t);
    this.fric.gain.cancelScheduledValues(t);
    this.env.gain.setTargetAtTime(0, t, 0.04);
    this.fric.gain.setTargetAtTime(0, t, 0.02);
  }

  dispose(): void {
    this.stop();
    this.osc.stop();
    this.noise.stop();
    this.master.disconnect();
  }

  /** Schedules syllables up to one second ahead. */
  private schedule(): void {
    const horizon = this.ctx.currentTime + 1;
    while (this.cursor < horizon) {
      if (this.phraseLeft <= 0) {
        this.cursor += 0.35 + Math.random() * 0.6; // breath between phrases
        this.phraseLeft = 5 + Math.floor(Math.random() * 10);
        this.phraseLength = this.phraseLeft;
      }
      this.syllable(this.cursor);
      this.phraseLeft--;
    }
  }

  private phraseLength = 1;

  private syllable(t: number): void {
    const dur = 0.11 + Math.random() * 0.17;
    const progress = 1 - this.phraseLeft / this.phraseLength;
    const pitch = this.basePitch * (1.18 - 0.3 * progress) * (0.94 + Math.random() * 0.12);
    const stress = Math.random() < 0.3 ? 1 : 0.55 + Math.random() * 0.3;
    const vowel = VOWELS[Math.floor(Math.random() * VOWELS.length)];

    if (Math.random() < 0.3) {
      this.fric.gain.setTargetAtTime(0.25 * stress, t, 0.01);
      this.fric.gain.setTargetAtTime(0, t + 0.05, 0.015);
      t += 0.05;
    }
    this.osc.frequency.setTargetAtTime(pitch, t, 0.03);
    this.formants.forEach((f, i) => f.frequency.setTargetAtTime(vowel[i], t, 0.025));
    this.env.gain.setTargetAtTime(0.9 * stress, t, 0.018);
    this.env.gain.setTargetAtTime(0.015, t + dur * 0.7, 0.03);
    this.cursor = t + dur;
  }
}

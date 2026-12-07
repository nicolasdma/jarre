/**
 * mountVoiceOrb: the AI's face. One call puts a calm, audio-reactive orb
 * (a flat circle of drifting clouds, or a pearl of light) inside any element,
 * and returns a small controller.
 *
 *   const orb = mountVoiceOrb(el, { state: 'idle', levels });
 *   orb.setState('speaking');
 *   orb.destroy();
 *
 * WebGL2 when it can; a CSS gradient orb when it cannot (same motion).
 * Pauses itself when the tab is hidden or the element is off screen, caps the
 * pixel ratio, lowers its internal resolution if frames run long, and
 * survives a lost WebGL context.
 */

import { emptyLevels, type OrbLevelsSource } from './levels';
import { ORB_STYLES, PEARL_PALETTE, AMBER_PALETTE, SUN_PALETTE, resolvePalette, type OrbStyleId, type VoiceOrbPalette } from './palette';
import { OrbSimulation, type VoiceOrbState } from './simulation';
import { WebGLOrbRenderer, type OrbLayout } from './webgl-renderer';
import { CssOrbRenderer } from './css-renderer';
import type { VoiceOrbLook } from './shader';

export interface VoiceOrbOptions {
  state?: VoiceOrbState;
  /** Called once per frame to read audio levels. Omit for a silent orb. */
  levels?: OrbLevelsSource | null;
  /** A ready design: 'a' amber sky (default), 'b' tide sky, 'c' pearl. Read once, at mount. */
  style?: OrbStyleId;
  /** The material, if not using `style`: 'sky' or 'pearl'. Read once, at mount. */
  look?: VoiceOrbLook;
  /** Colors over the style's own. */
  palette?: Partial<VoiceOrbPalette>;
  /** Size and position. Default: centered, a third of the short side as radius. */
  layout?: Partial<OrbLayout>;
  /** Device pixel ratio cap (default 1.5: the orb is soft, more pixels buy nothing visible). */
  maxPixelRatio?: number;
  /** Lowest internal resolution the adaptive quality may fall to, as a fraction (default 0.55). */
  minRenderScale?: number;
  /** 'auto' follows prefers-reduced-motion (default). */
  reducedMotion?: boolean | 'auto';
  /** Force the CSS fallback (tests, or a host that wants no WebGL). */
  forceFallback?: boolean;
}

export interface VoiceOrbStats {
  renderer: 'webgl2' | 'css';
  /** Frames measured in the window. */
  frames: number;
  /** requestAnimationFrame interval, ms. */
  intervalAvg: number;
  intervalP95: number;
  /** Main-thread time to step and submit a frame, ms. */
  cpuAvg: number;
  /** Drawing buffer size and the internal resolution scale. */
  width: number;
  height: number;
  renderScale: number;
  pixelRatio: number;
  /** The orb right now: its size multiplier and reactive energy (0..1). */
  scale: number;
  energy: number;
}

export interface VoiceOrbController {
  readonly renderer: 'webgl2' | 'css';
  setState(state: VoiceOrbState): void;
  setLevels(levels: OrbLevelsSource | null): void;
  setLayout(layout: Partial<OrbLayout>): void;
  setPalette(palette: Partial<VoiceOrbPalette>): void;
  setReducedMotion(reduced: boolean | 'auto'): void;
  stats(): VoiceOrbStats;
  /**
   * Diagnostic: draws `frames` frames back to back, waiting for the GPU after
   * each, and returns milliseconds per frame (null without WebGL). Blocks the
   * main thread while it runs: for measurement only.
   */
  benchmark(frames?: number): number | null;
  destroy(): void;
}

const DEFAULT_LAYOUT: OrbLayout = { radius: 0.26, x: 0.5, y: 0.5 };
const WINDOW = 120;
/** Below ~45 fps for this long, the internal resolution steps down. */
const SLOW_INTERVAL_MS = 22;
const SLOW_FRAMES = 90;

export function supportsWebGL2(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

export function mountVoiceOrb(container: HTMLElement, options: VoiceOrbOptions = {}): VoiceOrbController {
  const motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reducedSetting: boolean | 'auto' = options.reducedMotion ?? 'auto';
  const isReduced = () => (reducedSetting === 'auto' ? !!motionQuery?.matches : reducedSetting);

  const sim = new OrbSimulation(options.state ?? 'idle', { reducedMotion: isReduced() });
  const style = options.style ? ORB_STYLES[options.style] : null;
  const look: VoiceOrbLook = style?.look ?? options.look ?? 'sun';
  const basePalette = style?.palette ?? (look === 'pearl' ? PEARL_PALETTE : look === 'sky' ? AMBER_PALETTE : SUN_PALETTE);
  let palette = resolvePalette(options.palette, basePalette);
  let layout: OrbLayout = { ...DEFAULT_LAYOUT, ...(options.layout ?? {}) };
  let levelsSource: OrbLevelsSource | null = options.levels ?? null;
  const levels = emptyLevels();
  const maxDpr = options.maxPixelRatio ?? 1.5;
  const minScale = options.minRenderScale ?? 0.55;

  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';

  // ---- Renderer ----
  let canvas: HTMLCanvasElement | null = null;
  let gl: WebGLOrbRenderer | null = null;
  let css: CssOrbRenderer | null = null;
  if (!options.forceFallback) {
    canvas = document.createElement('canvas');
    canvas.setAttribute('data-voice-orb', 'webgl2');
    canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block' });
    gl = WebGLOrbRenderer.create(canvas, palette, look);
    if (gl) container.appendChild(canvas);
    else canvas = null;
  }
  if (!gl) css = new CssOrbRenderer(container, palette, look);
  const rendererKind: 'webgl2' | 'css' = gl ? 'webgl2' : 'css';

  // ---- Size ----
  let cssW = container.clientWidth;
  let cssH = container.clientHeight;
  let renderScale = 1;
  let bufW = 0;
  let bufH = 0;
  const pixelRatio = () => Math.min(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, maxDpr);
  function fitBuffer(): void {
    if (!canvas) return;
    const k = pixelRatio() * renderScale;
    const w = Math.max(1, Math.round(cssW * k));
    const h = Math.max(1, Math.round(cssH * k));
    if (w !== bufW || h !== bufH) {
      canvas.width = bufW = w;
      canvas.height = bufH = h;
    }
  }
  fitBuffer();
  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
        cssW = container.clientWidth;
        cssH = container.clientHeight;
        fitBuffer();
        if (!running) renderOnce();
      })
    : null;
  resizeObserver?.observe(container);

  // ---- Timing stats (preallocated rings) ----
  const intervals = new Float32Array(WINDOW);
  const cpu = new Float32Array(WINDOW);
  let statIndex = 0;
  let statCount = 0;
  let slowStreak = 0;
  let warmup = 30;
  let bestInterval = Infinity;

  // ---- Loop ----
  let raf = 0;
  let last = 0;
  let running = false;
  let hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  let offscreen = false;
  let contextLost = false;
  let destroyed = false;

  function draw(): void {
    if (gl) gl.draw(sim.frame, layout, bufW, bufH);
    else css?.draw(sim.frame, layout, cssW, cssH);
  }

  function renderOnce(): void {
    if (destroyed || contextLost) return;
    draw();
  }

  function tick(now: number): void {
    raf = 0;
    if (!running) return;
    const start = performance.now();
    const dt = last ? (now - last) / 1000 : 1 / 60;
    if (last) {
      const interval = now - last;
      intervals[statIndex] = interval;
      // The display's own pace (60, 120, or 30 in iOS Low Power Mode): only
      // frames slower than that pace count against the resolution.
      if (interval > 4 && interval < bestInterval) bestInterval = interval;
      const slow = interval > Math.max(SLOW_INTERVAL_MS, bestInterval * 1.45);
      if (warmup > 0) {
        warmup--;
      } else if (gl && slow && renderScale > minScale) {
        if (++slowStreak >= SLOW_FRAMES) {
          renderScale = Math.max(minScale, renderScale * 0.85);
          slowStreak = 0;
          warmup = 30;
          fitBuffer();
        }
      } else if (!slow) {
        slowStreak = Math.max(0, slowStreak - 1);
      }
    }
    last = now;

    if (levelsSource) levelsSource(levels);
    else levels.input = levels.output = levels.low = levels.mid = levels.high = 0;
    sim.step(dt, levels);
    draw();

    cpu[statIndex] = performance.now() - start;
    statIndex = (statIndex + 1) % WINDOW;
    if (statCount < WINDOW) statCount++;
    raf = requestAnimationFrame(tick);
  }

  function updateRunning(): void {
    const should = !destroyed && !hidden && !offscreen && !contextLost;
    if (should === running) return;
    running = should;
    if (running) {
      last = 0;
      warmup = 30;
      raf = requestAnimationFrame(tick);
    } else if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  const onVisibility = () => {
    hidden = document.visibilityState === 'hidden';
    updateRunning();
  };
  document.addEventListener('visibilitychange', onVisibility);

  const intersection = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        offscreen = !entry.isIntersecting;
        updateRunning();
      })
    : null;
  intersection?.observe(container);

  const onMotion = () => sim.setReducedMotion(isReduced());
  motionQuery?.addEventListener?.('change', onMotion);

  const onLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    updateRunning();
  };
  const onRestored = () => {
    try {
      gl?.init();
      contextLost = false;
      updateRunning();
    } catch {
      // Stays paused: a context that cannot rebuild its program draws nothing.
    }
  };
  canvas?.addEventListener('webglcontextlost', onLost);
  canvas?.addEventListener('webglcontextrestored', onRestored);

  updateRunning();
  renderOnce();

  return {
    renderer: rendererKind,
    setState(state) {
      sim.setState(state);
    },
    setLevels(source) {
      levelsSource = source;
    },
    setLayout(next) {
      layout = { ...layout, ...next };
      if (!running) renderOnce();
    },
    setPalette(next) {
      palette = resolvePalette(next, basePalette);
      gl?.setPalette(palette);
      css?.setPalette(palette);
      if (!running) renderOnce();
    },
    setReducedMotion(reduced) {
      reducedSetting = reduced;
      sim.setReducedMotion(isReduced());
    },
    stats() {
      const n = statCount;
      const iv = Array.from(intervals.subarray(0, n)).sort((a, b) => a - b);
      let sumI = 0;
      let sumC = 0;
      for (let i = 0; i < n; i++) {
        sumI += intervals[i];
        sumC += cpu[i];
      }
      return {
        renderer: rendererKind,
        frames: n,
        intervalAvg: n ? sumI / n : 0,
        intervalP95: n ? iv[Math.min(n - 1, Math.floor(n * 0.95))] : 0,
        cpuAvg: n ? sumC / n : 0,
        width: bufW,
        height: bufH,
        renderScale,
        pixelRatio: pixelRatio(),
        scale: sim.frame.scale,
        energy: sim.frame.energy,
      };
    },
    benchmark(frames = 60) {
      if (!gl || contextLost) return null;
      const ctx = gl.context;
      const px = new Uint8Array(4);
      // One synchronous read per frame: the GPU must finish each draw before the next.
      ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
      const t0 = performance.now();
      for (let i = 0; i < frames; i++) {
        gl.draw(sim.frame, layout, bufW, bufH);
        ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
      }
      return (performance.now() - t0) / frames;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      updateRunning();
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery?.removeEventListener?.('change', onMotion);
      resizeObserver?.disconnect();
      intersection?.disconnect();
      canvas?.removeEventListener('webglcontextlost', onLost);
      canvas?.removeEventListener('webglcontextrestored', onRestored);
      gl?.dispose();
      canvas?.remove();
      css?.dispose();
    },
  };
}

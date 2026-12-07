/**
 * The orb in WebGL2: one program, one full-screen triangle, no buffers.
 * Uniform locations are looked up once; a frame only sets floats.
 */

import { FRAGMENT_SHADERS, VERTEX_SHADER, type VoiceOrbLook } from './shader';
import { hexToRgb, type VoiceOrbPalette } from './palette';
import type { OrbFrame } from './simulation';

export interface OrbLayout {
  /** Base radius as a fraction of the container's short side. */
  radius: number;
  /** Center, as fractions of the container (0..1, from the left and from the top). */
  x: number;
  y: number;
}

const UNIFORMS = [
  'uRes', 'uCenter', 'uRadius', 'uScale', 'uDisp', 'uDispFreq', 'uWobble', 'uFlow', 'uSwirl', 'uTwist',
  'uEnergy', 'uWarm', 'uGlow', 'uHigh', 'uDither', 'uBg', 'uDeep', 'uCool', 'uWarmC', 'uLight', 'uIris',
] as const;
type UniformName = (typeof UNIFORMS)[number];

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('voice-orb: createShader failed');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`voice-orb: shader compile failed: ${log}`);
  }
  return shader;
}

export class WebGLOrbRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private loc = {} as Record<UniformName, WebGLUniformLocation | null>;
  private palette: VoiceOrbPalette;
  private paletteDirty = true;
  private dither = 0;

  static create(canvas: HTMLCanvasElement, palette: VoiceOrbPalette, look: VoiceOrbLook = 'sun'): WebGLOrbRenderer | null {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'default',
    });
    if (!gl) return null;
    const renderer = new WebGLOrbRenderer(gl, palette, FRAGMENT_SHADERS[look]);
    try {
      renderer.init();
    } catch {
      return null;
    }
    return renderer;
  }

  private fragment: string;

  private constructor(gl: WebGL2RenderingContext, palette: VoiceOrbPalette, fragment: string) {
    this.gl = gl;
    this.palette = palette;
    this.fragment = fragment;
  }

  /** Builds the program. Called again after a lost context is restored. */
  init(): void {
    const gl = this.gl;
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compile(gl, gl.FRAGMENT_SHADER, this.fragment);
    const program = gl.createProgram();
    if (!program) throw new Error('voice-orb: createProgram failed');
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`voice-orb: link failed: ${gl.getProgramInfoLog(program)}`);
    }
    this.program = program;
    this.vao = gl.createVertexArray();
    for (const name of UNIFORMS) this.loc[name] = gl.getUniformLocation(program, name);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    this.paletteDirty = true;
  }

  get context(): WebGL2RenderingContext {
    return this.gl;
  }

  setPalette(palette: VoiceOrbPalette): void {
    this.palette = palette;
    this.paletteDirty = true;
  }

  private uploadPalette(): void {
    const gl = this.gl;
    const set = (name: UniformName, hex: string) => {
      const [r, g, b] = hexToRgb(hex);
      gl.uniform3f(this.loc[name], r, g, b);
    };
    set('uBg', this.palette.background);
    set('uDeep', this.palette.deep);
    set('uCool', this.palette.cool);
    set('uWarmC', this.palette.warm);
    set('uLight', this.palette.light);
    set('uIris', this.palette.iris);
    this.paletteDirty = false;
  }

  draw(frame: OrbFrame, layout: OrbLayout, width: number, height: number): void {
    const gl = this.gl;
    if (!this.program || gl.isContextLost()) return;
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    if (this.paletteDirty) this.uploadPalette();

    const shortSide = Math.min(width, height);
    const l = this.loc;
    gl.uniform2f(l.uRes, width, height);
    // Layout fractions → offset from the center in short-side units, +y up (GL).
    gl.uniform2f(l.uCenter, ((layout.x - 0.5) * width) / shortSide, ((0.5 - layout.y) * height) / shortSide);
    gl.uniform1f(l.uRadius, layout.radius);
    gl.uniform1f(l.uScale, frame.scale);
    gl.uniform1f(l.uDisp, frame.disp);
    gl.uniform1f(l.uDispFreq, frame.dispFreq);
    gl.uniform1f(l.uWobble, frame.wobble);
    gl.uniform1f(l.uFlow, frame.flow);
    gl.uniform1f(l.uSwirl, frame.swirl);
    gl.uniform1f(l.uTwist, frame.twist);
    gl.uniform1f(l.uEnergy, frame.energy);
    gl.uniform1f(l.uWarm, frame.warm);
    gl.uniform1f(l.uGlow, frame.glow);
    gl.uniform1f(l.uHigh, frame.high);
    this.dither = (this.dither + 17.31) % 1000;
    gl.uniform1f(l.uDither, this.dither);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    const gl = this.gl;
    if (this.program) gl.deleteProgram(this.program);
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.program = null;
    this.vao = null;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

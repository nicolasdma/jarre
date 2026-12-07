/**
 * The orb without WebGL: layered radial gradients on one element, moved by the
 * same simulation (size, swirl, glow). Self-contained inline styles, so it
 * needs no stylesheet in the host app.
 */

import type { VoiceOrbPalette } from './palette';
import type { OrbFrame } from './simulation';
import type { OrbLayout } from './webgl-renderer';

function alpha(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const n = Number.parseInt(h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export class CssOrbRenderer {
  private root: HTMLDivElement;
  private ball: HTMLDivElement;
  private halo: HTMLDivElement;

  constructor(container: HTMLElement, palette: VoiceOrbPalette) {
    this.root = document.createElement('div');
    this.root.setAttribute('data-voice-orb', 'css');
    Object.assign(this.root.style, { position: 'absolute', inset: '0', overflow: 'hidden' });
    this.halo = document.createElement('div');
    this.ball = document.createElement('div');
    for (const el of [this.halo, this.ball]) {
      Object.assign(el.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        borderRadius: '50%',
        willChange: 'transform, opacity',
        pointerEvents: 'none',
      });
    }
    this.halo.style.filter = 'blur(40px)';
    this.root.append(this.halo, this.ball);
    container.appendChild(this.root);
    this.setPalette(palette);
  }

  setPalette(p: VoiceOrbPalette): void {
    this.root.style.background = `radial-gradient(120% 90% at 50% 42%, ${p.background}, ${p.background} 60%, #000)`;
    this.ball.style.background = [
      `radial-gradient(circle at 34% 28%, ${alpha(p.light, 0.95)} 0%, ${alpha(p.light, 0)} 22%)`,
      `radial-gradient(circle at 70% 72%, ${alpha(p.warm, 0.95)} 0%, ${alpha(p.warm, 0)} 55%)`,
      `radial-gradient(circle at 30% 70%, ${alpha(p.iris, 0.55)} 0%, ${alpha(p.iris, 0)} 45%)`,
      `radial-gradient(circle at 50% 50%, ${p.cool} 0%, ${p.deep} 100%)`,
    ].join(',');
    this.ball.style.boxShadow = `inset 0 0 60px ${alpha(p.light, 0.25)}`;
    this.halo.style.background = `radial-gradient(circle, ${alpha(p.cool, 0.55)} 0%, ${alpha(p.warm, 0.25)} 45%, ${alpha(p.warm, 0)} 70%)`;
  }

  draw(frame: OrbFrame, layout: OrbLayout, width: number, height: number): void {
    const size = 2 * layout.radius * Math.min(width, height);
    const x = layout.x * width - size / 2;
    const y = layout.y * height - size / 2;
    const s = frame.scale * (1 + frame.disp * 0.5);
    for (const el of [this.ball, this.halo]) {
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
    }
    this.ball.style.transform = `translate(${x}px,${y}px) rotate(${(frame.flow * 40 + frame.swirl * 57) % 360}deg) scale(${s})`;
    this.halo.style.transform = `translate(${x}px,${y}px) scale(${s * (1.5 + frame.glow * 0.6)})`;
    this.halo.style.opacity = String(0.35 + frame.glow * 0.6);
  }

  dispose(): void {
    this.root.remove();
  }
}

/**
 * The orb without WebGL: one circle of layered gradients, moved by the same
 * simulation (size, a slow drift of the clouds). Self-contained inline styles,
 * so it needs no stylesheet in the host app.
 */

import type { VoiceOrbPalette } from './palette';
import type { VoiceOrbLook } from './shader';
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
  private clouds: HTMLDivElement;
  private look: VoiceOrbLook;

  constructor(container: HTMLElement, palette: VoiceOrbPalette, look: VoiceOrbLook = 'sun') {
    this.look = look;
    this.root = document.createElement('div');
    this.root.setAttribute('data-voice-orb', 'css');
    Object.assign(this.root.style, { position: 'absolute', inset: '0', overflow: 'hidden' });
    this.ball = document.createElement('div');
    this.clouds = document.createElement('div');
    Object.assign(this.ball.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      borderRadius: '50%',
      overflow: 'hidden',
      willChange: 'transform',
      pointerEvents: 'none',
    });
    // The cloud layer is larger than the circle and turns slowly inside it.
    Object.assign(this.clouds.style, { position: 'absolute', inset: '-25%', willChange: 'transform' });
    // The sun's orbiting light: a soft spot that circles inside.
    Object.assign(this.light.style, {
      position: 'absolute',
      left: '29%',
      top: '29%',
      width: '42%',
      height: '42%',
      borderRadius: '50%',
      willChange: 'transform',
    });
    this.ball.appendChild(this.clouds);
    this.ball.appendChild(this.light);
    this.root.appendChild(this.ball);
    container.appendChild(this.root);
    this.setPalette(palette);
  }

  private light = document.createElement('div');

  setPalette(p: VoiceOrbPalette): void {
    this.root.style.background = p.background;
    if (this.look === 'sun') {
      this.ball.style.background = `linear-gradient(180deg, ${p.cool} 0%, ${p.warm} 38%, ${p.warm} 66%, ${p.deep} 112%)`;
      this.clouds.style.background = [
        `radial-gradient(46% 9% at 40% 38%, ${alpha(p.light, 0.75)} 0%, ${alpha(p.light, 0)} 100%)`,
        `radial-gradient(38% 8% at 62% 50%, ${alpha(p.cool, 0.8)} 0%, ${alpha(p.cool, 0)} 100%)`,
        `radial-gradient(44% 8% at 36% 60%, ${alpha(p.cool, 0.6)} 0%, ${alpha(p.cool, 0)} 100%)`,
      ].join(',');
      this.light.style.background = `radial-gradient(circle, ${alpha(p.light, 0.5)} 0%, ${alpha(p.light, 0)} 70%)`;
      this.ball.style.boxShadow = 'none';
      return;
    }
    this.light.style.background = 'none';
    if (this.look === 'pearl') {
      this.ball.style.background = `radial-gradient(circle at 34% 28%, ${p.light} 0%, ${alpha(p.light, 0.85)} 30%, ${p.cool} 70%, ${p.deep} 100%)`;
      this.clouds.style.background = 'none';
      this.ball.style.boxShadow = `0 0 80px ${alpha(p.light, 0.08)}`;
      return;
    }
    this.ball.style.background = `linear-gradient(160deg, ${p.light} 0%, ${p.light} 30%, ${p.cool} 55%, ${p.warm} 78%, ${p.deep} 100%)`;
    this.clouds.style.background = [
      `radial-gradient(40% 18% at 45% 48%, ${alpha('#ffffff', 0.7)} 0%, ${alpha('#ffffff', 0)} 100%)`,
      `radial-gradient(30% 14% at 70% 56%, ${alpha(p.light, 0.55)} 0%, ${alpha(p.light, 0)} 100%)`,
      `radial-gradient(35% 20% at 30% 64%, ${alpha(p.cool, 0.5)} 0%, ${alpha(p.cool, 0)} 100%)`,
    ].join(',');
    this.ball.style.boxShadow = 'none';
  }

  draw(frame: OrbFrame, layout: OrbLayout, width: number, height: number): void {
    const size = 2 * layout.radius * Math.min(width, height);
    const x = layout.x * width - size / 2;
    const y = layout.y * height - size / 2;
    this.ball.style.width = `${size}px`;
    this.ball.style.height = `${size}px`;
    this.ball.style.transform = `translate(${x}px,${y}px) scale(${frame.scale})`;
    const drift = Math.sin(frame.flow * 0.2) * 6;
    this.clouds.style.transform = `translate(${drift}%, ${drift * 0.4}%) rotate(${(frame.swirl * 20) % 360}deg)`;
    const a = frame.wobble * 3;
    this.light.style.transform = `translate(${Math.cos(a) * 52}%, ${-Math.sin(a) * 42}%) scale(${1 + 0.4 * frame.energy})`;
  }

  dispose(): void {
    this.root.remove();
  }
}

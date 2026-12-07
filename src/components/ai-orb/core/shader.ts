/**
 * The orb's shaders (WebGL2 / GLSL ES 3.00): one full-screen triangle, the
 * fragment shader draws everything. The looks share the same uniforms, noise
 * and finish, and differ only in what fills the circle:
 *
 *  - sun:   the default. A flat orange sun with a crisp edge: peach clouds in
 *           sideways strata drift across it, a violet dusk rises from the
 *           bottom, a soft light slowly orbits inside, and a fine film grain.
 *  - sky:   a flat circle with a crisp edge, filled with soft clouds drifting
 *           from a pale top into a saturated bottom, painterly edges between
 *           the masses. No rim, no halo, no light outside the edge.
 *  - pearl: a matte sphere of light, lit from the top left with a wide soft
 *           terminator, a whisper of flow under the surface and a faint
 *           back-light on its shadowed edge. Monochrome.
 *
 * Both: a dithered finish, so dark gradients never band.
 */

export const VERTEX_SHADER = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const PRELUDE = /* glsl */ `#version 300 es
precision highp float;

uniform vec2 uRes;      // drawing buffer, px
uniform vec2 uCenter;   // orb center offset from the screen center, short-side units (+y up)
uniform float uRadius;  // base radius, short-side units
uniform float uScale;
uniform float uDisp;
uniform float uDispFreq;
uniform float uWobble;
uniform float uFlow;
uniform float uSwirl;
uniform float uTwist;
uniform float uEnergy;
uniform float uWarm;
uniform float uGlow;
uniform float uHigh;
uniform float uDither;  // changes every frame: dither pattern
uniform vec3 uBg;
uniform vec3 uDeep;
uniform vec3 uCool;
uniform vec3 uWarmC;
uniform vec3 uLight;
uniform vec3 uIris;

out vec4 outColor;

// 3D simplex noise: Ian McEwan, Stefan Gustavson (Ashima Arts), MIT license.
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

mat2 rot2(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

// Where this pixel is: short-side units, relative to the orb's center.
vec2 orbPoint(out float ss) {
  ss = min(uRes.x, uRes.y);
  vec2 screen = (gl_FragCoord.xy - 0.5 * uRes) / ss;
  return screen - uCenter;
}

// Triangular dither: one 8-bit step of noise, so smooth gradients never band.
vec4 finish(vec3 col) {
  float dn = hash12(gl_FragCoord.xy + uDither) + hash12(gl_FragCoord.xy * 1.37 + uDither * 1.7) - 1.0;
  return vec4(col + dn / 255.0, 1.0);
}
`;

const SKY = PRELUDE + /* glsl */ `
// Big, soft masses: three octaves, the fine ones faint.
float fbm(vec3 p) {
  float a = 0.55, s = 0.0;
  for (int i = 0; i < 3; i++) {
    s += a * snoise(p);
    p = p * 1.97 + vec3(1.7, -2.3, 0.9);
    a *= 0.42;
  }
  return s;
}

void main() {
  float ss;
  vec2 p = orbPoint(ss);
  float R = uRadius * uScale;
  float d = length(p) / R;
  vec3 col = uBg;

  // Crisp edge: a 1.2 px anti-aliased step, nothing outside.
  float mask = 1.0 - smoothstep(1.0 - 1.2 / (R * ss), 1.0, d);
  if (mask > 0.0) {
    vec2 q = p / R;
    // Thinking turns the sky slowly around the center.
    q = rot2(uSwirl * 0.35 + uTwist * 0.25 * (1.0 - dot(q, q))) * q;

    // Clouds drift along the band, and change shape slower than they move.
    float t = uFlow;
    vec2 drift = vec2(t * 0.05, -t * 0.018);
    vec3 cp = vec3(q * 0.72 + drift, t * 0.03);
    vec2 warp = vec2(snoise(cp), snoise(cp + vec3(5.2, 1.3, 2.1)));
    float cloud = fbm(cp * 1.15 + vec3(warp * 0.55, 0.0));
    // A faint finer texture: the watercolor bloom at the borders, not smoke.
    float grain = snoise(vec3(q * 2.6 + warp * 0.6 + drift * 2.0, t * 0.05));

    // The sky's main slope: pale above, saturated below, on a soft diagonal.
    float slope = q.y * 0.80 - q.x * 0.32;
    float h = slope + 0.42 * cloud + 0.06 * grain;

    vec3 sky = mix(uWarmC, uCool, smoothstep(-0.70, 0.05, h));   // saturated -> mid
    sky = mix(sky, uLight, smoothstep(-0.18, 0.55, h));            // mid -> pale
    sky = mix(uDeep, sky, smoothstep(-1.25, -0.55, h));            // deepest at the very bottom

    // A brighter cloud riding the border between the masses.
    float band = exp(-pow((h + 0.02) * 2.6, 2.0));
    float puff = smoothstep(-0.25, 0.55, cloud + 0.25 * grain);
    sky = mix(sky, uLight, band * puff * (0.5 + 0.2 * uEnergy));

    // The voice brightens it a touch.
    sky *= 1.0 + 0.05 * uEnergy;

    col = mix(col, sky, mask);
  }
  outColor = finish(col);
}
`;

const SUN = PRELUDE + /* glsl */ `
float fbmSun(vec3 p) {
  float a = 0.55, s = 0.0;
  for (int i = 0; i < 3; i++) {
    s += a * snoise(p);
    p = p * 2.02 + vec3(3.1, -1.7, 0.6);
    a *= 0.45;
  }
  return s;
}

void main() {
  float ss;
  vec2 p = orbPoint(ss);
  float R = uRadius * uScale;
  float d = length(p) / R;
  vec3 col = uBg;

  // Crisp edge: a 1.2 px anti-aliased step, nothing outside.
  float mask = 1.0 - smoothstep(1.0 - 1.2 / (R * ss), 1.0, d);
  if (mask > 0.0) {
    vec2 q = p / R;
    q = rot2(uSwirl * 0.3 + uTwist * 0.3 * (1.0 - dot(q, q))) * q;
    float t = uFlow;

    // Strata: clouds stretched sideways, drifting across the sun like dusk
    // clouds over a horizon, with a slow swell along them.
    vec3 cp = vec3(q.x * 0.5 - t * 0.11, q.y * 1.25 + 0.12 * sin(q.x * 1.5 + t * 0.21), t * 0.05);
    vec2 warp = vec2(snoise(cp * 0.8), snoise(cp * 0.8 + vec3(4.3, 2.9, 1.1)));
    float cloud = fbmSun(cp + vec3(warp * 0.32, 0.0));

    // The body: the flat orange sun, a touch lighter toward the top.
    vec3 body = mix(uWarmC, mix(uWarmC, uCool, 0.35), smoothstep(-0.6, 0.9, q.y));
    // Dusk: violet rises from the bottom edge, carried by the clouds.
    float dusk = smoothstep(-0.25, -1.05, q.y + 0.22 * cloud);
    body = mix(body, uDeep, dusk * 0.62);
    // Peach clouds in soft strata, and their bright tops.
    body = mix(body, uCool, smoothstep(-0.02, 0.6, cloud + 0.18 * q.y) * 0.7);
    body = mix(body, uLight, smoothstep(0.35, 0.78, cloud + 0.1 * q.y) * 0.5);

    // A soft light that slowly orbits inside, with a faint lime spark: the signature.
    float a = uWobble * 3.0;
    vec2 lc = vec2(cos(a), sin(a) * 0.8) * 0.42;
    float lg = exp(-dot(q - lc, q - lc) * (4.2 - 1.4 * uEnergy));
    body = mix(body, mix(uLight, uIris, 0.18), lg * (0.4 + 0.3 * uEnergy));

    // The voice brightens it.
    body *= 1.0 + 0.07 * uEnergy;

    // Film grain on the sun only: fine, a few percent.
    body += (hash12(gl_FragCoord.xy * 0.73 + floor(uDither)) - 0.5) * 0.045;

    col = mix(col, body, mask);
  }
  outColor = finish(col);
}
`;

const PEARL = PRELUDE + /* glsl */ `
void main() {
  float ss;
  vec2 p = orbPoint(ss);
  float r = length(p);
  vec2 dir = r > 1e-5 ? p / r : vec2(1.0, 0.0);
  float baseR = uRadius * uScale;
  float near = 1.0 - smoothstep(1.2, 1.4, r / baseR);
  float disp = near > 0.0 ? uDisp * snoise(vec3(dir * uDispFreq, uWobble)) * near : 0.0;
  float R = baseR * (1.0 + disp);
  float d = r / R;

  vec3 col = uBg;
  float outside = max(r - R, 0.0) / uRadius;
  col += uLight * exp(-outside * mix(6.5, 4.5, uGlow)) * (0.02 + 0.05 * uGlow);

  float mask = 1.0 - smoothstep(1.0 - 1.4 / (R * ss), 1.0, d);
  if (mask > 0.0) {
    vec2 q = p / R;
    float q2 = min(dot(q, q), 1.0);
    float z = sqrt(1.0 - q2);
    vec3 N = vec3(q, z);

    // Light moving under the surface: a slow, faint bend of the normal.
    vec3 pos = N;
    pos.xy = rot2(uSwirl * 0.4 + uTwist * (1.0 - q2) * 1.2) * pos.xy;
    pos.xz = rot2(uFlow * 0.08) * pos.xz;
    float f = snoise(pos * 0.9 + vec3(0.0, uFlow * 0.07, uFlow * 0.05));
    vec3 Nf = normalize(N + vec3(f * 0.11, f * 0.08, 0.0));

    vec3 L = normalize(vec3(-0.42, 0.58, 0.70));
    float lam = dot(Nf, L);
    // A wide, soft terminator: light wraps around like on a matte pearl.
    float diff = smoothstep(-0.5, 1.0, lam);
    diff = diff * diff * (3.0 - 2.0 * diff);
    float level = 0.78 + 0.08 * uGlow + 0.12 * uEnergy;
    vec3 body = mix(uDeep, uLight * level, diff);
    body += uLight * pow(z, 3.0) * (0.02 + 0.06 * uEnergy);
    float back = pow(1.0 - z, 3.5) * smoothstep(0.1, -0.7, lam);
    body += uLight * back * (0.16 + 0.10 * uGlow);

    col = mix(col, body, mask);
  }
  outColor = finish(col);
}
`;

export type VoiceOrbLook = 'sun' | 'sky' | 'pearl';

export const FRAGMENT_SHADERS: Record<VoiceOrbLook, string> = {
  sun: SUN,
  sky: SKY,
  pearl: PEARL,
};

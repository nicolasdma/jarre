/**
 * The orb's shaders (WebGL2 / GLSL ES 3.00).
 *
 * One full-screen triangle; the fragment shader draws everything:
 *  - background with a soft vignette;
 *  - the silhouette: a circle whose radius is pushed by 3D simplex noise
 *    sampled on the rim direction (no atan, so no seam), plus a fine ripple
 *    driven by the voice's high band;
 *  - the body: an analytic sphere normal inside the disc, and a
 *    domain-warped noise field sampled on that sphere, slowly rotating, so the
 *    color reads as liquid moving inside a volume; thinking twists it into a
 *    vortex around the center;
 *  - light: soft diffuse, two specular lobes, caustic filaments, a core glow
 *    that rises with the voice, and a thin-film rim (fresnel-weighted palette
 *    cycle) that makes it read as glass;
 *  - a halo whose reach and strength follow the energy;
 *  - a soft tone curve and triangular dither (no banding on dark gradients).
 */

export const VERTEX_SHADER = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER = /* glsl */ `#version 300 es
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

void main() {
  float shortSide = min(uRes.x, uRes.y);
  vec2 screen = (gl_FragCoord.xy - 0.5 * uRes) / shortSide;
  vec2 p = screen - uCenter;
  float r = length(p);
  vec2 dir = r > 1e-5 ? p / r : vec2(1.0, 0.0);

  float baseR = uRadius * uScale;

  // ---- Silhouette: noise on the rim direction, faded out far away (cheap, continuous) ----
  float near = 1.0 - smoothstep(1.3, 1.55, r / baseR);
  float n1 = 0.0;
  float disp = 0.0;
  if (near > 0.0) {
    n1 = snoise(vec3(dir * uDispFreq, uWobble));
    float n2 = snoise(vec3(dir * (uDispFreq * 2.1) + 3.1, uWobble * 1.6 + 7.0));
    disp = uDisp * (n1 + n2 * (0.16 + 0.34 * uHigh)) * near;
  }
  float R = baseR * (1.0 + disp);
  float d = r / R;

  // ---- Background ----
  float vig = smoothstep(0.15, 1.25, length(screen));
  vec3 col = uBg * (1.0 - 0.45 * vig);

  // ---- Halo ----
  float outside = max(r - R, 0.0) / uRadius;
  float reach = mix(6.5, 2.6, uGlow);
  float halo = exp(-outside * reach) * (0.12 + 0.6 * uGlow);
  // Halo color turns slowly around the orb (smooth in angle: no rays).
  vec2 hd = rot2(uFlow * 0.07) * dir;
  float side = 0.5 + 0.5 * clamp(uWarm + 0.45 * hd.y, -1.0, 1.0);
  vec3 haloCol = mix(uCool, uWarmC, side);
  haloCol = mix(haloCol, uIris, 0.16 * (0.5 + 0.5 * hd.x));
  col += haloCol * halo;
  // A wide, faint atmosphere so the whole screen belongs to the orb.
  col += mix(uDeep, haloCol, 0.35) * exp(-outside * 1.1) * (0.10 + 0.22 * uGlow);

  // ---- Body ----
  float aa = 1.75 / (R * shortSide);
  float mask = 1.0 - smoothstep(1.0 - aa, 1.0, d);
  if (mask > 0.0) {
    vec2 q = p / R;
    float q2 = min(dot(q, q), 1.0);
    float z = sqrt(1.0 - q2);

    // Thinking: a vortex, strongest at the center.
    float tw = uSwirl + uTwist * (1.0 - q2) * 2.6;
    vec3 pos = vec3(rot2(tw) * q, z);
    pos.xz = rot2(uFlow * 0.12) * pos.xz;
    pos *= 0.85;

    // Big, slow masses of color: ink folding into itself.
    vec3 w = vec3(
      snoise(pos + vec3(0.0, 0.0, uFlow * 0.21)),
      snoise(pos + vec3(5.2, 1.3, -uFlow * 0.17)),
      snoise(pos + vec3(-2.7, 4.1, uFlow * 0.15))
    );
    vec3 wp = pos + 0.62 * w;
    float f = snoise(wp * 0.8 + vec3(0.0, uFlow * 0.1, 0.0));
    float g = snoise(wp * 1.15 - vec3(uFlow * 0.16));
    // Caustic sheets: a soft bright fold where the second field crosses zero.
    float caustic = exp(-g * g * 14.0);

    // Two inks; where they meet, a luminous seam instead of the grey their mix would make.
    float ink = smoothstep(-0.55, 0.55, f + uWarm * 0.55);
    vec3 base = mix(uCool, uWarmC, ink);
    base += mix(uLight, uIris, 0.25) * pow(1.0 - abs(ink * 2.0 - 1.0), 3.0) * 0.14;
    float depth = smoothstep(-0.7, 0.55, w.x + 0.35 * f);
    // Shadows keep the hue (a darker self, tinted by the deep color): no mud where orange meets teal.
    base = mix(base * 0.38 + uDeep * 0.4, base, depth);

    vec3 N = normalize(vec3(q + w.xy * 0.05, z));
    vec3 L = normalize(vec3(-0.45, 0.62, 0.64));
    float diff = 0.62 + 0.38 * dot(N, L);
    float spec = pow(max(dot(N, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 90.0);
    float spec2 = pow(max(dot(N, normalize(vec3(0.55, -0.6, 0.6) + vec3(0.0, 0.0, 1.0))), 0.0), 14.0);
    float fres = pow(1.0 - N.z, 2.6);

    vec3 orb = base * diff;
    orb += mix(base, uLight, 0.55) * caustic * (0.16 + 0.55 * uEnergy) * depth;
    // Light from inside: the voice lights the core.
    orb += mix(uWarmC, uLight, 0.45) * pow(z, 2.5) * (0.05 + 0.4 * uEnergy);

    // Thin-film rim: a slow palette cycle that only lives where the glass turns away.
    float ph = fres * 2.2 + f * 0.6 + uFlow * 0.05;
    vec3 iris = mix(mix(uIris, uCool, 0.5 + 0.5 * sin(ph * 6.2831)), uWarmC, 0.5 + 0.5 * sin(ph * 6.2831 * 0.7 + 2.1));
    orb = mix(orb, orb * 0.4 + iris * 0.95, fres * 0.8);
    orb += uLight * (spec * 0.9 + spec2 * 0.18);
    orb += uLight * smoothstep(0.9, 1.0, d) * 0.08;
    // A touch more saturation: the tone curve below pulls toward grey.
    orb = max(mix(vec3(dot(orb, vec3(0.299, 0.587, 0.114))), orb, 1.18), 0.0);

    col = mix(col, orb, mask);
  }

  // ---- Tone and dither ----
  col = 1.0 - exp(-col * 1.15);
  float dn = hash12(gl_FragCoord.xy + uDither) + hash12(gl_FragCoord.xy * 1.37 + uDither * 1.7) - 1.0;
  col += dn / 255.0;
  outColor = vec4(col, 1.0);
}
`;

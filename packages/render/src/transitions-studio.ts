import { num } from '@clipper/core';
import { registerGpuTransition, simple, T_HEADER } from './transitions';

/** Shaders for the studio transitions (core/registry/builtins-studio.ts). `a` goes out, `b` comes in; y = 1 is the top. */

const NOISE = `
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0)), f.x), f.y);
}
`;

const LIQUID = `${T_HEADER}${NOISE}
void main() {
  float e = easeInOut(u_p);
  vec2 flow = vec2(noise(v_uv * 5.0 + u_p * 2.0), noise(v_uv * 5.0 + 7.3 - u_p * 2.0)) - 0.5;
  vec4 a = A(clamp(v_uv + flow * e * 0.35, 0.0, 1.0));
  vec4 b = B(clamp(v_uv - flow * (1.0 - e) * 0.35, 0.0, 1.0));
  outColor = mix(a, b, smoothstep(0.0, 1.0, e * 1.6 - 0.3 + (noise(v_uv * 3.0) - 0.5) * 0.6 * sin(3.14159265 * u_p)));
}`;

const PAGE = `${T_HEADER}
void main() {
  float e = easeInOut(u_p);
  // The fold travels from the bottom right corner to beyond the top left one.
  float d = (v_uv.x + (1.0 - v_uv.y)) * 0.5;
  float fold = 1.0 - e * 1.3;
  vec4 b = texture(u_tex1, v_uv);
  if (d > fold) {
    outColor = vec4(b.rgb * (1.0 - 0.35 * smoothstep(0.12, 0.0, d - fold) * sin(3.14159265 * u_p)), b.a);
    return;
  }
  // The back of the page: the first picture mirrored across the fold, paled.
  float over_ = fold - d;
  vec2 back = v_uv + vec2(1.0, -1.0) * over_ * 2.0;
  if (over_ < 0.16 && inside(back) && (back.x + (1.0 - back.y)) * 0.5 > fold && u_p > 0.0) {
    vec4 s = texture(u_tex0, back);
    outColor = vec4(mix(s.rgb, vec3(s.a), 0.65) * (0.8 + over_), max(s.a, texture(u_tex0, v_uv).a));
    return;
  }
  outColor = texture(u_tex0, v_uv);
}`;

const SHUTTER = `${T_HEADER}
void main() {
  vec2 d = (v_uv - 0.5) * vec2(u_size.x / u_size.y, 1.0);
  // Never quite shut, so the change from one clip to the other is seen through the middle.
  float open = 0.14 + 0.86 * abs(u_p - 0.5) * 2.0;
  float turn = atan(d.y, d.x) + u_p * 1.6;
  float side = 6.2831853 / 6.0;
  // Distance to the edge of a turning hexagon.
  float r = length(d) * cos(mod(turn, side) - side * 0.5);
  float hole = open * length(vec2(u_size.x / u_size.y, 1.0)) * 0.55;
  vec4 c = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), smoothstep(0.42, 0.58, u_p));
  float blade = smoothstep(hole, hole + 0.006, r);
  float shade = 0.05 + 0.05 * step(0.5, fract(turn / side));
  outColor = vec4(mix(c.rgb, vec3(shade) * c.a, blade), c.a);
}`;

const SPLIT = `${T_HEADER}
void main() {
  float k = sin(3.14159265 * u_p);
  vec2 off = vec2(0.09 * k, 0.012 * k);
  float w = smoothstep(0.35, 0.65, u_p);
  vec4 r = mix(A(v_uv + off), B(v_uv + off), w);
  vec4 g = mix(A(v_uv), B(v_uv), w);
  vec4 b = mix(A(v_uv - off), B(v_uv - off), w);
  outColor = vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
}`;

const SHAKE = `${T_HEADER}
void main() {
  float k = sin(3.14159265 * u_p);
  float t = u_p * 24.0;
  vec2 jump = vec2(sin(t * 2.7) + sin(t * 5.3), cos(t * 3.1) + sin(t * 4.1)) * 0.028 * k;
  vec2 uv = 0.5 + (v_uv - 0.5) / (1.0 + 0.14 * k) + jump;
  outColor = u_p < 0.5 ? A(uv) : B(uv);
}`;

const CUBE = `${T_HEADER}
vec4 face(sampler2D tex, vec2 uv, float shade) {
  if (!inside(uv)) return vec4(0.0);
  vec4 c = texture(tex, uv);
  return vec4(c.rgb * shade, c.a);
}
void main() {
  float e = easeInOut(u_p);
  float edge = 1.0 - e;
  vec4 c;
  if (v_uv.x < edge) {
    // The first face turns away to the left, shrinking toward its far side.
    float x = v_uv.x / max(edge, 0.001);
    float scale = mix(1.0 - 0.35 * e, 1.0, x);
    c = face(u_tex0, vec2(x, 0.5 + (v_uv.y - 0.5) / scale), 1.0 - 0.45 * e);
  } else {
    float x = (v_uv.x - edge) / max(e, 0.001);
    float scale = mix(1.0, 1.0 - 0.35 * (1.0 - e), x);
    c = face(u_tex1, vec2(x, 0.5 + (v_uv.y - 0.5) / scale), 0.55 + 0.45 * e);
  }
  outColor = c;
}`;

const SQUEEZE = `${T_HEADER}
void main() {
  float e = easeInOut(u_p);
  vec2 uv = vec2(v_uv.x, 0.5 + (v_uv.y - 0.5) / max(1.0 - e, 0.001));
  outColor = over(u_p < 1.0 ? A(uv) : vec4(0.0), texture(u_tex1, v_uv));
}`;

/** A shape grows from the middle until it has swallowed the frame; \`inShape\` is below 0 inside it, in units of its size. */
const shapeWipe = (inShape: string): string => `${T_HEADER}
uniform float u_soft;
float shape(vec2 d) { ${inShape} }
void main() {
  vec2 d = (v_uv - 0.5) * vec2(u_size.x / u_size.y, 1.0);
  float size = u_p * u_p * 2.6 + u_p * 0.25;
  float s = max(u_soft, 0.01) * 0.12;
  float w = u_p <= 0.0 ? 0.0 : 1.0 - smoothstep(-s, s, shape(d / max(size, 0.001)) * size);
  outColor = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), w);
}`;

const HEART = shapeWipe(`
  d = vec2(d.x, d.y + 0.05) * 1.35;
  d.y = d.y * 1.15 - sqrt(abs(d.x)) * 0.55;
  return length(d) - 0.55;`);
const STAR = shapeWipe(`
  float a = atan(d.x, d.y);
  float k = abs(mod(a, 1.2566371) - 0.6283185) / 0.6283185;
  return length(d) - mix(0.25, 0.6, k);`);
const DIAMOND = shapeWipe(`return abs(d.x) * 1.2 + abs(d.y) - 0.5;`);

const DREAMY = `${T_HEADER}
void main() {
  float k = sin(3.14159265 * u_p);
  float w = smoothstep(0.2, 0.8, u_p);
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.399963;
    vec2 o = vec2(cos(a), sin(a) * u_size.x / u_size.y) * sqrt(float(i) / 15.0) * 0.045 * k;
    sum += mix(A(clamp(v_uv + o, 0.0, 1.0)), B(clamp(v_uv + o, 0.0, 1.0)), w);
  }
  sum /= 16.0;
  vec3 rgb = unpremul(sum);
  rgb = 1.0 - (1.0 - rgb) * (1.0 - vec3(0.5) * k * k);
  outColor = vec4(rgb * sum.a, sum.a);
}`;

const BOUNCE = `${T_HEADER}
float bounce(float x) {
  float n = 7.5625, d = 2.75;
  if (x < 1.0 / d) return n * x * x;
  if (x < 2.0 / d) { x -= 1.5 / d; return n * x * x + 0.75; }
  if (x < 2.5 / d) { x -= 2.25 / d; return n * x * x + 0.9375; }
  x -= 2.625 / d;
  return n * x * x + 0.984375;
}
void main() {
  float y = 1.0 - bounce(u_p);
  vec4 a = texture(u_tex0, v_uv);
  outColor = over(B(v_uv - vec2(0.0, y)), vec4(a.rgb * (1.0 - 0.4 * u_p), a.a));
}`;

export function registerStudioGpuTransitions(): void {
  const plain: Array<[string, string]> = [
    ['liquid', LIQUID],
    ['page-turn', PAGE],
    ['shutter', SHUTTER],
    ['rgb-split', SPLIT],
    ['shake-cut', SHAKE],
    ['cube', CUBE],
    ['squeeze', SQUEEZE],
    ['dreamy', DREAMY],
    ['bounce-in', BOUNCE],
  ];
  for (const [type, frag] of plain) registerGpuTransition(type, simple(type, frag));
  const shapes: Array<[string, string]> = [
    ['heart-wipe', HEART],
    ['star-wipe', STAR],
    ['diamond-wipe', DIAMOND],
  ];
  for (const [type, frag] of shapes)
    registerGpuTransition(
      type,
      simple(type, frag, (u, gl, v) => gl.uniform1f(u('u_soft'), num(v, 'softness'))),
    );
}

registerStudioGpuTransitions();

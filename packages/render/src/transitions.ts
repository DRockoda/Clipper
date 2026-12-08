import { bool, num, str, type ParamValue } from '@clipper/core';
import type { Compositor, RenderTarget } from './compositor';
import { gaussianBlur } from './effects';
import { HEADER } from './shaders';

/**
 * Two-input transition shaders, keyed by transition registry type (SPEC §9.2). `a` is the outgoing
 * picture and `b` the incoming one, each a full-canvas render target; the result is blended over
 * `dst` (premultiplied), so tracks underneath show through transparent areas.
 */

export interface GpuTransition {
  apply(
    c: Compositor,
    a: RenderTarget,
    b: RenderTarget,
    p: number,
    v: Record<string, ParamValue>,
    pxScale: number,
    dst: RenderTarget | null,
  ): void;
}

const gpuTransitions = new Map<string, GpuTransition>();

export function registerGpuTransition(type: string, impl: GpuTransition): void {
  gpuTransitions.set(type, impl);
}

export function gpuTransition(type: string): GpuTransition | undefined {
  return gpuTransitions.get(type);
}

export const T_HEADER = `${HEADER}
uniform sampler2D u_tex1;
uniform float u_p;
vec4 over(vec4 top, vec4 under) { return top + under * (1.0 - top.a); }
bool inside(vec2 uv) { return uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0; }
vec4 A(vec2 uv) { return inside(uv) ? texture(u_tex0, uv) : vec4(0.0); }
vec4 B(vec2 uv) { return inside(uv) ? texture(u_tex1, uv) : vec4(0.0); }
float easeInOut(float x) { return x < 0.5 ? 4.0 * x * x * x : 1.0 - pow(-2.0 * x + 2.0, 3.0) / 2.0; }
`;

const DISSOLVE = `${T_HEADER}
void main() { outColor = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), u_p); }`;

const DIP = `${T_HEADER}
uniform vec3 u_color;
void main() {
  vec4 c = vec4(u_color, 1.0);
  outColor = u_p < 0.5 ? mix(texture(u_tex0, v_uv), c, u_p * 2.0) : mix(c, texture(u_tex1, v_uv), u_p * 2.0 - 1.0);
}`;

/** u_dir: the direction the incoming picture moves, in uv units (y up). */
const SLIDE = `${T_HEADER}
uniform vec2 u_dir;
uniform bool u_push;
void main() {
  float e = easeInOut(u_p);
  vec4 b = B(v_uv + (1.0 - e) * u_dir);
  vec4 a = u_push ? A(v_uv - e * u_dir) : texture(u_tex0, v_uv);
  outColor = over(b, a);
}`;

const WIPE = `${T_HEADER}
uniform vec2 u_dir;
uniform float u_soft;
void main() {
  float t = u_dir.x < 0.0 ? 1.0 - v_uv.x : u_dir.x > 0.0 ? v_uv.x : u_dir.y > 0.0 ? v_uv.y : 1.0 - v_uv.y;
  float s = max(u_soft, 0.0001);
  float edge = u_p * (1.0 + s);
  float w = 1.0 - smoothstep(edge - s, edge, t);
  outColor = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), w);
}`;

const ZOOM = `${T_HEADER}
uniform bool u_out;
vec4 zoomed(sampler2D t, vec2 uv, float k, float blur) {
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 8; i++) {
    float kk = k * (1.0 + float(i) * blur);
    vec2 q = 0.5 + (uv - 0.5) / kk;
    sum += inside(q) ? texture(t, q) : vec4(0.0);
  }
  return sum / 8.0;
}
void main() {
  float p = u_p;
  float speed = sin(3.14159265 * p);
  if (!u_out) {
    // Zoom into the first picture, then out of the second.
    float ka = 1.0 + 1.6 * pow(clamp(p * 2.0, 0.0, 1.0), 2.0);
    float kb = 1.0 + 1.6 * pow(clamp(2.0 - p * 2.0, 0.0, 1.0), 2.0);
    vec4 a = zoomed(u_tex0, v_uv, ka, 0.03 * speed);
    vec4 b = zoomed(u_tex1, v_uv, kb, 0.03 * speed);
    outColor = mix(a, b, smoothstep(0.42, 0.58, p));
  } else {
    // The first picture shrinks away in front of the second, which settles from a slight zoom.
    float e = easeInOut(p);
    float ka = 1.0 / (1.0 + 2.0 * e);
    vec4 a = zoomed(u_tex0, v_uv, ka, 0.02 * speed) * (1.0 - smoothstep(0.6, 1.0, p));
    vec4 b = zoomed(u_tex1, v_uv, 1.0 + 0.3 * (1.0 - e), 0.01 * speed);
    outColor = over(a, b);
  }
}`;

const WHIP = `${T_HEADER}
uniform vec2 u_dir;
void main() {
  float e = smoothstep(0.0, 1.0, smoothstep(0.0, 1.0, u_p));
  float blur = 0.08 * sin(3.14159265 * u_p);
  vec4 sum = vec4(0.0);
  for (int i = -8; i <= 8; i++) {
    vec2 uv = v_uv + u_dir * (float(i) / 8.0) * blur;
    vec2 qa = uv - e * u_dir;
    vec2 qb = uv + (1.0 - e) * u_dir;
    sum += inside(qb) ? texture(u_tex1, qb) : (inside(qa) ? texture(u_tex0, qa) : vec4(0.0));
  }
  outColor = sum / 17.0;
}`;

const SPIN = `${T_HEADER}
uniform float u_sign;
uniform float u_aspect;
vec4 spun(sampler2D t, vec2 uv, float angle, float zoom, float spread) {
  vec4 sum = vec4(0.0);
  for (int i = -6; i <= 6; i++) {
    float a = angle + spread * float(i) / 6.0;
    vec2 d = (uv - 0.5) * vec2(u_aspect, 1.0);
    d = vec2(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a)) / zoom;
    vec2 q = d / vec2(u_aspect, 1.0) + 0.5;
    sum += texture(t, clamp(q, 0.0, 1.0));
  }
  return sum / 13.0;
}
void main() {
  float p = u_p;
  float e = easeInOut(p);
  float spread = 0.35 * sin(3.14159265 * p);
  float zoom = 1.0 + 0.9 * sin(3.14159265 * p);
  vec4 a = spun(u_tex0, v_uv, u_sign * e * 1.5707963, zoom, spread);
  vec4 b = spun(u_tex1, v_uv, u_sign * (e - 1.0) * 1.5707963, zoom, spread);
  outColor = mix(a, b, smoothstep(0.45, 0.55, p));
}`;

const GLITCH = `${T_HEADER}
uniform float u_amount, u_seed;
void main() {
  float k = sin(3.14159265 * u_p) * u_amount;
  vec2 uv = v_uv;
  float band = floor(uv.y * 18.0);
  bool jump = hash(vec2(band, u_seed)) < k * 0.7;
  if (jump) uv.x += (hash(vec2(band + 3.0, u_seed + 1.0)) - 0.5) * 0.2 * k;
  // Mostly the first picture before the middle and the second after, with stray blocks of the other.
  bool useB = u_p >= 0.5;
  if (jump && hash(vec2(band + 9.0, u_seed + 2.0)) < 0.5) useB = !useB;
  vec2 off = vec2(0.04 * k, 0.0);
  vec4 r = useB ? texture(u_tex1, uv + off) : texture(u_tex0, uv + off);
  vec4 g = useB ? texture(u_tex1, uv) : texture(u_tex0, uv);
  vec4 b = useB ? texture(u_tex1, uv - off) : texture(u_tex0, uv - off);
  outColor = vec4(r.r, g.g, b.b, max(max(r.a, g.a), b.a));
}`;

const FLASH = `${T_HEADER}
uniform vec3 u_color;
void main() {
  float w = 1.0 - smoothstep(0.0, 0.5, abs(u_p - 0.5));
  vec4 base = u_p < 0.5 ? texture(u_tex0, v_uv) : texture(u_tex1, v_uv);
  outColor = mix(base, vec4(u_color, 1.0), w);
}`;

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((ch) => ch + ch).join('') : h.padEnd(6, '0').slice(0, 6);
  const n = Number.parseInt(full, 16);
  return Number.isNaN(n) ? [0, 0, 0] : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** Direction the incoming picture travels, in uv units (render targets are bottom-up, so "up" is +y). */
export function direction(v: Record<string, ParamValue>): [number, number] {
  switch (str(v, 'direction')) {
    case 'right':
      return [1, 0];
    case 'up':
      return [0, 1];
    case 'down':
      return [0, -1];
    default:
      return [-1, 0];
  }
}

export function simple(
  key: string,
  frag: string,
  setup?: (
    u: (n: string) => WebGLUniformLocation | null,
    gl: WebGL2RenderingContext,
    v: Record<string, ParamValue>,
    size: { width: number; height: number },
  ) => void,
): GpuTransition {
  return {
    apply(c, a, b, p, v, _px, dst) {
      c.pass(
        c.passProgram(`tr-${key}`, frag),
        [a.layer, b.layer],
        dst,
        (u, gl) => {
          gl.uniform1i(u('u_tex1'), 1);
          gl.uniform1f(u('u_p'), p);
          setup?.(u, gl, v, a);
        },
        true,
      );
    },
  };
}

export function registerBuiltinGpuTransitions(): void {
  registerGpuTransition('cross-dissolve', simple('dissolve', DISSOLVE));
  registerGpuTransition(
    'dip',
    simple('dip', DIP, (u, gl, v) => gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')))),
  );
  registerGpuTransition(
    'slide',
    simple('slide', SLIDE, (u, gl, v) => {
      gl.uniform2f(u('u_dir'), ...direction(v));
      gl.uniform1i(u('u_push'), bool(v, 'push') ? 1 : 0);
    }),
  );
  registerGpuTransition(
    'wipe',
    simple('wipe', WIPE, (u, gl, v) => {
      gl.uniform2f(u('u_dir'), ...direction(v));
      gl.uniform1f(u('u_soft'), num(v, 'softness') * 0.5);
    }),
  );
  registerGpuTransition(
    'zoom',
    simple('zoom', ZOOM, (u, gl, v) => gl.uniform1i(u('u_out'), str(v, 'direction') === 'out' ? 1 : 0)),
  );
  registerGpuTransition(
    'whip-pan',
    simple('whip', WHIP, (u, gl, v) => gl.uniform2f(u('u_dir'), ...direction(v))),
  );
  registerGpuTransition(
    'spin',
    simple('spin', SPIN, (u, gl, v, size) => {
      gl.uniform1f(u('u_sign'), str(v, 'direction') === 'ccw' ? 1 : -1);
      gl.uniform1f(u('u_aspect'), size.width / Math.max(1, size.height));
    }),
  );
  registerGpuTransition('blur-dissolve', {
    apply(c, a, b, p, v, px, dst) {
      const radius = num(v, 'amount') * px * Math.sin(Math.PI * p);
      const ba = gaussianBlur(c, a, radius);
      const bb = gaussianBlur(c, b, radius);
      simple('dissolve', DISSOLVE).apply(c, ba, bb, p, v, px, dst);
      if (ba !== a) c.release(ba);
      if (bb !== b) c.release(bb);
    },
  });
  registerGpuTransition('glitch', {
    apply(c, a, b, p, v, px, dst) {
      simple('glitch', GLITCH, (u, gl) => {
        gl.uniform1f(u('u_amount'), num(v, 'amount'));
        gl.uniform1f(u('u_seed'), Math.floor(p * 24));
      }).apply(c, a, b, p, v, px, dst);
    },
  });
  registerGpuTransition(
    'flash',
    simple('flash', FLASH, (u, gl, v) => gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')))),
  );
}

registerBuiltinGpuTransitions();

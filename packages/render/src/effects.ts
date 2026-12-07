import { num, str, type ParamValue } from '@clipper/core';
import type { Compositor, RenderTarget } from './compositor';
import { buildLut, LUT_SIZE, lutRevision } from './lut';
import { BLUR_1D, HEADER } from './shaders';

/**
 * GPU steps for pixel effects, keyed by effect registry type (SPEC §9.2). Each takes the layer's
 * picture in a render target (at its size on the canvas) and returns a target with the result.
 * Parameters in pixels refer to a 1080-wide frame and are scaled by `pxScale`.
 */

export interface EffectFrame {
  /** Seconds since the item's start. */
  time: number;
  /** Item length, seconds. */
  duration: number;
  /** Buffer pixels per pixel of a 1080-wide frame. */
  pxScale: number;
}

export type Values = Record<string, ParamValue>;

export interface GpuEffect {
  /** Returns the result; `src` is released by the caller if a new target comes back. */
  apply(c: Compositor, src: RenderTarget, v: Values, f: EffectFrame): RenderTarget;
  /** True when the current values change nothing (skipped). */
  isNoop?(v: Values, f: EffectFrame): boolean;
}

const gpuEffects = new Map<string, GpuEffect>();

export function registerGpuEffect(type: string, impl: GpuEffect): void {
  gpuEffects.set(type, impl);
}

export function gpuEffect(type: string): GpuEffect | undefined {
  return gpuEffects.get(type);
}

/** One full-screen pass from `src` into a new same-size target. */
export function filter(
  c: Compositor,
  key: string,
  frag: string,
  src: RenderTarget,
  setup?: (u: (n: string) => WebGLUniformLocation | null, gl: WebGL2RenderingContext) => void,
): RenderTarget {
  const dst = c.acquire(src.width, src.height);
  c.pass(c.passProgram(key, frag), [src.layer], dst, setup);
  return dst;
}

/** Separable Gaussian blur of `radius` buffer pixels (about 3 sigma). */
export function gaussianBlur(c: Compositor, src: RenderTarget, radius: number): RenderTarget {
  if (radius < 0.5) return src;
  const sigmaPx = radius / 3;
  const step = Math.max(1, sigmaPx / 4);
  const sigma = sigmaPx / step;
  const h = filter(c, 'blur1d', BLUR_1D, src, (u, gl) => {
    gl.uniform2f(u('u_dir'), step / src.width, 0);
    gl.uniform1f(u('u_sigma'), sigma);
    gl.uniform1i(u('u_box'), 0);
  });
  const v = filter(c, 'blur1d', BLUR_1D, h, (u, gl) => {
    gl.uniform2f(u('u_dir'), 0, step / src.height);
    gl.uniform1f(u('u_sigma'), sigma);
    gl.uniform1i(u('u_box'), 0);
  });
  c.release(h);
  return v;
}

/** Box blur of `length` buffer pixels along `angle` (radians). Two passes for a smoother streak. */
export function directionalBlur(c: Compositor, src: RenderTarget, length: number, angle: number): RenderTarget {
  if (length < 0.5) return src;
  const step = length / 24;
  const dx = (Math.cos(angle) * step) / src.width;
  const dy = (Math.sin(angle) * step) / src.height;
  const a = filter(c, 'blur1d', BLUR_1D, src, (u, gl) => {
    gl.uniform2f(u('u_dir'), dx, dy);
    gl.uniform1f(u('u_sigma'), 1);
    gl.uniform1i(u('u_box'), 1);
  });
  const b = filter(c, 'blur1d', BLUR_1D, a, (u, gl) => {
    gl.uniform2f(u('u_dir'), dx / 25, dy / 25);
    gl.uniform1f(u('u_sigma'), 1);
    gl.uniform1i(u('u_box'), 1);
  });
  c.release(a);
  return b;
}

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((ch) => ch + ch).join('') : h.padEnd(6, '0').slice(0, 6);
  const n = Number.parseInt(full, 16);
  return Number.isNaN(n) ? [0, 0, 0] : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

const COLOR = `${HEADER}
uniform float u_exposure, u_brightness, u_contrast, u_saturation, u_temp, u_tint, u_hue;
void main() {
  vec4 src = texture(u_tex0, v_uv);
  vec3 c = unpremul(src);
  c *= exp2(u_exposure);
  c += u_brightness * 0.3;
  c = (c - 0.5) * (1.0 + u_contrast) + 0.5;
  c *= vec3(1.0 + 0.12 * u_temp, 1.0 - 0.1 * u_tint, 1.0 - 0.12 * u_temp);
  if (u_hue != 0.0) {
    // Rotate hue in YIQ.
    float a = radians(u_hue);
    mat3 toYiq = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
    mat3 toRgb = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
    vec3 yiq = toYiq * c;
    float ca = cos(a), sa = sin(a);
    yiq.yz = vec2(yiq.y * ca - yiq.z * sa, yiq.y * sa + yiq.z * ca);
    c = toRgb * yiq;
  }
  float l = luma(c);
  c = mix(vec3(l), c, 1.0 + u_saturation);
  outColor = vec4(clamp(c, 0.0, 1.0) * src.a, src.a);
}`;

const LUT = `${HEADER}
uniform sampler3D u_lut;
uniform float u_intensity;
uniform float u_lutSize;
void main() {
  vec4 src = texture(u_tex0, v_uv);
  vec3 c = clamp(unpremul(src), 0.0, 1.0);
  vec3 coord = c * ((u_lutSize - 1.0) / u_lutSize) + 0.5 / u_lutSize;
  vec3 graded = texture(u_lut, coord).rgb;
  outColor = vec4(mix(c, graded, u_intensity) * src.a, src.a);
}`;

const VIGNETTE = `${HEADER}
uniform float u_amount, u_radius, u_soft;
uniform vec3 u_color;
void main() {
  vec4 src = texture(u_tex0, v_uv);
  float d = length((v_uv - 0.5) * 2.0) / 1.41421356;
  float v = smoothstep(u_radius * (1.0 - u_soft), u_radius + 0.0001, d);
  outColor = vec4(mix(src.rgb, u_color * src.a, v * u_amount), src.a);
}`;

/** Chroma key: distance between the pixel's and the key's chroma (Cb, Cr), so brightness barely matters. */
const CHROMA_KEY = `${HEADER}
uniform vec3 u_key;
uniform float u_sim, u_smooth, u_spill;
vec2 chroma(vec3 c) { return vec2(-0.169 * c.r - 0.331 * c.g + 0.5 * c.b, 0.5 * c.r - 0.419 * c.g - 0.081 * c.b); }
void main() {
  vec4 s = texture(u_tex0, v_uv);
  vec3 rgb = unpremul(s);
  float d = distance(chroma(rgb), chroma(u_key));
  float lo = u_sim * 0.5;
  float a = smoothstep(lo, lo + u_smooth * 0.5 + 0.0001, d);
  // Spill: the key colour reflecting onto the subject near the edge; pull it back toward grey.
  float near = 1.0 - smoothstep(lo, lo + 0.3, d);
  rgb = mix(rgb, vec3(luma(rgb)), u_spill * near);
  outColor = vec4(rgb * a * s.a, a * s.a);
}`;

const SHARPEN = `${HEADER}
uniform float u_amount;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec4 n = texture(u_tex0, v_uv + vec2(0.0, u_texel0.y)) + texture(u_tex0, v_uv - vec2(0.0, u_texel0.y))
         + texture(u_tex0, v_uv + vec2(u_texel0.x, 0.0)) + texture(u_tex0, v_uv - vec2(u_texel0.x, 0.0));
  vec4 sharp = c + u_amount * (c * 4.0 - n) * 0.5;
  outColor = vec4(clamp(sharp.rgb, 0.0, c.a), c.a);
}`;

const GRAIN = `${HEADER}
uniform float u_amount, u_cell, u_seed;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec2 cell = floor(v_uv * u_size / u_cell);
  float n = hash(cell + vec2(u_seed * 17.0, u_seed * 31.0)) + hash(cell * 1.7 + u_seed) - 1.0;
  vec3 rgb = unpremul(c);
  // Grain is strongest in the midtones, like film.
  float m = 1.0 - abs(luma(rgb) - 0.5) * 1.2;
  rgb += n * u_amount * 0.35 * m;
  outColor = vec4(clamp(rgb, 0.0, 1.0) * c.a, c.a);
}`;

const GLITCH = `${HEADER}
uniform float u_split, u_blocks, u_seed;
void main() {
  vec2 uv = v_uv;
  float band = floor(uv.y * 24.0);
  if (hash(vec2(band, u_seed)) < u_blocks * 0.6) uv.x += (hash(vec2(band + 7.0, u_seed + 3.0)) - 0.5) * 0.12 * u_blocks;
  float tall = floor(uv.y * 6.0);
  if (hash(vec2(tall, u_seed + 11.0)) < u_blocks * 0.25) uv.x += (hash(vec2(tall, u_seed + 5.0)) - 0.5) * 0.05;
  vec2 off = vec2(u_split * u_texel0.x, 0.0);
  vec4 r = texture(u_tex0, uv + off);
  vec4 g = texture(u_tex0, uv);
  vec4 b = texture(u_tex0, uv - off);
  outColor = vec4(r.r, g.g, b.b, max(max(r.a, g.a), b.a));
}`;

const MIX_COLOR = `${HEADER}
uniform vec3 u_color;
uniform float u_mix;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  outColor = vec4(mix(c.rgb, u_color * c.a, u_mix), c.a);
}`;

/** Square pixels: every block shows the colour of its middle. */
const PIXELATE = `${HEADER}
uniform float u_cell;
void main() {
  vec2 px = v_uv * u_size;
  vec2 mid = (floor(px / u_cell) + 0.5) * u_cell;
  outColor = texture(u_tex0, min(mid / u_size, vec2(1.0)));
}`;

/** A line around the opaque part: the widest alpha within u_width, drawn where the picture is not. */
const OUTLINE = `${HEADER}
uniform float u_width;
uniform float u_opacity;
uniform vec3 u_color;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  float m = 0.0;
  for (int ring = 1; ring <= 3; ring++) {
    float r = u_width * float(ring) / 3.0;
    for (int i = 0; i < 28; i++) {
      float a = 6.2831853 * (float(i) + 0.5 * float(ring)) / 28.0;
      m = max(m, texture(u_tex0, v_uv + vec2(cos(a), sin(a)) * r / u_size).a);
    }
  }
  float e = m * (1.0 - c.a) * u_opacity;
  outColor = c + vec4(u_color * e, e);
}`;

/** The picture's shape as a flat colour, moved by u_offset (a step in uv); nothing comes from outside the picture. */
const SHADOW_TINT = `${HEADER}
uniform vec2 u_offset;
uniform vec3 u_color;
uniform float u_opacity;
void main() {
  vec2 s = v_uv - u_offset;
  float a = (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) ? 0.0 : texture(u_tex0, s).a * u_opacity;
  outColor = vec4(u_color * a, a);
}`;

/** The shadow (u_tex1) behind the picture (u_tex0). */
const SHADOW_OVER = `${HEADER}
uniform sampler2D u_tex1;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  outColor = c + texture(u_tex1, v_uv) * (1.0 - c.a);
}`;

const luts = new WeakMap<Compositor, Map<string, number>>();
function lutFor(c: Compositor, look: string): number {
  let map = luts.get(c);
  if (!map) {
    map = new Map();
    luts.set(c, map);
  }
  // Pack looks can change while the app runs: textures are keyed by the registry revision.
  const key = `${look}#${lutRevision()}`;
  let id = map.get(key);
  if (id === undefined) {
    id = c.createTexture3d(LUT_SIZE, buildLut(look));
    map.set(key, id);
  }
  return id;
}

export function registerBuiltinGpuEffects(): void {
  registerGpuEffect('blur', {
    isNoop: (v) => num(v, 'radius') <= 0,
    apply: (c, src, v, f) => gaussianBlur(c, src, num(v, 'radius') * f.pxScale),
  });
  registerGpuEffect('motion-blur', {
    isNoop: (v) => num(v, 'amount') <= 0,
    // Angle is clockwise on screen; render targets are bottom-up, so y flips.
    apply: (c, src, v, f) => directionalBlur(c, src, num(v, 'amount') * f.pxScale, (-num(v, 'angle') * Math.PI) / 180),
  });
  registerGpuEffect('pixelate', {
    isNoop: (v) => num(v, 'size') <= 1,
    apply: (c, src, v, f) =>
      filter(c, 'pixelate', PIXELATE, src, (u, gl) => gl.uniform1f(u('u_cell'), Math.max(1, num(v, 'size') * f.pxScale))),
  });
  registerGpuEffect('outline', {
    isNoop: (v) => num(v, 'width') <= 0 || num(v, 'opacity') <= 0,
    apply: (c, src, v, f) =>
      filter(c, 'outline', OUTLINE, src, (u, gl) => {
        gl.uniform1f(u('u_width'), Math.max(1, num(v, 'width') * f.pxScale));
        gl.uniform1f(u('u_opacity'), num(v, 'opacity'));
        gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')));
      }),
  });
  registerGpuEffect('drop-shadow', {
    isNoop: (v) => num(v, 'opacity') <= 0,
    apply: (c, src, v, f) => {
      const angle = (num(v, 'angle') * Math.PI) / 180;
      const dist = num(v, 'distance') * f.pxScale;
      const tint = filter(c, 'shadow-tint', SHADOW_TINT, src, (u, gl) => {
        // Angles run clockwise on screen; render targets are bottom-up, so y flips.
        gl.uniform2f(u('u_offset'), (Math.cos(angle) * dist) / src.width, (-Math.sin(angle) * dist) / src.height);
        gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')));
        gl.uniform1f(u('u_opacity'), num(v, 'opacity'));
      });
      const soft = gaussianBlur(c, tint, num(v, 'blur') * f.pxScale);
      const dst = c.acquire(src.width, src.height);
      c.pass(c.passProgram('shadow-over', SHADOW_OVER), [src.layer, soft.layer], dst);
      if (soft !== tint) c.release(soft);
      c.release(tint);
      return dst;
    },
  });
  registerGpuEffect('color', {
    isNoop: (v) => ['exposure', 'brightness', 'contrast', 'saturation', 'temperature', 'tint', 'hue'].every((k) => num(v, k) === 0),
    apply: (c, src, v) =>
      filter(c, 'color', COLOR, src, (u, gl) => {
        gl.uniform1f(u('u_exposure'), num(v, 'exposure'));
        gl.uniform1f(u('u_brightness'), num(v, 'brightness'));
        gl.uniform1f(u('u_contrast'), num(v, 'contrast'));
        gl.uniform1f(u('u_saturation'), num(v, 'saturation'));
        gl.uniform1f(u('u_temp'), num(v, 'temperature'));
        gl.uniform1f(u('u_tint'), num(v, 'tint'));
        gl.uniform1f(u('u_hue'), num(v, 'hue'));
      }),
  });
  registerGpuEffect('filter', {
    isNoop: (v) => num(v, 'intensity') <= 0,
    apply: (c, src, v) => {
      const lut = lutFor(c, str(v, 'preset'));
      return filter(c, 'lut', LUT, src, (u, gl) => {
        c.bind3d(lut, 1);
        gl.uniform1i(u('u_lut'), 1);
        gl.uniform1f(u('u_intensity'), num(v, 'intensity'));
        gl.uniform1f(u('u_lutSize'), LUT_SIZE);
      });
    },
  });
  registerGpuEffect('vignette', {
    isNoop: (v) => num(v, 'amount') <= 0,
    apply: (c, src, v) =>
      filter(c, 'vignette', VIGNETTE, src, (u, gl) => {
        gl.uniform1f(u('u_amount'), num(v, 'amount'));
        gl.uniform1f(u('u_radius'), 0.35 + 0.75 * num(v, 'size'));
        gl.uniform1f(u('u_soft'), 0.05 + 0.9 * num(v, 'softness'));
        gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')));
      }),
  });
  registerGpuEffect('chroma-key', {
    isNoop: (v) => num(v, 'similarity') <= 0 && num(v, 'smoothness') <= 0,
    apply: (c, src, v) =>
      filter(c, 'chroma-key', CHROMA_KEY, src, (u, gl) => {
        gl.uniform3f(u('u_key'), ...hexToRgb(str(v, 'key')));
        gl.uniform1f(u('u_sim'), num(v, 'similarity'));
        gl.uniform1f(u('u_smooth'), num(v, 'smoothness'));
        gl.uniform1f(u('u_spill'), num(v, 'spill'));
      }),
  });
  registerGpuEffect('sharpen', {
    isNoop: (v) => num(v, 'amount') <= 0,
    apply: (c, src, v) => filter(c, 'sharpen', SHARPEN, src, (u, gl) => gl.uniform1f(u('u_amount'), num(v, 'amount'))),
  });
  registerGpuEffect('grain', {
    isNoop: (v) => num(v, 'amount') <= 0,
    apply: (c, src, v, f) =>
      filter(c, 'grain', GRAIN, src, (u, gl) => {
        gl.uniform1f(u('u_amount'), num(v, 'amount'));
        gl.uniform1f(u('u_cell'), Math.max(1, num(v, 'size') * f.pxScale));
        gl.uniform1f(u('u_seed'), Math.floor(f.time * 24) % 997);
      }),
  });
  registerGpuEffect('glitch', {
    isNoop: (v) => num(v, 'split') <= 0 && num(v, 'blocks') <= 0,
    apply: (c, src, v, f) =>
      filter(c, 'glitch', GLITCH, src, (u, gl) => {
        const speed = num(v, 'speed');
        const seed = speed > 0 ? Math.floor(f.time * speed) % 997 : 0;
        // The split wobbles a little with each step, like a bad signal.
        const wob = 0.6 + 0.4 * Math.sin(seed * 12.9898);
        gl.uniform1f(u('u_split'), num(v, 'split') * f.pxScale * wob);
        gl.uniform1f(u('u_blocks'), num(v, 'blocks'));
        gl.uniform1f(u('u_seed'), seed);
      }),
  });
  registerGpuEffect('dip', {
    isNoop: (v, f) => dipAmount(v, f) <= 0,
    apply: (c, src, v, f) =>
      filter(c, 'mixcolor', MIX_COLOR, src, (u, gl) => {
        gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')));
        gl.uniform1f(u('u_mix'), dipAmount(v, f));
      }),
  });
  registerGpuEffect('flash', {
    isNoop: (v, f) => flashAmount(v, f) <= 0,
    apply: (c, src, v, f) =>
      filter(c, 'mixcolor', MIX_COLOR, src, (u, gl) => {
        gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')));
        gl.uniform1f(u('u_mix'), flashAmount(v, f));
      }),
  });
}

/** How much of the dip colour shows (1 = all colour). */
export function dipAmount(v: Values, f: EffectFrame): number {
  const fin = num(v, 'in');
  const fout = num(v, 'out');
  const a = fin > 0 ? 1 - clamp01(f.time / fin) : 0;
  const b = fout > 0 ? 1 - clamp01((f.duration - f.time) / fout) : 0;
  return Math.max(a, b);
}

/** Flash strength: full at its start, easing out over its length. */
export function flashAmount(v: Values, f: EffectFrame): number {
  const at = num(v, 'at');
  const d = num(v, 'duration');
  if (f.time < at || d <= 0 || f.time >= at + d) return 0;
  return num(v, 'intensity') * (1 - clamp01((f.time - at) / d)) ** 2;
}

registerBuiltinGpuEffects();

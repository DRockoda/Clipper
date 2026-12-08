import { num, str } from '@clipper/core';
import type { RenderTarget } from './compositor';
import { filter, gaussianBlur, registerGpuEffect, type Values } from './effects';
import { HEADER } from './shaders';

/**
 * More GPU effect steps (see core/registry/builtins-extra.ts). Render targets are bottom-up, so uv y = 1 is the top
 * of the picture. Distortions sample with `S`, which is transparent outside the picture.
 */

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((ch) => ch + ch).join('') : h.padEnd(6, '0').slice(0, 6);
  const n = Number.parseInt(full, 16);
  return Number.isNaN(n) ? [0, 0, 0] : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

const SAMPLE = `${HEADER}
vec4 S(vec2 uv) { return (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? vec4(0.0) : texture(u_tex0, uv); }
`;

const ZOOM_BLUR = `${SAMPLE}
uniform float u_amount;
uniform vec2 u_center;
void main() {
  vec4 sum = vec4(0.0);
  vec2 d = v_uv - u_center;
  for (int i = 0; i < 20; i++) {
    float k = 1.0 - u_amount * 0.35 * float(i) / 19.0;
    sum += S(u_center + d * k);
  }
  outColor = sum / 20.0;
}`;

/** Mix of the sharp picture (u_tex0) and a blurred copy (u_tex1) by distance from a horizontal band. */
const TILT_MIX = `${HEADER}
uniform sampler2D u_tex1;
uniform float u_focus, u_band;
void main() {
  float d = abs(v_uv.y - (1.0 - u_focus));
  float w = smoothstep(u_band * 0.5, u_band * 0.5 + 0.25, d);
  outColor = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), w);
}`;

const INVERT = `${HEADER}
uniform float u_amount;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec3 rgb = unpremul(c);
  outColor = vec4(mix(rgb, 1.0 - rgb, u_amount) * c.a, c.a);
}`;

const SEPIA = `${HEADER}
uniform float u_amount;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec3 rgb = unpremul(c);
  vec3 s = vec3(dot(rgb, vec3(0.393, 0.769, 0.189)), dot(rgb, vec3(0.349, 0.686, 0.168)), dot(rgb, vec3(0.272, 0.534, 0.131)));
  outColor = vec4(clamp(mix(rgb, s, u_amount), 0.0, 1.0) * c.a, c.a);
}`;

const DUOTONE = `${HEADER}
uniform vec3 u_shadow, u_high;
uniform float u_intensity;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec3 rgb = unpremul(c);
  vec3 d = mix(u_shadow, u_high, clamp(luma(rgb), 0.0, 1.0));
  outColor = vec4(mix(rgb, d, u_intensity) * c.a, c.a);
}`;

const POSTERIZE = `${HEADER}
uniform float u_levels;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec3 rgb = unpremul(c);
  rgb = floor(rgb * u_levels + 0.5) / u_levels;
  outColor = vec4(clamp(rgb, 0.0, 1.0) * c.a, c.a);
}`;

const THRESHOLD = `${HEADER}
uniform float u_level, u_soft;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  float v = smoothstep(u_level - u_soft * 0.5 - 0.001, u_level + u_soft * 0.5 + 0.001, luma(unpremul(c)));
  outColor = vec4(vec3(v) * c.a, c.a);
}`;

const WASHED = `${HEADER}
uniform float u_amount;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec3 rgb = unpremul(c);
  rgb = mix(rgb, vec3(luma(rgb)), u_amount * 0.45);
  rgb = rgb * (1.0 - u_amount * 0.3) + u_amount * 0.14;
  outColor = vec4(clamp(rgb, 0.0, 1.0) * c.a, c.a);
}`;

/** Keeps the bright part of the picture (above u_threshold), for the glow. */
const BRIGHT = `${HEADER}
uniform float u_threshold;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  float k = smoothstep(u_threshold, min(1.0, u_threshold + 0.25) + 0.001, luma(unpremul(c)));
  outColor = c * k;
}`;

/** Picture (u_tex0) plus the glow (u_tex1), added like light. */
const GLOW_ADD = `${HEADER}
uniform sampler2D u_tex1;
uniform float u_intensity;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec4 g = texture(u_tex1, v_uv) * u_intensity;
  outColor = vec4(min(c.rgb + g.rgb, vec3(1.0)), min(1.0, max(c.a, g.a)));
}`;

const CHROMATIC = `${SAMPLE}
uniform float u_amount;
void main() {
  vec2 d = (v_uv - 0.5);
  vec2 off = d * u_amount * 2.0 * u_texel0;
  vec4 r = S(v_uv + off);
  vec4 g = S(v_uv);
  vec4 b = S(v_uv - off);
  outColor = vec4(r.r, g.g, b.b, max(max(r.a, g.a), b.a));
}`;

const SCANLINES = `${HEADER}
uniform float u_amount, u_spacing, u_roll;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  float y = v_uv.y * u_size.y + u_roll;
  float line = 0.5 + 0.5 * cos(6.2831853 * y / u_spacing);
  float k = 1.0 - u_amount * line * line;
  outColor = vec4(c.rgb * k, c.a);
}`;

const VHS = `${SAMPLE}
uniform float u_wobble, u_bleed, u_noise, u_seed;
void main() {
  vec2 uv = v_uv;
  float row = floor(uv.y * 240.0);
  uv.x += (hash(vec2(row, u_seed)) - 0.5) * 0.012 * u_wobble;
  // A band of heavier tearing that drifts up the picture.
  float band = fract(u_seed * 0.07 + 0.3);
  float near = smoothstep(0.06, 0.0, abs(uv.y - band));
  uv.x += near * 0.03 * u_wobble * (hash(vec2(row, u_seed + 4.0)) - 0.5) * 4.0;
  vec2 off = vec2(u_bleed * u_texel0.x, 0.0);
  vec4 g = S(uv);
  vec4 r = S(uv + off);
  vec4 b = S(uv - off);
  vec3 rgb = vec3(r.r, g.g, b.b);
  float n = hash(floor(v_uv * u_size / 2.0) + u_seed * 13.0) - 0.5;
  rgb += n * u_noise * 0.4;
  outColor = vec4(clamp(rgb, vec3(0.0), vec3(g.a)), g.a);
}`;

const HALFTONE = `${HEADER}
uniform float u_cell, u_mix;
void main() {
  vec2 px = v_uv * u_size;
  vec2 cell = floor(px / u_cell);
  vec2 mid = (cell + 0.5) * u_cell;
  vec4 c = texture(u_tex0, min(mid / u_size, vec2(1.0)));
  vec3 rgb = unpremul(c);
  float r = (1.0 - luma(rgb) * 0.85) * 0.62 * u_cell;
  float d = length(px - mid);
  float dot_ = 1.0 - smoothstep(r - 0.8, r + 0.8, d);
  vec3 ink = rgb * 0.9;
  vec3 paper = vec3(0.97);
  vec3 out_ = mix(paper, ink, dot_);
  vec4 own = texture(u_tex0, v_uv);
  out_ = mix(out_, unpremul(own), u_mix);
  outColor = vec4(out_ * c.a, c.a);
}`;

const EDGES = `${HEADER}
uniform float u_strength, u_mix;
uniform vec3 u_line;
float l(vec2 o) { return luma(unpremul(texture(u_tex0, v_uv + o * u_texel0))); }
void main() {
  vec4 c = texture(u_tex0, v_uv);
  float gx = -l(vec2(-1.0, -1.0)) - 2.0 * l(vec2(-1.0, 0.0)) - l(vec2(-1.0, 1.0)) + l(vec2(1.0, -1.0)) + 2.0 * l(vec2(1.0, 0.0)) + l(vec2(1.0, 1.0));
  float gy = -l(vec2(-1.0, -1.0)) - 2.0 * l(vec2(0.0, -1.0)) - l(vec2(1.0, -1.0)) + l(vec2(-1.0, 1.0)) + 2.0 * l(vec2(0.0, 1.0)) + l(vec2(1.0, 1.0));
  float e = clamp(length(vec2(gx, gy)) * u_strength, 0.0, 1.0);
  vec3 base = mix(vec3(0.0), unpremul(c), u_mix);
  outColor = vec4(mix(base, u_line, e) * c.a, c.a);
}`;

const COLORIZE = `${HEADER}
uniform vec3 u_color;
uniform float u_amount;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec3 rgb = unpremul(c);
  float l = luma(rgb);
  vec3 tinted = u_color * (0.35 + 1.3 * l);
  outColor = vec4(clamp(mix(rgb, tinted, u_amount), 0.0, 1.0) * c.a, c.a);
}`;

const EMBOSS = `${HEADER}
uniform float u_strength;
uniform vec2 u_dir;
float l(vec2 o) { return luma(unpremul(texture(u_tex0, v_uv + o * u_texel0))); }
void main() {
  vec4 c = texture(u_tex0, v_uv);
  float d = l(u_dir) - l(-u_dir);
  outColor = vec4(clamp(vec3(0.5 + d * u_strength), 0.0, 1.0) * c.a, c.a);
}`;

const FLICKER = `${HEADER}
uniform float u_gain;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  outColor = vec4(c.rgb * u_gain, c.a);
}`;

const LETTERBOX = `${HEADER}
uniform float u_size_;
uniform vec3 u_color;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  float bar = step(v_uv.y, u_size_) + step(1.0 - u_size_, v_uv.y);
  outColor = mix(c, vec4(u_color * c.a, c.a), clamp(bar, 0.0, 1.0));
}`;

const WAVE = `${SAMPLE}
uniform float u_amp, u_len, u_phase;
uniform bool u_vertical;
void main() {
  vec2 px = v_uv * u_size;
  vec2 uv = v_uv;
  if (u_vertical) uv.y += u_amp * sin(6.2831853 * px.x / u_len + u_phase) / u_size.y;
  else uv.x += u_amp * sin(6.2831853 * px.y / u_len + u_phase) / u_size.x;
  outColor = S(uv);
}`;

const SWIRL = `${SAMPLE}
uniform float u_angle, u_radius;
void main() {
  vec2 asp = vec2(u_size.x / u_size.y, 1.0);
  vec2 d = (v_uv - 0.5) * asp;
  float r = length(d);
  float k = max(0.0, 1.0 - r / u_radius);
  float a = u_angle * k * k;
  float ca = cos(a), sa = sin(a);
  d = vec2(d.x * ca - d.y * sa, d.x * sa + d.y * ca);
  outColor = S(d / asp + 0.5);
}`;

const BULGE = `${SAMPLE}
uniform float u_amount, u_radius;
void main() {
  vec2 asp = vec2(u_size.x / u_size.y, 1.0);
  vec2 d = (v_uv - 0.5) * asp;
  float r = length(d) / u_radius;
  if (r < 1.0) {
    float f = u_amount > 0.0 ? mix(1.0, r, u_amount * (1.0 - r)) : mix(1.0, 1.0 / max(r, 0.0001), -u_amount * (1.0 - r));
    d *= f;
  }
  outColor = S(d / asp + 0.5);
}`;

const MIRROR = `${SAMPLE}
uniform int u_mode;
void main() {
  vec2 uv = v_uv;
  if (u_mode == 0 && uv.x > 0.5) uv.x = 1.0 - uv.x;
  else if (u_mode == 1 && uv.x < 0.5) uv.x = 1.0 - uv.x;
  else if (u_mode == 2 && uv.y < 0.5) uv.y = 1.0 - uv.y;
  else if (u_mode == 3 && uv.y > 0.5) uv.y = 1.0 - uv.y;
  else if (u_mode == 4) uv = vec2(uv.x > 0.5 ? 1.0 - uv.x : uv.x, uv.y > 0.5 ? 1.0 - uv.y : uv.y);
  outColor = S(uv);
}`;

const KALEIDOSCOPE = `${SAMPLE}
uniform float u_segments, u_rotation;
void main() {
  vec2 asp = vec2(u_size.x / u_size.y, 1.0);
  vec2 d = (v_uv - 0.5) * asp;
  float r = length(d);
  float a = atan(d.y, d.x) + u_rotation;
  float seg = 6.2831853 / u_segments;
  a = mod(a, seg);
  a = abs(a - seg * 0.5);
  vec2 q = vec2(cos(a), sin(a)) * r;
  outColor = S(q / asp + 0.5);
}`;

export function registerExtraGpuEffects(): void {
  registerGpuEffect('zoom-blur', {
    isNoop: (v) => num(v, 'amount') <= 0,
    apply: (c, src, v) =>
      filter(c, 'zoom-blur', ZOOM_BLUR, src, (u, gl) => {
        gl.uniform1f(u('u_amount'), num(v, 'amount'));
        gl.uniform2f(u('u_center'), num(v, 'centerX'), 1 - num(v, 'centerY'));
      }),
  });
  registerGpuEffect('tilt-shift', {
    isNoop: (v) => num(v, 'radius') <= 0,
    apply: (c, src, v, f) => {
      const blurred = gaussianBlur(c, src, num(v, 'radius') * f.pxScale);
      const dst = c.acquire(src.width, src.height);
      c.pass(c.passProgram('tilt-mix', TILT_MIX), [src.layer, blurred.layer], dst, (u, gl) => {
        gl.uniform1f(u('u_focus'), num(v, 'focus'));
        gl.uniform1f(u('u_band'), num(v, 'band'));
      });
      if (blurred !== src) c.release(blurred);
      return dst;
    },
  });
  const simple = (
    type: string,
    frag: string,
    noop: (v: Values) => boolean,
    set: (v: Values, u: (n: string) => WebGLUniformLocation | null, gl: WebGL2RenderingContext) => void,
  ): void =>
    registerGpuEffect(type, {
      isNoop: noop,
      apply: (c, src, v) => filter(c, type, frag, src, (u, gl) => set(v, u, gl)),
    });
  simple(
    'invert',
    INVERT,
    (v) => num(v, 'amount') <= 0,
    (v, u, gl) => gl.uniform1f(u('u_amount'), num(v, 'amount')),
  );
  simple(
    'sepia',
    SEPIA,
    (v) => num(v, 'amount') <= 0,
    (v, u, gl) => gl.uniform1f(u('u_amount'), num(v, 'amount')),
  );
  simple(
    'duotone',
    DUOTONE,
    (v) => num(v, 'intensity') <= 0,
    (v, u, gl) => {
      gl.uniform3f(u('u_shadow'), ...hexToRgb(str(v, 'shadow')));
      gl.uniform3f(u('u_high'), ...hexToRgb(str(v, 'highlight')));
      gl.uniform1f(u('u_intensity'), num(v, 'intensity'));
    },
  );
  simple(
    'posterize',
    POSTERIZE,
    () => false,
    (v, u, gl) => gl.uniform1f(u('u_levels'), Math.max(2, Math.round(num(v, 'levels')))),
  );
  simple(
    'threshold',
    THRESHOLD,
    () => false,
    (v, u, gl) => {
      gl.uniform1f(u('u_level'), num(v, 'level'));
      gl.uniform1f(u('u_soft'), num(v, 'softness'));
    },
  );
  simple(
    'fade-colour',
    WASHED,
    (v) => num(v, 'amount') <= 0,
    (v, u, gl) => gl.uniform1f(u('u_amount'), num(v, 'amount')),
  );
  simple(
    'colorize',
    COLORIZE,
    (v) => num(v, 'amount') <= 0,
    (v, u, gl) => {
      gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')));
      gl.uniform1f(u('u_amount'), num(v, 'amount'));
    },
  );
  simple(
    'emboss',
    EMBOSS,
    (v) => num(v, 'strength') <= 0,
    (v, u, gl) => {
      // Angles run clockwise on screen; render targets are bottom-up, so y flips.
      const a = (num(v, 'angle') * Math.PI) / 180;
      gl.uniform1f(u('u_strength'), num(v, 'strength'));
      gl.uniform2f(u('u_dir'), Math.cos(a), -Math.sin(a));
    },
  );
  registerGpuEffect('glow', {
    isNoop: (v) => num(v, 'intensity') <= 0 || num(v, 'radius') <= 0,
    apply: (c, src, v, f) => {
      const bright = filter(c, 'glow-bright', BRIGHT, src, (u, gl) => gl.uniform1f(u('u_threshold'), num(v, 'threshold')));
      const soft: RenderTarget = gaussianBlur(c, bright, num(v, 'radius') * f.pxScale);
      const dst = c.acquire(src.width, src.height);
      c.pass(c.passProgram('glow-add', GLOW_ADD), [src.layer, soft.layer], dst, (u, gl) =>
        gl.uniform1f(u('u_intensity'), num(v, 'intensity')),
      );
      if (soft !== bright) c.release(soft);
      c.release(bright);
      return dst;
    },
  });
  registerGpuEffect('chromatic-aberration', {
    isNoop: (v) => num(v, 'amount') <= 0,
    apply: (c, src, v, f) => filter(c, 'chromatic', CHROMATIC, src, (u, gl) => gl.uniform1f(u('u_amount'), num(v, 'amount') * f.pxScale)),
  });
  registerGpuEffect('scanlines', {
    isNoop: (v) => num(v, 'amount') <= 0,
    apply: (c, src, v, f) =>
      filter(c, 'scanlines', SCANLINES, src, (u, gl) => {
        gl.uniform1f(u('u_amount'), num(v, 'amount'));
        gl.uniform1f(u('u_spacing'), Math.max(2, num(v, 'spacing') * f.pxScale));
        gl.uniform1f(u('u_roll'), num(v, 'roll') * f.time * 60 * f.pxScale);
      }),
  });
  registerGpuEffect('vhs', {
    isNoop: (v) => num(v, 'wobble') <= 0 && num(v, 'bleed') <= 0 && num(v, 'noise') <= 0,
    apply: (c, src, v, f) =>
      filter(c, 'vhs', VHS, src, (u, gl) => {
        gl.uniform1f(u('u_wobble'), num(v, 'wobble'));
        gl.uniform1f(u('u_bleed'), num(v, 'bleed') * f.pxScale);
        gl.uniform1f(u('u_noise'), num(v, 'noise'));
        gl.uniform1f(u('u_seed'), Math.floor(f.time * 24) % 997);
      }),
  });
  registerGpuEffect('halftone', {
    isNoop: () => false,
    apply: (c, src, v, f) =>
      filter(c, 'halftone', HALFTONE, src, (u, gl) => {
        gl.uniform1f(u('u_cell'), Math.max(3, num(v, 'size') * f.pxScale));
        gl.uniform1f(u('u_mix'), num(v, 'mix'));
      }),
  });
  registerGpuEffect('edges', {
    isNoop: (v) => num(v, 'strength') <= 0,
    apply: (c, src, v) =>
      filter(c, 'edges', EDGES, src, (u, gl) => {
        gl.uniform1f(u('u_strength'), num(v, 'strength'));
        gl.uniform1f(u('u_mix'), num(v, 'mix'));
        gl.uniform3f(u('u_line'), ...hexToRgb(str(v, 'lines')));
      }),
  });
  registerGpuEffect('flicker', {
    isNoop: (v) => num(v, 'amount') <= 0,
    apply: (c, src, v, f) =>
      filter(c, 'flicker', FLICKER, src, (u, gl) => {
        const step = Math.floor(f.time * num(v, 'speed'));
        const r = Math.abs(Math.sin(step * 12.9898) * 43758.5453) % 1;
        gl.uniform1f(u('u_gain'), 1 - num(v, 'amount') * r);
      }),
  });
  registerGpuEffect('letterbox', {
    isNoop: (v) => num(v, 'size') <= 0,
    apply: (c, src, v) =>
      filter(c, 'letterbox', LETTERBOX, src, (u, gl) => {
        gl.uniform1f(u('u_size_'), num(v, 'size'));
        gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')));
      }),
  });
  registerGpuEffect('wave-warp', {
    isNoop: (v) => num(v, 'amplitude') <= 0,
    apply: (c, src, v, f) =>
      filter(c, 'wave-warp', WAVE, src, (u, gl) => {
        gl.uniform1f(u('u_amp'), num(v, 'amplitude') * f.pxScale);
        gl.uniform1f(u('u_len'), Math.max(4, num(v, 'length') * f.pxScale));
        gl.uniform1f(u('u_phase'), f.time * num(v, 'speed') * 2 * Math.PI);
        gl.uniform1i(u('u_vertical'), str(v, 'direction') === 'vertical' ? 1 : 0);
      }),
  });
  registerGpuEffect('swirl', {
    isNoop: (v) => num(v, 'angle') === 0,
    apply: (c, src, v) =>
      filter(c, 'swirl', SWIRL, src, (u, gl) => {
        gl.uniform1f(u('u_angle'), (num(v, 'angle') * Math.PI) / 180);
        gl.uniform1f(u('u_radius'), num(v, 'radius'));
      }),
  });
  registerGpuEffect('bulge', {
    isNoop: (v) => num(v, 'amount') === 0,
    apply: (c, src, v) =>
      filter(c, 'bulge', BULGE, src, (u, gl) => {
        gl.uniform1f(u('u_amount'), num(v, 'amount'));
        gl.uniform1f(u('u_radius'), num(v, 'radius'));
      }),
  });
  registerGpuEffect('mirror', {
    apply: (c, src, v) => {
      const mode = ['left', 'right', 'top', 'bottom', 'quad'].indexOf(str(v, 'mode'));
      return filter(c, 'mirror', MIRROR, src, (u, gl) => gl.uniform1i(u('u_mode'), Math.max(0, mode)));
    },
  });
  registerGpuEffect('kaleidoscope', {
    apply: (c, src, v) =>
      filter(c, 'kaleidoscope', KALEIDOSCOPE, src, (u, gl) => {
        gl.uniform1f(u('u_segments'), Math.max(2, Math.round(num(v, 'segments'))));
        gl.uniform1f(u('u_rotation'), (num(v, 'rotation') * Math.PI) / 180);
      }),
  });
}

registerExtraGpuEffects();

import { buildGradeLut, COLOUR_TOOLS, gradeKey, isNeutralGrade, num, str } from '@clipper/core';
import type { Compositor, RenderTarget } from './compositor';
import { filter, gaussianBlur, gpuEffect, registerGpuEffect, type GpuEffect, type Values } from './effects';
import { HEADER } from './shaders';

/**
 * GPU steps for the studio set (core/registry/builtins-studio.ts): the colour grade and the weather, film and stylize
 * overlays. Overlays are drawn only where the picture is, so cut-out clips keep their shape.
 */

const GRADE_SIZE = 33;
/** Grade tables kept per compositor; a scrubbed slider makes a new one each step, so old ones are thrown away. */
const KEEP = 12;
const tables = new WeakMap<Compositor, Map<string, number>>();

function tableFor(c: Compositor, v: Values): number {
  let map = tables.get(c);
  if (!map) tables.set(c, (map = new Map()));
  const key = gradeKey(v);
  let id = map.get(key);
  if (id === undefined) {
    id = c.createTexture3d(GRADE_SIZE, buildGradeLut(v, GRADE_SIZE));
    map.set(key, id);
    if (map.size > KEEP) {
      const [oldKey, oldId] = map.entries().next().value!;
      map.delete(oldKey);
      c.deleteTexture3d(oldId);
    }
  } else {
    // Most recently used goes to the back of the queue.
    map.delete(key);
    map.set(key, id);
  }
  return id;
}

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '').padEnd(6, '0').slice(0, 6);
  const n = Number.parseInt(h, 16);
  return Number.isNaN(n) ? [0, 0, 0] : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

const TABLE = `${HEADER}
uniform sampler3D u_lut;
uniform float u_n;
void main() {
  vec4 src = texture(u_tex0, v_uv);
  vec3 c = clamp(unpremul(src), 0.0, 1.0);
  outColor = vec4(texture(u_lut, c * ((u_n - 1.0) / u_n) + 0.5 / u_n).rgb * src.a, src.a);
}`;

/** Local contrast: the difference from a wide blur (u_tex1), strongest in the midtones. */
const CLARITY = `${HEADER}
uniform sampler2D u_tex1;
uniform float u_amount;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec3 rgb = unpremul(c);
  vec3 soft = unpremul(texture(u_tex1, v_uv));
  float m = 1.0 - pow(abs(luma(rgb) * 2.0 - 1.0), 2.0);
  rgb += (rgb - soft) * u_amount * (0.4 + 0.6 * m);
  outColor = vec4(clamp(rgb, 0.0, 1.0) * c.a, c.a);
}`;

const SNOW = `${HEADER}
uniform float u_amount, u_time;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  float aspect = u_size.x / u_size.y;
  float snow = 0.0;
  for (int i = 0; i < 4; i++) {
    float layer = float(i);
    float scale = 6.0 + layer * 5.0;
    vec2 p = vec2(v_uv.x * aspect, v_uv.y) * scale;
    p.y += u_time * (0.5 + layer * 0.25) * scale * 0.12;
    p.x += sin(u_time * 0.7 + layer * 2.0 + p.y * 0.35) * 0.35;
    vec2 cell = floor(p);
    vec2 at = fract(p) - 0.5 - (vec2(hash(cell + layer), hash(cell.yx + layer * 3.0)) - 0.5) * 0.6;
    float there = step(hash(cell + 11.0 + layer), u_amount * 0.55);
    snow += there * smoothstep(0.13 - layer * 0.012, 0.02, length(at)) * (0.9 - layer * 0.13);
  }
  outColor = vec4(mix(c.rgb, vec3(c.a), clamp(snow, 0.0, 1.0)), c.a);
}`;

const RAIN = `${HEADER}
uniform float u_amount, u_time;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  float aspect = u_size.x / u_size.y;
  float rain = 0.0;
  for (int i = 0; i < 3; i++) {
    float layer = float(i);
    vec2 p = vec2((v_uv.x + v_uv.y * 0.12) * aspect, v_uv.y) * vec2(38.0 + layer * 22.0, 4.0 + layer * 2.0);
    float column = floor(p.x);
    p.y += u_time * (9.0 + layer * 3.0) + hash(vec2(column, layer)) * 17.0;
    float drop = fract(p.y);
    float there = step(hash(vec2(column, floor(p.y) + layer * 7.0)), u_amount * 0.45);
    rain += there * smoothstep(0.35, 0.0, abs(fract(p.x) - 0.5)) * smoothstep(0.0, 0.4, drop) * smoothstep(1.0, 0.6, drop) * (0.5 - layer * 0.1);
  }
  vec3 rgb = c.rgb * (1.0 - 0.12 * u_amount);
  outColor = vec4(mix(rgb, vec3(0.82, 0.86, 0.92) * c.a, clamp(rain, 0.0, 1.0)), c.a);
}`;

const SPARKLE = `${HEADER}
uniform float u_amount, u_time;
uniform vec3 u_color;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  float aspect = u_size.x / u_size.y;
  vec2 p = vec2(v_uv.x * aspect, v_uv.y) * 9.0;
  vec2 cell = floor(p);
  float light = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      vec2 n = cell + vec2(float(x), float(y));
      if (hash(n + 3.0) > u_amount * 0.4) continue;
      vec2 d = p - n - vec2(hash(n), hash(n.yx + 5.0));
      float twinkle = pow(max(0.0, sin(u_time * (2.0 + 3.0 * hash(n + 9.0)) + hash(n + 1.0) * 6.283)), 4.0);
      float star = max(smoothstep(0.035, 0.0, abs(d.x)) * smoothstep(0.45, 0.0, abs(d.y)),
                       smoothstep(0.035, 0.0, abs(d.y)) * smoothstep(0.45, 0.0, abs(d.x)));
      light += (star + smoothstep(0.14, 0.0, length(d))) * twinkle;
    }
  }
  outColor = vec4(min(vec3(c.a), c.rgb + u_color * clamp(light, 0.0, 1.0) * c.a), c.a);
}`;

const LEAK = `${HEADER}
uniform float u_amount, u_time;
uniform vec3 u_color;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec2 a = vec2(0.05 + 0.15 * sin(u_time * 0.6), 0.75 + 0.2 * cos(u_time * 0.45));
  vec2 b = vec2(1.0 - 0.12 * cos(u_time * 0.5), 0.3 + 0.25 * sin(u_time * 0.7));
  float glow = exp(-dot(v_uv - a, v_uv - a) * 5.0) + 0.8 * exp(-dot(v_uv - b, v_uv - b) * 7.0);
  vec3 light = clamp(u_color * glow * u_amount, 0.0, 1.0);
  vec3 rgb = unpremul(c);
  outColor = vec4((1.0 - (1.0 - rgb) * (1.0 - light)) * c.a, c.a);
}`;

const OLD_FILM = `${HEADER}
uniform float u_amount, u_time;
void main() {
  float step_ = floor(u_time * 18.0);
  vec2 jolt = vec2(0.0, (hash(vec2(step_, 4.0)) - 0.5) * 0.006 * u_amount);
  vec4 c = texture(u_tex0, v_uv + jolt);
  vec3 rgb = unpremul(c);
  float l = luma(rgb);
  rgb = mix(rgb, vec3(l) * vec3(1.08, 0.98, 0.82), 0.75 * u_amount);
  rgb *= 1.0 + (hash(vec2(step_, 1.0)) - 0.5) * 0.22 * u_amount;
  for (int i = 0; i < 3; i++) {
    float k = float(i);
    float x = hash(vec2(step_, k + 10.0));
    float on = step(hash(vec2(step_, k + 20.0)), 0.45);
    rgb += on * smoothstep(0.002, 0.0, abs(v_uv.x - x)) * 0.55 * u_amount * (hash(vec2(k, step_)) > 0.5 ? 1.0 : -1.0);
  }
  vec2 cell = floor(v_uv * u_size / max(2.0, u_size.x / 220.0));
  rgb -= step(1.0 - 0.0016 * u_amount, hash(cell + step_)) * 0.8;
  vec2 d = v_uv - 0.5;
  rgb *= 1.0 - dot(d, d) * 0.9 * u_amount;
  outColor = vec4(clamp(rgb, 0.0, 1.0) * c.a, c.a);
}`;

const STATIC = `${HEADER}
uniform float u_amount, u_time;
void main() {
  float step_ = floor(u_time * 30.0);
  float bar = smoothstep(0.12, 0.0, abs(v_uv.y - fract(-u_time * 0.35)));
  vec2 uv = v_uv + vec2((hash(vec2(floor(v_uv.y * 160.0), step_)) - 0.5) * 0.025 * u_amount * (0.3 + bar), 0.0);
  vec4 c = texture(u_tex0, uv);
  float n = hash(floor(v_uv * u_size / max(1.0, u_size.x / 540.0)) + vec2(step_ * 13.0, step_ * 7.0));
  vec3 rgb = mix(unpremul(c), vec3(n), u_amount * (0.45 + 0.35 * bar));
  outColor = vec4(rgb * c.a, c.a);
}`;

const SPOTLIGHT = `${HEADER}
uniform float u_x, u_y, u_r, u_dark;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  vec2 d = (v_uv - vec2(u_x, 1.0 - u_y)) * vec2(u_size.x / u_size.y, 1.0);
  float r = u_r * 0.7;
  float out_ = smoothstep(r * 0.75, r * 1.25, length(d));
  outColor = vec4(c.rgb * (1.0 - u_dark * out_), c.a);
}`;

const GRID = `${HEADER}
uniform float u_count;
void main() { outColor = texture(u_tex0, fract(v_uv * u_count)); }`;

const STROBE = `${HEADER}
uniform vec3 u_color;
uniform float u_mix;
void main() {
  vec4 c = texture(u_tex0, v_uv);
  outColor = vec4(mix(c.rgb, u_color * c.a, u_mix), c.a);
}`;

/** The simple overlays: one pass with the amount and the time. */
function overlay(type: string, frag: string, speedKey?: string): void {
  registerGpuEffect(type, {
    isNoop: (v) => num(v, 'amount') <= 0,
    apply: (c, src, v, f) =>
      filter(c, type, frag, src, (u, gl) => {
        gl.uniform1f(u('u_amount'), num(v, 'amount'));
        gl.uniform1f(u('u_time'), f.time * (speedKey ? num(v, speedKey) : 1));
        if (typeof v['color'] === 'string') gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')));
      }),
  });
}

export function registerStudioGpuEffects(): void {
  // Each colour tool holds its own part of the grade settings, so one routine draws any of them.
  const grade: GpuEffect = {
    isNoop: (v) => isNeutralGrade(v) && !num(v, 'sharpen') && !num(v, 'clarity') && !num(v, 'vignette'),
    apply: (c, src, v, f) => {
      let cur = src;
      const next = (made: RenderTarget): void => {
        if (made === cur) return;
        if (cur !== src) c.release(cur);
        cur = made;
      };
      if (!isNeutralGrade(v)) {
        const table = tableFor(c, v);
        next(
          filter(c, 'grade', TABLE, cur, (u, gl) => {
            c.bind3d(table, 1);
            gl.uniform1i(u('u_lut'), 1);
            gl.uniform1f(u('u_n'), GRADE_SIZE);
          }),
        );
      }
      const clarity = num(v, 'clarity');
      if (clarity) {
        const soft = gaussianBlur(c, cur, 40 * f.pxScale);
        const out = c.acquire(cur.width, cur.height);
        c.pass(c.passProgram('clarity', CLARITY), [cur.layer, soft.layer], out, (u, gl) => {
          gl.uniform1i(u('u_tex1'), 1);
          gl.uniform1f(u('u_amount'), clarity * 0.9);
        });
        if (soft !== cur) c.release(soft);
        next(out);
      }
      if (num(v, 'sharpen') > 0) next(gpuEffect('sharpen')!.apply(c, cur, { amount: num(v, 'sharpen') }, f));
      const vignette = num(v, 'vignette');
      if (vignette)
        next(
          gpuEffect('vignette')!.apply(
            c,
            cur,
            // Below zero the corners are lightened instead.
            { amount: Math.abs(vignette), size: 0.5, softness: 0.7, color: vignette > 0 ? '#000000' : '#ffffff' },
            f,
          ),
        );
      return cur;
    },
  };
  for (const tool of COLOUR_TOOLS) registerGpuEffect(tool, grade);
  overlay('snow', SNOW, 'speed');
  overlay('rain', RAIN, 'speed');
  overlay('sparkle', SPARKLE);
  overlay('light-leak', LEAK);
  overlay('old-film', OLD_FILM);
  overlay('tv-static', STATIC);
  registerGpuEffect('spotlight', {
    isNoop: (v) => num(v, 'dark') <= 0,
    apply: (c, src, v) =>
      filter(c, 'spotlight', SPOTLIGHT, src, (u, gl) => {
        gl.uniform1f(u('u_x'), num(v, 'x'));
        gl.uniform1f(u('u_y'), num(v, 'y'));
        gl.uniform1f(u('u_r'), num(v, 'size'));
        gl.uniform1f(u('u_dark'), num(v, 'dark'));
      }),
  });
  registerGpuEffect('repeat-grid', {
    apply: (c, src, v) => filter(c, 'repeat-grid', GRID, src, (u, gl) => gl.uniform1f(u('u_count'), Math.round(num(v, 'count')))),
  });
  registerGpuEffect('strobe', {
    isNoop: (v, f) => num(v, 'intensity') <= 0 || (f.time * num(v, 'speed')) % 1 >= 0.5,
    apply: (c, src, v) =>
      filter(c, 'strobe', STROBE, src, (u, gl) => {
        gl.uniform3f(u('u_color'), ...hexToRgb(str(v, 'color')));
        gl.uniform1f(u('u_mix'), num(v, 'intensity'));
      }),
  });
}

registerStudioGpuEffects();

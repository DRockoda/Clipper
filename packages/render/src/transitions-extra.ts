import { num, str } from '@clipper/core';
import { direction, registerGpuTransition, simple, T_HEADER } from './transitions';

/** More two-input transition shaders (see core/registry/builtins-extra.ts). `a` goes out, `b` comes in; y = 1 is the top. */

/** Aspect-corrected offset from the middle, so circles stay round. */
const GEO = `${T_HEADER}
vec2 asp() { return vec2(u_size.x / u_size.y, 1.0); }
`;

const IRIS = `${GEO}
uniform bool u_open;
uniform float u_soft;
void main() {
  float maxR = length(asp() * 0.5);
  float d = length((v_uv - 0.5) * asp());
  float s = max(u_soft, 0.001) * maxR;
  float w;
  if (u_open) {
    float R = u_p * (maxR + s);
    w = 1.0 - smoothstep(R - s, R, d);
  } else {
    float R = (1.0 - u_p) * (maxR + s);
    w = smoothstep(R - s, R, d);
  }
  outColor = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), w);
}`;

const CLOCK = `${GEO}
uniform bool u_ccw;
uniform float u_soft;
void main() {
  vec2 d = (v_uv - 0.5) * asp();
  float t = fract(atan(d.x, d.y) / 6.2831853);
  if (u_ccw) t = 1.0 - t;
  float s = max(u_soft, 0.001) * 0.5;
  float edge = u_p * (1.0 + s);
  float w = 1.0 - smoothstep(edge - s, edge, t);
  outColor = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), w);
}`;

const DIAGONAL = `${T_HEADER}
uniform vec2 u_corner;
uniform float u_soft;
void main() {
  float t = (abs(v_uv.x - u_corner.x) + abs(v_uv.y - u_corner.y)) * 0.5;
  float s = max(u_soft, 0.001) * 0.5;
  float edge = u_p * (1.0 + s);
  float w = 1.0 - smoothstep(edge - s, edge, t);
  outColor = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), w);
}`;

/** The front picture splits down the middle and its halves slide apart (open) or together (close) over the one behind. */
const BARN = `${T_HEADER}
uniform bool u_vertical;
uniform bool u_open;
vec4 doors(sampler2D front, sampler2D back, float off) {
  float c = u_vertical ? v_uv.x : v_uv.y;
  float cc = c < 0.5 ? c + off : c - off;
  bool inDoor = c < 0.5 ? cc <= 0.5 : cc > 0.5;
  vec2 q = u_vertical ? vec2(cc, v_uv.y) : vec2(v_uv.x, cc);
  return inDoor ? texture(front, q) : texture(back, v_uv);
}
void main() {
  float e = easeInOut(u_p);
  outColor = u_open ? doors(u_tex0, u_tex1, e * 0.5) : doors(u_tex1, u_tex0, (1.0 - e) * 0.5);
}`;

const BLINDS = `${T_HEADER}
uniform bool u_vertical;
uniform float u_count;
void main() {
  float f = fract((u_vertical ? v_uv.x : v_uv.y) * u_count);
  float edge = u_p * 1.06 - 0.03;
  float w = 1.0 - smoothstep(edge - 0.03, edge + 0.03, f);
  outColor = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), w);
}`;

const CHECKER = `${T_HEADER}
uniform float u_count;
void main() {
  vec2 cells = vec2(u_count, u_count * u_size.y / u_size.x);
  vec2 id = floor(v_uv * cells);
  float parity = mod(id.x + id.y, 2.0);
  float local = clamp(u_p * 2.0 - parity, 0.0, 1.0);
  float w = smoothstep(0.25, 0.75, local);
  outColor = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), w);
}`;

const PIXELATE = `${T_HEADER}
uniform float u_max;
void main() {
  float cell = max(1.0, u_max * sin(3.14159265 * u_p));
  vec2 px = v_uv * u_size;
  vec2 uv = min((floor(px / cell) + 0.5) * cell / u_size, vec2(1.0));
  outColor = mix(texture(u_tex0, uv), texture(u_tex1, uv), smoothstep(0.4, 0.6, u_p));
}`;

const RIPPLE = `${GEO}
uniform float u_amount;
void main() {
  vec2 d = (v_uv - 0.5) * asp();
  float r = length(d);
  float k = u_amount * 0.06 * sin(3.14159265 * u_p);
  vec2 dir = r > 0.0001 ? d / r : vec2(0.0);
  vec2 uv = v_uv + dir * k * sin(r * 38.0 - u_p * 22.0) / asp();
  outColor = mix(A(uv), B(uv), smoothstep(0.35, 0.65, u_p));
}`;

const SWIRL = `${GEO}
uniform float u_amount;
vec2 twist(vec2 uv, float angle) {
  vec2 d = (uv - 0.5) * asp();
  float k = max(0.0, 1.0 - length(d) / length(asp() * 0.5));
  float a = angle * k;
  float ca = cos(a), sa = sin(a);
  d = vec2(d.x * ca - d.y * sa, d.x * sa + d.y * ca);
  return d / asp() + 0.5;
}
void main() {
  float angle = u_amount * 7.0 * sin(3.14159265 * u_p);
  vec2 uv = twist(v_uv, angle);
  outColor = mix(A(uv), B(uv), smoothstep(0.4, 0.6, u_p));
}`;

const CROSS_ZOOM = `${T_HEADER}
uniform float u_strength;
void main() {
  float k = u_strength * 0.9 * sin(3.14159265 * u_p);
  vec4 a = vec4(0.0);
  vec4 b = vec4(0.0);
  for (int i = 0; i < 18; i++) {
    float s = 1.0 - k * float(i) / 17.0;
    vec2 uv = 0.5 + (v_uv - 0.5) * s;
    a += A(uv);
    b += B(uv);
  }
  outColor = mix(a, b, smoothstep(0.35, 0.65, u_p)) / 18.0;
}`;

const LUMA_FADE = `${T_HEADER}
uniform bool u_bright;
void main() {
  vec4 a = texture(u_tex0, v_uv);
  float l = clamp(luma(a.a > 0.0 ? a.rgb / a.a : vec3(0.0)), 0.0, 1.0);
  float o = u_bright ? 1.0 - l : l;
  float w = clamp((u_p - o * 0.7) / 0.3, 0.0, 1.0);
  outColor = mix(a, texture(u_tex1, v_uv), w);
}`;

const PUSH_FADE = `${T_HEADER}
uniform vec2 u_dir;
void main() {
  float e = easeInOut(u_p);
  vec4 a = A(v_uv - e * u_dir * 0.25) * (1.0 - e);
  vec4 b = B(v_uv + (1.0 - e) * u_dir * 0.25) * e;
  outColor = a + b;
}`;

/** Both lids close over the first clip from the top and bottom, then open on the next one. */
const WINK = `${T_HEADER}
void main() {
  float d = abs(v_uv.y - 0.5) * 2.0;
  vec4 lid = vec4(0.0, 0.0, 0.0, 1.0);
  if (u_p < 0.5) {
    float e = easeInOut(u_p * 2.0);
    float w = smoothstep(1.0 - e - 0.03, 1.0 - e + 0.03, d);
    outColor = mix(texture(u_tex0, v_uv), lid, w);
  } else {
    float o = easeInOut((u_p - 0.5) * 2.0);
    float w = smoothstep(o - 0.03, o + 0.03, d);
    outColor = mix(texture(u_tex1, v_uv), lid, w);
  }
}`;

/** The picture is pulled out along one axis into a smear, and the next one snaps back in. */
const STRETCH = `${T_HEADER}
uniform bool u_vertical;
uniform float u_strength;
void main() {
  float k = u_strength * 3.0 * sin(3.14159265 * u_p);
  float s = 1.0 / (1.0 + k);
  vec4 a = vec4(0.0);
  vec4 b = vec4(0.0);
  for (int i = 0; i < 12; i++) {
    float t = float(i) / 11.0 - 0.5;
    vec2 uv = v_uv;
    if (u_vertical) uv.y = 0.5 + (v_uv.y - 0.5) * s + t * k * 0.05;
    else uv.x = 0.5 + (v_uv.x - 0.5) * s + t * k * 0.05;
    a += A(uv);
    b += B(uv);
  }
  outColor = mix(a, b, smoothstep(0.4, 0.6, u_p)) / 12.0;
}`;

/** The clip turns like a card on a vertical axis, edge-on at the middle, and the next one turns in on its back. */
const FLIP = `${T_HEADER}
uniform bool u_right;
void main() {
  bool first = u_p < 0.5;
  float ang = (first ? u_p : 1.0 - u_p) * 3.14159265;
  float c = max(cos(ang), 0.0001);
  float s = sin(ang);
  float side = (u_right ? 1.0 : -1.0) * (first ? 1.0 : -1.0);
  float x = v_uv.x - 0.5;
  float persp = 1.0 + side * x * s * 0.6;
  vec2 uv = vec2(0.5 + x / c, 0.5 + (v_uv.y - 0.5) * persp);
  vec4 col = first ? A(uv) : B(uv);
  col.rgb *= 1.0 - 0.35 * s;
  outColor = over(col, vec4(0.0, 0.0, 0.0, 1.0));
}`;

/** A warm light leak burns across the cut, like a strip of old film, and fades as the next clip arrives. */
const FILM_BURN = `${T_HEADER}
uniform float u_amount;
float burnNoise(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec4 base = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), smoothstep(0.35, 0.65, u_p));
  float k = pow(sin(3.14159265 * u_p), 1.4) * u_amount;
  vec2 d = v_uv - vec2(1.15 - 1.3 * u_p, 0.5 + 0.25 * sin(u_p * 5.0));
  float glow = exp(-dot(d, d) * 3.5);
  float flicker = 0.85 + 0.15 * burnNoise(vec2(floor(u_p * 24.0), 3.0));
  vec3 warm = mix(vec3(1.0, 0.35, 0.05), vec3(1.0, 0.85, 0.45), glow * glow);
  vec3 leak = warm * (glow * 1.25 + 0.12) * k * flicker;
  outColor = vec4(base.rgb + leak * base.a, base.a);
}`;

const CORNERS: Record<string, [number, number]> = {
  'top-left': [0, 1],
  'top-right': [1, 1],
  'bottom-left': [0, 0],
  'bottom-right': [1, 0],
};

export function registerExtraGpuTransitions(): void {
  registerGpuTransition(
    'iris',
    simple('iris', IRIS, (u, gl, v) => {
      gl.uniform1i(u('u_open'), str(v, 'direction') === 'close' ? 0 : 1);
      gl.uniform1f(u('u_soft'), num(v, 'softness'));
    }),
  );
  registerGpuTransition(
    'clock-wipe',
    simple('clock', CLOCK, (u, gl, v) => {
      gl.uniform1i(u('u_ccw'), str(v, 'direction') === 'ccw' ? 1 : 0);
      gl.uniform1f(u('u_soft'), num(v, 'softness'));
    }),
  );
  registerGpuTransition(
    'diagonal-wipe',
    simple('diagonal', DIAGONAL, (u, gl, v) => {
      gl.uniform2f(u('u_corner'), ...(CORNERS[str(v, 'corner')] ?? CORNERS['top-left']!));
      gl.uniform1f(u('u_soft'), num(v, 'softness'));
    }),
  );
  registerGpuTransition(
    'barn-door',
    simple('barn', BARN, (u, gl, v) => {
      gl.uniform1i(u('u_vertical'), str(v, 'axis') === 'horizontal' ? 0 : 1);
      gl.uniform1i(u('u_open'), str(v, 'direction') === 'close' ? 0 : 1);
    }),
  );
  registerGpuTransition(
    'blinds',
    simple('blinds', BLINDS, (u, gl, v) => {
      gl.uniform1i(u('u_vertical'), str(v, 'axis') === 'vertical' ? 1 : 0);
      gl.uniform1f(u('u_count'), Math.max(2, Math.round(num(v, 'count'))));
    }),
  );
  registerGpuTransition(
    'checkerboard',
    simple('checker', CHECKER, (u, gl, v) => gl.uniform1f(u('u_count'), Math.max(2, Math.round(num(v, 'count'))))),
  );
  registerGpuTransition('pixelate', {
    apply(c, a, b, p, v, px, dst) {
      simple('pixelate', PIXELATE, (u, gl) => gl.uniform1f(u('u_max'), Math.max(2, num(v, 'size') * px))).apply(c, a, b, p, v, px, dst);
    },
  });
  registerGpuTransition(
    'ripple',
    simple('ripple', RIPPLE, (u, gl, v) => gl.uniform1f(u('u_amount'), num(v, 'amount'))),
  );
  registerGpuTransition(
    'swirl',
    simple('swirl-t', SWIRL, (u, gl, v) => gl.uniform1f(u('u_amount'), num(v, 'amount'))),
  );
  registerGpuTransition(
    'cross-zoom',
    simple('cross-zoom', CROSS_ZOOM, (u, gl, v) => gl.uniform1f(u('u_strength'), num(v, 'strength'))),
  );
  registerGpuTransition(
    'luma-fade',
    simple('luma-fade', LUMA_FADE, (u, gl, v) => gl.uniform1i(u('u_bright'), str(v, 'order') === 'dark' ? 0 : 1)),
  );
  registerGpuTransition(
    'push-fade',
    simple('push-fade', PUSH_FADE, (u, gl, v) => gl.uniform2f(u('u_dir'), ...direction(v))),
  );
  registerGpuTransition('wink', simple('wink', WINK));
  registerGpuTransition(
    'stretch',
    simple('stretch', STRETCH, (u, gl, v) => {
      gl.uniform1i(u('u_vertical'), str(v, 'axis') === 'vertical' ? 1 : 0);
      gl.uniform1f(u('u_strength'), num(v, 'strength'));
    }),
  );
  registerGpuTransition(
    'flip',
    simple('flip', FLIP, (u, gl, v) => gl.uniform1i(u('u_right'), str(v, 'direction') === 'right' ? 1 : 0)),
  );
  registerGpuTransition(
    'film-burn',
    simple('film-burn', FILM_BURN, (u, gl, v) => gl.uniform1f(u('u_amount'), num(v, 'amount'))),
  );
}

registerExtraGpuTransitions();

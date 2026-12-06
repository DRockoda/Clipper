/** GLSL shared by effect and transition passes. Colours in render targets are premultiplied. */

export const HEADER = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 v_uv;
uniform sampler2D u_tex0;
uniform vec2 u_texel0;
uniform vec2 u_size;
out vec4 outColor;
vec3 unpremul(vec4 c) { return c.a > 0.0 ? c.rgb / c.a : vec3(0.0); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

/** 1D blur along u_dir (a step in uv), 25 taps; Gaussian (u_sigma in steps) or box when u_box is set. */
export const BLUR_1D = `${HEADER}
uniform vec2 u_dir;
uniform float u_sigma;
uniform bool u_box;
void main() {
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int i = -12; i <= 12; i++) {
    float x = float(i);
    float w = u_box ? 1.0 : exp(-0.5 * x * x / (u_sigma * u_sigma));
    sum += texture(u_tex0, v_uv + u_dir * x) * w;
    wsum += w;
  }
  outColor = sum / wsum;
}`;

/** Plain copy (with an optional opacity). */
export const COPY = `${HEADER}
uniform float u_opacity;
void main() { outColor = texture(u_tex0, v_uv) * u_opacity; }`;

import { FULL_UV, rotatedSize, type Rect } from './geometry';

/**
 * WebGL2 compositor. The same instance type renders the live preview and every exported frame,
 * so what you see is what you export (docs/SPEC.md §8.2).
 *
 * Coordinates: canvas pixels, origin top-left. Crops are normalized (0..1) in the source's
 * display orientation (after rotation metadata is applied).
 */

export type Rotation = 0 | 90 | 180 | 270;
export type RGBA = [number, number, number, number];

export interface LayerTexture {
  readonly id: number;
  /** Display size after rotation. */
  width: number;
  height: number;
  rotation: Rotation;
  /** True for framebuffer textures (stored bottom-up). */
  readonly flipY: boolean;
}

export interface DrawOptions {
  dst: Rect;
  crop?: Rect;
  opacity?: number;
  cornerRadius?: number;
  borderWidth?: number;
  borderColor?: RGBA;
  /** Multiplies the sampled colour (premultiplied). Used for solid fills with the white texture. */
  tint?: RGBA;
  /** Radians, clockwise, about the centre of `dst`. */
  rotation?: number;
  /** Mirror the image inside `dst`. */
  flipH?: boolean;
  flipV?: boolean;
}

export interface CompositorOptions {
  /** Needed when the canvas is read after the frame task ends (e.g. some capture paths). */
  preserveDrawingBuffer?: boolean;
}

/** An offscreen colour buffer. Its `layer` can be drawn like any texture. */
export interface RenderTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  layer: LayerTexture;
  width: number;
  height: number;
}
type Framebuffer = RenderTarget;

/** A full-screen fragment program for filter and transition passes (see `pass`). */
export interface PassProgram {
  program: WebGLProgram;
  uniform(name: string): WebGLUniformLocation | null;
}

/** Vertex shader for full-screen passes. Inputs and outputs are render targets (bottom-up), so v_uv maps 1:1. */
const PASS_VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos;
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
}`;

const VERT = `#version 300 es
in vec2 a_pos;
uniform vec2 u_resolution;
uniform vec4 u_dst;
uniform vec4 u_crop;
uniform int u_rot;
uniform bool u_flipY;
uniform float u_angle;
uniform vec2 u_mirror;
out vec2 v_uv;
out vec2 v_local;
void main() {
  // Rotate about the centre of dst (y points down, so a positive angle turns clockwise).
  vec2 half_ = u_dst.zw * 0.5;
  vec2 local = a_pos * u_dst.zw - half_;
  float c = cos(u_angle);
  float s = sin(u_angle);
  vec2 px = u_dst.xy + half_ + vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  gl_Position = vec4(px.x / u_resolution.x * 2.0 - 1.0, 1.0 - px.y / u_resolution.y * 2.0, 0.0, 1.0);
  vec2 m = mix(a_pos, 1.0 - a_pos, u_mirror);
  vec2 d = u_crop.xy + m * u_crop.zw;
  vec2 t = d;
  if (u_rot == 1) t = vec2(d.y, 1.0 - d.x);
  else if (u_rot == 2) t = vec2(1.0 - d.x, 1.0 - d.y);
  else if (u_rot == 3) t = vec2(1.0 - d.y, d.x);
  if (u_flipY) t.y = 1.0 - t.y;
  v_uv = t;
  v_local = a_pos;
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_local;
uniform sampler2D u_tex;
uniform float u_opacity;
uniform vec2 u_size;
uniform float u_radius;
uniform float u_border;
uniform vec4 u_borderColor;
uniform vec4 u_tint;
out vec4 outColor;
float roundedBox(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  vec4 c = texture(u_tex, v_uv) * u_tint;
  float alpha = 1.0;
  if (u_radius > 0.0 || u_border > 0.0) {
    vec2 p = (v_local - 0.5) * u_size;
    float d = roundedBox(p, u_size * 0.5, u_radius);
    alpha = 1.0 - smoothstep(-1.0, 0.0, d);
    if (u_border > 0.0) {
      float ring = smoothstep(-u_border - 1.0, -u_border, d);
      c = mix(c, vec4(u_borderColor.rgb * u_borderColor.a, u_borderColor.a), ring);
    }
  }
  outColor = c * (alpha * u_opacity);
}`;

/** Separable 9-tap Gaussian using linear-sampling offsets (5 fetches per pass). */
const BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_dir;
out vec4 outColor;
void main() {
  vec4 c = texture(u_tex, v_uv) * 0.2270270270;
  c += texture(u_tex, v_uv + u_dir * 1.3846153846) * 0.3162162162;
  c += texture(u_tex, v_uv - u_dir * 1.3846153846) * 0.3162162162;
  c += texture(u_tex, v_uv + u_dir * 3.2307692308) * 0.0702702703;
  c += texture(u_tex, v_uv - u_dir * 3.2307692308) * 0.0702702703;
  outColor = c;
}`;

type Uniforms = Record<string, WebGLUniformLocation | null>;

export class Compositor {
  readonly gl: WebGL2RenderingContext;
  private readonly quadProgram: WebGLProgram;
  private readonly blurProgram: WebGLProgram;
  private readonly quadU: Uniforms;
  private readonly blurU: Uniforms;
  private readonly vao: WebGLVertexArrayObject;
  private readonly quadBuffer: WebGLBuffer;
  private readonly textures = new Map<number, WebGLTexture>();
  private readonly framebuffers = new Map<string, Framebuffer[]>();
  /** Free pooled targets by size. */
  private readonly pool = new Map<string, RenderTarget[]>();
  private readonly pooled = new Set<RenderTarget>();
  private readonly programs = new Map<string, PassProgram>();
  private readonly textures3d = new Map<number, WebGLTexture>();
  private current: RenderTarget | null = null;
  private nextId = 1;
  private target: { width: number; height: number };
  readonly white: LayerTexture;
  contextLost = false;

  constructor(
    readonly canvas: HTMLCanvasElement | OffscreenCanvas,
    options: CompositorOptions = {},
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
      powerPreference: 'high-performance',
      desynchronized: false,
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available on this device.');
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });

    this.quadProgram = link(gl, VERT, FRAG);
    this.blurProgram = link(gl, VERT, BLUR_FRAG);
    this.quadU = uniforms(gl, this.quadProgram, [
      'u_resolution',
      'u_dst',
      'u_crop',
      'u_rot',
      'u_flipY',
      'u_tex',
      'u_opacity',
      'u_size',
      'u_radius',
      'u_border',
      'u_borderColor',
      'u_tint',
      'u_angle',
      'u_mirror',
    ]);
    this.blurU = uniforms(gl, this.blurProgram, ['u_resolution', 'u_dst', 'u_crop', 'u_rot', 'u_flipY', 'u_tex', 'u_dir']);

    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    if (!vao || !buf) throw new Error('Failed to allocate WebGL buffers.');
    this.vao = vao;
    this.quadBuffer = buf;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    for (const program of [this.quadProgram, this.blurProgram]) {
      const loc = gl.getAttribLocation(program, 'a_pos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    this.target = { width: canvas.width, height: canvas.height };
    this.white = this.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.textures.get(this.white.id)!);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    this.white.width = 1;
    this.white.height = 1;
  }

  get width(): number {
    return this.canvas.width;
  }
  get height(): number {
    return this.canvas.height;
  }

  resize(width: number, height: number): void {
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  createTexture(): LayerTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create texture.');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const id = this.nextId++;
    this.textures.set(id, tex);
    return { id, width: 0, height: 0, rotation: 0, flipY: false };
  }

  /**
   * Uploads an image/video frame. `codedWidth/Height` are the source's size before rotation;
   * `rotation` is the clockwise display rotation from the file's metadata. Pass
   * `hasAlpha: true` for canvases with transparency (text), so edges blend correctly.
   */
  upload(
    texture: LayerTexture,
    source: TexImageSource,
    codedWidth: number,
    codedHeight: number,
    rotation: Rotation = 0,
    hasAlpha = false,
  ): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.textures.get(texture.id)!);
    // Opaque video frames skip premultiplication (keeps the fast GPU copy path).
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, hasAlpha);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    const size = rotatedSize(codedWidth, codedHeight, rotation);
    texture.width = size.width;
    texture.height = size.height;
    texture.rotation = rotation;
  }

  deleteTexture(texture: LayerTexture): void {
    const tex = this.textures.get(texture.id);
    if (tex) this.gl.deleteTexture(tex);
    this.textures.delete(texture.id);
  }

  /** Starts a frame on the canvas. */
  begin(clear: RGBA = [0, 0, 0, 1]): void {
    this.setTarget(null);
    this.clear(clear);
  }

  /** Where draws and passes go: a render target, or the canvas (null). */
  setTarget(target: RenderTarget | null): void {
    const gl = this.gl;
    this.current = target;
    if (target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.width, target.height);
      this.target = { width: target.width, height: target.height };
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.target = { width: this.canvas.width, height: this.canvas.height };
      gl.viewport(0, 0, this.target.width, this.target.height);
    }
  }

  get currentTarget(): RenderTarget | null {
    return this.current;
  }

  /** Clears the current target (premultiplied colour; transparent by default). */
  clear(color: RGBA = [0, 0, 0, 0]): void {
    const gl = this.gl;
    gl.clearColor(color[0] * color[3], color[1] * color[3], color[2] * color[3], color[3]);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** A render target from the pool (contents undefined). Give it back with `release`. */
  acquire(width: number, height: number): RenderTarget {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const key = `${w}x${h}`;
    const free = this.pool.get(key);
    const target = free?.pop() ?? this.createFramebuffer(w, h);
    this.pooled.add(target);
    return target;
  }

  release(target: RenderTarget): void {
    if (!this.pooled.delete(target)) return;
    const key = `${target.width}x${target.height}`;
    let free = this.pool.get(key);
    if (!free) {
      free = [];
      this.pool.set(key, free);
    }
    free.push(target);
  }

  /** Frees pooled targets that are not in use (e.g. after the output size changed). */
  trimPool(): void {
    const gl = this.gl;
    for (const list of this.pool.values())
      for (const t of list) {
        gl.deleteFramebuffer(t.fbo);
        gl.deleteTexture(t.tex);
        this.textures.delete(t.layer.id);
      }
    this.pool.clear();
  }

  /** Compiles (once per key) a full-screen fragment program for `pass`. */
  passProgram(key: string, fragment: string): PassProgram {
    let p = this.programs.get(key);
    if (!p) {
      const program = link(this.gl, PASS_VERT, fragment);
      const cache = new Map<string, WebGLUniformLocation | null>();
      const gl = this.gl;
      p = {
        program,
        uniform: (name) => {
          if (!cache.has(name)) cache.set(name, gl.getUniformLocation(program, name));
          return cache.get(name)!;
        },
      };
      this.programs.set(key, p);
    }
    return p;
  }

  /**
   * Runs a full-screen pass into `dst` (null = canvas). Inputs bind to u_tex0, u_tex1…, with their
   * texel sizes in u_texel0… `blend` composites over what's there (premultiplied); otherwise it
   * replaces it.
   */
  pass(
    program: PassProgram,
    inputs: ReadonlyArray<LayerTexture>,
    dst: RenderTarget | null,
    setup?: (u: (name: string) => WebGLUniformLocation | null, gl: WebGL2RenderingContext) => void,
    blend = false,
  ): void {
    const gl = this.gl;
    this.setTarget(dst);
    gl.useProgram(program.program);
    gl.bindVertexArray(this.vao);
    inputs.forEach((tex, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.get(tex.id)!);
      gl.uniform1i(program.uniform(`u_tex${i}`), i);
      gl.uniform2f(program.uniform(`u_texel${i}`), 1 / Math.max(1, tex.width), 1 / Math.max(1, tex.height));
    });
    gl.uniform2f(program.uniform('u_size'), this.target.width, this.target.height);
    setup?.(program.uniform, gl);
    if (!blend) gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (!blend) gl.enable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Binds a 3D texture (e.g. a colour LUT) to a texture unit for the next pass. */
  bind3d(id: number, unit: number): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_3D, this.textures3d.get(id) ?? null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Uploads an RGBA8 cube (size³ texels, red fastest) and returns its id. */
  createTexture3d(size: number, data: Uint8Array): number {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create 3D texture.');
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindTexture(gl.TEXTURE_3D, null);
    const id = this.nextId++;
    this.textures3d.set(id, tex);
    return id;
  }

  deleteTexture3d(id: number): void {
    const tex = this.textures3d.get(id);
    if (tex) this.gl.deleteTexture(tex);
    this.textures3d.delete(id);
  }

  /** A pooled copy of what the current target (or the canvas) holds now. Give it back with `release`. */
  snapshot(): RenderTarget {
    const gl = this.gl;
    const from = this.current;
    const { width, height } = this.target;
    const copy = this.acquire(width, height);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from ? from.fbo : null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, copy.fbo);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    this.setTarget(from);
    return copy;
  }

  /** Copies `texture` (with crop) into `dst`, filling it, replacing its contents. */
  copyInto(texture: LayerTexture, dst: RenderTarget, crop?: Rect): void {
    const gl = this.gl;
    this.setTarget(dst);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    this.draw(texture, { dst: { x: 0, y: 0, width: dst.width, height: dst.height }, crop });
    gl.enable(gl.BLEND);
  }

  draw(texture: LayerTexture, options: DrawOptions): void {
    const gl = this.gl;
    const u = this.quadU;
    const crop = options.crop ?? FULL_UV;
    gl.useProgram(this.quadProgram);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures.get(texture.id)!);
    gl.uniform1i(u.u_tex!, 0);
    gl.uniform2f(u.u_resolution!, this.target.width, this.target.height);
    gl.uniform4f(u.u_dst!, options.dst.x, options.dst.y, options.dst.width, options.dst.height);
    gl.uniform4f(u.u_crop!, crop.x, crop.y, crop.width, crop.height);
    gl.uniform1i(u.u_rot!, texture.rotation / 90);
    gl.uniform1i(u.u_flipY!, texture.flipY ? 1 : 0);
    gl.uniform1f(u.u_opacity!, options.opacity ?? 1);
    gl.uniform2f(u.u_size!, options.dst.width, options.dst.height);
    gl.uniform1f(u.u_radius!, options.cornerRadius ?? 0);
    gl.uniform1f(u.u_border!, options.borderWidth ?? 0);
    const bc = options.borderColor ?? [1, 1, 1, 1];
    gl.uniform4f(u.u_borderColor!, bc[0], bc[1], bc[2], bc[3]);
    const tint = options.tint ?? [1, 1, 1, 1];
    gl.uniform4f(u.u_tint!, tint[0] * tint[3], tint[1] * tint[3], tint[2] * tint[3], tint[3]);
    gl.uniform1f(u.u_angle!, options.rotation ?? 0);
    gl.uniform2f(u.u_mirror!, options.flipH ? 1 : 0, options.flipV ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Solid rectangle (premultiplied colour). */
  fillRect(dst: Rect, color: RGBA, cornerRadius = 0): void {
    this.draw(this.white, { dst, tint: color, cornerRadius });
  }

  /**
   * Draws a heavily blurred copy of `texture` into `dst`, e.g. the blurred background behind a
   * horizontal video in a vertical frame. Blurs at quarter resolution for speed.
   */
  drawBlurred(texture: LayerTexture, dst: Rect, crop: Rect = FULL_UV, passes = 3, opacity = 1, amount = 0.5): void {
    const gl = this.gl;
    // 0.5 is the usual look. Softer keeps the size of the blur steps and takes them away; stronger works on a smaller copy, so
    // the same few passes reach further without showing steps.
    const s = Math.min(1, Math.max(0, amount)) / 0.5;
    const down = 4 * Math.max(1, s * s);
    const spreadScale = Math.min(1, s);
    const w = Math.max(1, Math.round(dst.width / down));
    const h = Math.max(1, Math.round(dst.height / down));
    const [a, b] = this.framebufferPair(w, h);
    const back = this.current;

    // 1. Source → A (downscale)
    this.bindTarget(a);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    this.draw(texture, { dst: { x: 0, y: 0, width: w, height: h }, crop });

    // 2. Ping-pong blur
    gl.useProgram(this.blurProgram);
    const u = this.blurU;
    gl.uniform1i(u.u_tex!, 0);
    gl.uniform4f(u.u_crop!, 0, 0, 1, 1);
    gl.uniform1i(u.u_rot!, 0);
    gl.uniform1i(u.u_flipY!, 1);
    for (let i = 0; i < passes; i++) {
      const spread = (1 + i * 0.75) * spreadScale;
      this.blurPass(a, b, spread / w, 0);
      this.blurPass(b, a, 0, spread / h);
    }
    gl.enable(gl.BLEND);

    // 3. A → where we were drawing
    this.setTarget(back);
    this.draw(a.layer, { dst, opacity });
  }

  /**
   * Frees GPU resources. Chromium allows ~16 live WebGL contexts and silently kills the oldest
   * one (often the preview), so short-lived compositors (export) pass `releaseContext`.
   */
  dispose(releaseContext = false): void {
    const gl = this.gl;
    for (const tex of this.textures.values()) gl.deleteTexture(tex);
    this.textures.clear();
    for (const list of this.framebuffers.values()) {
      for (const fb of list) {
        gl.deleteFramebuffer(fb.fbo);
        gl.deleteTexture(fb.tex);
      }
    }
    this.framebuffers.clear();
    for (const t of [...this.pooled, ...[...this.pool.values()].flat()]) gl.deleteFramebuffer(t.fbo);
    this.pool.clear();
    this.pooled.clear();
    for (const p of this.programs.values()) gl.deleteProgram(p.program);
    this.programs.clear();
    for (const t of this.textures3d.values()) gl.deleteTexture(t);
    this.textures3d.clear();
    gl.deleteProgram(this.quadProgram);
    gl.deleteProgram(this.blurProgram);
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.quadBuffer);
    if (releaseContext) gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  // -------------------------------------------------------------------------------------------

  private blurPass(src: Framebuffer, dst: Framebuffer, dx: number, dy: number): void {
    const gl = this.gl;
    this.bindTarget(dst);
    gl.useProgram(this.blurProgram);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform2f(this.blurU.u_resolution!, dst.width, dst.height);
    gl.uniform4f(this.blurU.u_dst!, 0, 0, dst.width, dst.height);
    gl.uniform2f(this.blurU.u_dir!, dx, dy);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private bindTarget(fb: Framebuffer): void {
    this.setTarget(fb);
  }

  private framebufferPair(width: number, height: number): [Framebuffer, Framebuffer] {
    const key = `${width}x${height}`;
    let pair = this.framebuffers.get(key);
    if (!pair) {
      pair = [this.createFramebuffer(width, height), this.createFramebuffer(width, height)];
      this.framebuffers.set(key, pair);
    }
    return pair as [Framebuffer, Framebuffer];
  }

  private createFramebuffer(width: number, height: number): Framebuffer {
    const gl = this.gl;
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) throw new Error('Failed to create framebuffer.');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const id = this.nextId++;
    this.textures.set(id, tex);
    return { fbo, tex, width, height, layer: { id, width, height, rotation: 0, flipY: true } };
  }
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create shader.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, vert: string, frag: string): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error('Failed to create program.');
  const vs = compile(gl, gl.VERTEX_SHADER, vert);
  const fs = compile(gl, gl.FRAGMENT_SHADER, frag);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, 'a_pos');
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Program link failed: ${gl.getProgramInfoLog(program)}`);
  }
  return program;
}

function uniforms(gl: WebGL2RenderingContext, program: WebGLProgram, names: string[]): Uniforms {
  const out: Uniforms = {};
  for (const name of names) out[name] = gl.getUniformLocation(program, name);
  return out;
}

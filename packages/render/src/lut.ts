/**
 * Colour looks for the Filter effect, generated as 3D lookup tables (LUTs) so any look, built-in
 * or loaded from a .cube file later, runs through the same shader.
 */

export const LUT_SIZE = 32;

type Rgb = [number, number, number];

const clamp = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const luma = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const saturate = (c: Rgb, s: number): Rgb => {
  const l = luma(c);
  return [mix(l, c[0], s), mix(l, c[1], s), mix(l, c[2], s)];
};
/** Gentle S-curve around mid-grey; k > 0 adds contrast. */
const curve = (x: number, k: number): number => clamp(x + k * x * (1 - x) * (x - 0.5) * 4);
const contrast = (c: Rgb, k: number): Rgb => [curve(c[0], k), curve(c[1], k), curve(c[2], k)];
const lift = (c: Rgb, black: number, white = 1): Rgb => c.map((v) => black + v * (white - black)) as Rgb;
/** Pushes shadows toward one colour and highlights toward another. */
const splitTone = (c: Rgb, shadow: Rgb, highlight: Rgb, amount: number): Rgb => {
  const l = luma(c);
  const ws = (1 - l) ** 2 * amount;
  const wh = l ** 2 * amount;
  return [
    c[0] + (shadow[0] - 0.5) * ws + (highlight[0] - 0.5) * wh,
    c[1] + (shadow[1] - 0.5) * ws + (highlight[1] - 0.5) * wh,
    c[2] + (shadow[2] - 0.5) * ws + (highlight[2] - 0.5) * wh,
  ];
};

const LOOKS: Record<string, (c: Rgb) => Rgb> = {
  cinematic: (c) => contrast(splitTone(saturate(lift(c, 0.03, 0.97), 0.88), [0.35, 0.55, 0.6], [0.62, 0.52, 0.42], 0.35), 0.25),
  'teal-orange': (c) => contrast(splitTone(saturate(c, 1.05), [0.2, 0.55, 0.62], [0.75, 0.52, 0.32], 0.6), 0.2),
  warm: (c) => [c[0] * 1.06 + 0.02, c[1] * 1.01 + 0.01, c[2] * 0.88],
  cool: (c) => [c[0] * 0.9, c[1] * 1.0, c[2] * 1.08 + 0.02],
  bw: (c) => {
    const l = curve(0.25 * c[0] + 0.65 * c[1] + 0.1 * c[2], 0.3);
    return [l, l, l];
  },
  vintage: (c) => {
    const s = saturate(lift(c, 0.09, 0.92), 0.7);
    return contrast([s[0] * 1.04 + 0.02, s[1] * 1.0 + 0.015, s[2] * 0.85 + 0.03], -0.1);
  },
  vivid: (c) => contrast(saturate(c, 1.38), 0.25),
  faded: (c) => contrast(saturate(lift(c, 0.12, 0.95), 0.85), -0.2),
};

export function lookNames(): string[] {
  return Object.keys(LOOKS);
}

/** Looks from content packs (.cube files), already resampled to LUT_SIZE³ RGBA8. They win over built-in looks with the same id. */
const registered = new Map<string, Uint8Array>();
let revision = 0;

export function setRegisteredLuts(luts: ReadonlyMap<string, Uint8Array>): void {
  registered.clear();
  for (const [id, data] of luts) {
    if (data.length !== LUT_SIZE ** 3 * 4) throw new Error(`LUT ${id} must be ${LUT_SIZE}³ RGBA`);
    registered.set(id, data);
  }
  revision++;
}

/** Changes whenever the registered looks do (GPU textures are cached per revision). */
export function lutRevision(): number {
  return revision;
}

/** RGBA8 cube data, red fastest, then green, then blue. Unknown looks are the identity (no change). */
export function buildLut(look: string, size = LUT_SIZE): Uint8Array {
  const pack = size === LUT_SIZE ? registered.get(look) : undefined;
  if (pack) return pack;
  const fn = LOOKS[look] ?? ((c: Rgb) => c);
  const data = new Uint8Array(size * size * size * 4);
  let o = 0;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const out = fn([r / (size - 1), g / (size - 1), b / (size - 1)]);
        data[o++] = Math.round(clamp(out[0]) * 255);
        data[o++] = Math.round(clamp(out[1]) * 255);
        data[o++] = Math.round(clamp(out[2]) * 255);
        data[o++] = 255;
      }
  return data;
}

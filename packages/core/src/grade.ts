import type { ParamValue, Params } from './schema/project';

/**
 * The advanced colour controls ("Colour" in the Inspector). Everything that changes one pixel on its own (the sliders, the
 * curves, the colour wheels, the HSL bands and an imported LUT) is worked out here and baked into one 3D lookup table, which
 * the preview and the export both draw with. Sharpen, clarity and vignette look at neighbouring pixels, so the renderer does
 * those itself.
 */

export type Rgb = [number, number, number];

export interface CurvePoint {
  x: number;
  y: number;
}

export const CURVE_CHANNELS = ['curveRgb', 'curveR', 'curveG', 'curveB'] as const;
export type CurveChannel = (typeof CURVE_CHANNELS)[number];

export const WHEELS = [
  { id: 'lift', label: 'Shadows' },
  { id: 'gamma', label: 'Midtones' },
  { id: 'gain', label: 'Highlights' },
] as const;
export type WheelId = (typeof WHEELS)[number]['id'];

/** The colour bands of the HSL controls, with the hue (degrees) each sits on. */
export const HSL_BANDS = [
  { id: 'red', label: 'Red', hue: 0, swatch: '#e5484d' },
  { id: 'orange', label: 'Orange', hue: 30, swatch: '#f76b15' },
  { id: 'yellow', label: 'Yellow', hue: 60, swatch: '#ffd60a' },
  { id: 'green', label: 'Green', hue: 120, swatch: '#46a758' },
  { id: 'aqua', label: 'Aqua', hue: 180, swatch: '#12a594' },
  { id: 'blue', label: 'Blue', hue: 240, swatch: '#0090ff' },
  { id: 'purple', label: 'Purple', hue: 280, swatch: '#8e4ec6' },
  { id: 'magenta', label: 'Magenta', hue: 320, swatch: '#d6409f' },
] as const;
export type HslBand = (typeof HSL_BANDS)[number]['id'];

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const luma = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

const number = (v: Readonly<Record<string, ParamValue>>, key: string): number => (typeof v[key] === 'number' ? (v[key] as number) : 0);
const text = (v: Readonly<Record<string, ParamValue>>, key: string): string => (typeof v[key] === 'string' ? (v[key] as string) : '');

// ------------------------------------------------------------------ curves

/** "x,y x,y …" into points sorted by x. Empty or unreadable text is the straight line. */
export function parseCurve(value: string): CurvePoint[] {
  const points = value
    .split(' ')
    .map((pair) => pair.split(',').map(Number))
    .filter((p) => p.length === 2 && p.every(Number.isFinite))
    .map(([x, y]) => ({ x: clamp01(x!), y: clamp01(y!) }))
    .sort((a, b) => a.x - b.x)
    .filter((p, i, all) => i === 0 || p.x - all[i - 1]!.x > 1e-4);
  return points.length >= 2
    ? points
    : [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ];
}

/** Points back into text; the untouched straight line is "". */
export function formatCurve(points: readonly CurvePoint[]): string {
  const straight = points.length === 2 && points.every((p) => Math.abs(p.x - p.y) < 1e-4 && (p.x === 0 || p.x === 1));
  return straight ? '' : points.map((p) => `${Math.round(p.x * 1000) / 1000},${Math.round(p.y * 1000) / 1000}`).join(' ');
}

/**
 * The smooth curve through the points as a function: a monotone cubic, so it never overshoots between two points. Flat
 * before the first point and after the last.
 */
export function curveFunction(points: readonly CurvePoint[]): (x: number) => number {
  const n = points.length;
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) slope.push((points[i + 1]!.y - points[i]!.y) / (points[i + 1]!.x - points[i]!.x));
  const m: number[] = points.map((_, i) => {
    if (i === 0) return slope[0]!;
    if (i === n - 1) return slope[n - 2]!;
    return slope[i - 1]! * slope[i]! <= 0 ? 0 : (slope[i - 1]! + slope[i]!) / 2;
  });
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i]! / slope[i]!;
    const b = m[i + 1]! / slope[i]!;
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * slope[i]!;
      m[i + 1] = t * b * slope[i]!;
    }
  }
  return (x) => {
    if (x <= points[0]!.x) return points[0]!.y;
    if (x >= points[n - 1]!.x) return points[n - 1]!.y;
    let i = 0;
    while (x > points[i + 1]!.x) i++;
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const h = p1.x - p0.x;
    const t = (x - p0.x) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return clamp01(p0.y * (2 * t3 - 3 * t2 + 1) + m[i]! * h * (t3 - 2 * t2 + t) + p1.y * (-2 * t3 + 3 * t2) + m[i + 1]! * h * (t3 - t2));
  };
}

// ------------------------------------------------------------------ imported LUTs

/** An imported look kept inside the project: `size`³ RGB bytes (red fastest) as base64. */
export function encodeLut(rgba: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < rgba.length; i += 4) binary += String.fromCharCode(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
  return btoa(binary);
}

export function decodeLut(data: string): { size: number; rgb: Uint8Array } | null {
  if (!data) return null;
  try {
    const binary = atob(data);
    const size = Math.round(Math.cbrt(binary.length / 3));
    if (size < 2 || size ** 3 * 3 !== binary.length) return null;
    const rgb = new Uint8Array(binary.length);
    for (let i = 0; i < rgb.length; i++) rgb[i] = binary.charCodeAt(i);
    return { size, rgb };
  } catch {
    return null;
  }
}

function sampleLut({ size, rgb }: { size: number; rgb: Uint8Array }, c: Rgb): Rgb {
  const at = c.map((v) => {
    const u = clamp01(v) * (size - 1);
    const i = Math.min(size - 2, Math.floor(u));
    return [i, u - i] as const;
  });
  const [[r, fr], [g, fg], [b, fb]] = at as [readonly [number, number], readonly [number, number], readonly [number, number]];
  const out: Rgb = [0, 0, 0];
  for (let corner = 0; corner < 8; corner++) {
    const dr = corner & 1;
    const dg = (corner >> 1) & 1;
    const db = corner >> 2;
    const w = (dr ? fr : 1 - fr) * (dg ? fg : 1 - fg) * (db ? fb : 1 - fb);
    const o = (((b + db) * size + g + dg) * size + r + dr) * 3;
    for (let k = 0; k < 3; k++) out[k] = out[k]! + (w * rgb[o + k]!) / 255;
  }
  return out;
}

// ------------------------------------------------------------------ the pixel

export function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, Math.min(1, s), l];
}

export function hslToRgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  return [r! + m, g! + m, b! + m];
}

/** The tint a wheel position stands for: nothing in the middle, a pure hue at the rim. The three parts add up to zero. */
export function wheelTint(x: number, y: number): Rgb {
  const amount = Math.min(1, Math.hypot(x, y));
  if (amount === 0) return [0, 0, 0];
  const hue = (Math.atan2(y, x) * 180) / Math.PI;
  const [r, g, b] = hslToRgb(hue, 1, 0.5);
  const mean = (r + g + b) / 3;
  return [(r - mean) * amount, (g - mean) * amount, (b - mean) * amount];
}

/** How much of each HSL band a hue belongs to: the two bands either side of it share it. */
function bandWeights(hue: number): Array<[HslBand, number]> {
  const n = HSL_BANDS.length;
  for (let i = 0; i < n; i++) {
    const from = HSL_BANDS[i]!;
    const to = HSL_BANDS[(i + 1) % n]!;
    const end = i === n - 1 ? 360 : to.hue;
    if (hue >= from.hue && hue < end) {
      const t = (hue - from.hue) / (end - from.hue);
      return [
        [from.id, 1 - t],
        [to.id, t],
      ];
    }
  }
  return [['red', 1]];
}

/** The pointwise grade for one set of values, prepared once and then run for every colour of the table. */
export function gradeFunction(values: Readonly<Record<string, ParamValue>>): (input: Rgb) => Rgb {
  const exposure = number(values, 'exposure');
  const contrast = number(values, 'contrast');
  const highlights = number(values, 'highlights');
  const shadows = number(values, 'shadows');
  const whites = number(values, 'whites');
  const blacks = number(values, 'blacks');
  const temperature = number(values, 'temperature');
  const tint = number(values, 'tint');
  const saturation = number(values, 'saturation');
  const vibrance = number(values, 'vibrance');
  const hue = number(values, 'hue');
  const fade = number(values, 'fade');
  const [master, ...channels] = CURVE_CHANNELS.map((key) => (text(values, key) ? curveFunction(parseCurve(text(values, key))) : null));
  const wheel = (id: WheelId): { tint: Rgb; level: number } => ({
    tint: wheelTint(number(values, `${id}X`), number(values, `${id}Y`)),
    level: number(values, `${id}L`),
  });
  const lift = wheel('lift');
  const gamma = wheel('gamma');
  const gain = wheel('gain');
  const bands = new Map(
    HSL_BANDS.map((b) => [
      b.id,
      { h: number(values, `hsl_${b.id}_h`), s: number(values, `hsl_${b.id}_s`), l: number(values, `hsl_${b.id}_l`) },
    ]),
  );
  const anyBand = [...bands.values()].some((b) => b.h || b.s || b.l);
  const lut = decodeLut(text(values, 'lutData'));
  const lutAmount = lut ? (typeof values['lutAmount'] === 'number' ? (values['lutAmount'] as number) : 1) : 0;

  return (input) => {
    let c: Rgb = [input[0], input[1], input[2]];

    // Light: exposure, then the tone regions, each weighted to its own part of the range.
    if (exposure) c = c.map((v) => v * 2 ** exposure) as Rgb;
    if (temperature || tint) c = [c[0] * (1 + 0.16 * temperature), c[1] * (1 - 0.12 * tint), c[2] * (1 - 0.16 * temperature)];
    if (highlights || shadows || whites || blacks) {
      const l = clamp01(luma(c));
      const add =
        shadows * 0.35 * (1 - l) ** 2 * Math.min(1, l * 4) +
        highlights * 0.35 * l ** 2 * Math.min(1, (1 - l) * 4) +
        whites * 0.25 * l ** 3 +
        blacks * 0.25 * (1 - l) ** 3;
      c = c.map((v) => v + add) as Rgb;
    }
    if (contrast) c = c.map((v) => (v - 0.5) * (1 + contrast) + 0.5) as Rgb;
    c = c.map(clamp01) as Rgb;

    // Colour wheels: lift moves the dark end, gamma bends the middle, gain scales the bright end.
    for (let k = 0; k < 3; k++) {
      let v = c[k]!;
      const up = lift.tint[k]! * 0.3 + lift.level * 0.25;
      if (up) v += up * (1 - v);
      const mid = gamma.tint[k]! * 0.5 + gamma.level * 0.5;
      if (mid) v = Math.pow(clamp01(v), 2 ** -mid);
      const mul = gain.tint[k]! * 0.35 + gain.level * 0.35;
      if (mul) v *= 1 + mul;
      c[k] = clamp01(v);
    }

    // Curves: the master curve for all channels, then each channel's own.
    if (master) c = c.map((v) => master(v)) as Rgb;
    for (let k = 0; k < 3; k++) {
      const own = channels[k];
      if (own) c[k] = own(c[k]!);
    }

    // Colour: hue turn, the HSL bands, then saturation and vibrance.
    if (hue || anyBand) {
      let [h, s, l] = rgbToHsl(c);
      if (anyBand && s > 0.001) {
        let dh = 0;
        let ds = 0;
        let dl = 0;
        for (const [id, w] of bandWeights(h)) {
          const b = bands.get(id)!;
          dh += b.h * w;
          ds += b.s * w;
          dl += b.l * w;
        }
        // Greys have no real hue, so the bands leave them alone.
        const colourful = Math.min(1, s * 4);
        h += dh * 45;
        s = clamp01(s * (1 + ds * colourful));
        l = clamp01(l + dl * 0.25 * colourful);
      }
      c = hslToRgb(h + hue, s, l);
    }
    if (saturation || vibrance) {
      const l = luma(c);
      const chroma = Math.max(...c) - Math.min(...c);
      // Vibrance lifts the dull colours more than the ones that are already strong.
      const k = (1 + saturation) * (1 + vibrance * (1 - clamp01(chroma)));
      c = c.map((v) => clamp01(l + (v - l) * k)) as Rgb;
    }

    if (fade) c = c.map((v) => v * (1 - 0.3 * fade) + 0.18 * fade) as Rgb;
    if (lut && lutAmount > 0) {
      const to = sampleLut(lut, c);
      c = c.map((v, k) => v + (to[k]! - v) * lutAmount) as Rgb;
    }
    return c.map(clamp01) as Rgb;
  };
}

/** The values that are baked into the table; the others (sharpen, clarity, vignette) are drawn separately. */
const SPATIAL = new Set(['sharpen', 'clarity', 'vignette']);

/** True when the baked part of the grade changes nothing. */
export function isNeutralGrade(values: Readonly<Record<string, ParamValue>>): boolean {
  return Object.entries(values).every(([key, v]) => {
    if (SPATIAL.has(key) || key === 'lutName' || key === 'lutAmount') return true;
    return typeof v === 'number' ? v === 0 : v === '';
  });
}

/** Changes whenever the baked table would. */
export function gradeKey(values: Readonly<Record<string, ParamValue>>): string {
  return Object.keys(values)
    .filter((k) => !SPATIAL.has(k) && k !== 'lutName')
    .sort()
    .map((k) => (k === 'lutData' ? `${k}:${String(values[k]).length}:${hash(String(values[k]))}` : `${k}:${values[k]}`))
    .join('|');
}

/** The last imported table hashed: the same long string comes back for every frame drawn. */
let hashed = { text: '', hash: 0 };

function hash(s: string): number {
  if (s === hashed.text) return hashed.hash;
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  hashed = { text: s, hash: h };
  return h;
}

/** The grade as a `size`³ RGBA8 table (red fastest), for the compositor's 3D texture. */
export function buildGradeLut(values: Readonly<Record<string, ParamValue>>, size: number): Uint8Array {
  const grade = gradeFunction(values);
  const data = new Uint8Array(size * size * size * 4);
  let o = 0;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const out = grade([r / (size - 1), g / (size - 1), b / (size - 1)]);
        data[o++] = Math.round(out[0] * 255);
        data[o++] = Math.round(out[1] * 255);
        data[o++] = Math.round(out[2] * 255);
        data[o++] = 255;
      }
  return data;
}

// ------------------------------------------------------------------ auto

/**
 * "Auto": exposure, contrast and white balance worked out from a frame (RGBA pixels). Gentle on purpose, so a picture that is
 * already fine barely changes.
 */
export function autoGrade(pixels: ArrayLike<number>): Params {
  const histogram = new Array<number>(256).fill(0);
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3]! < 128) continue;
    const red = pixels[i]!;
    const green = pixels[i + 1]!;
    const blue = pixels[i + 2]!;
    r += red;
    g += green;
    b += blue;
    histogram[Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue)]!++;
    n++;
  }
  if (!n) return {};
  const at = (share: number): number => {
    let seen = 0;
    for (let v = 0; v < 256; v++) {
      seen += histogram[v]!;
      if (seen >= n * share) return v / 255;
    }
    return 1;
  };
  const low = at(0.01);
  const high = at(0.99);
  const middle = at(0.5);
  const round = (v: number, limit: number): number => Math.round(Math.max(-limit, Math.min(limit, v)) * 100) / 100;
  const exposure = middle > 0.01 ? Math.log2(0.45 / middle) * 0.5 : 0;
  const spread = Math.max(0.05, high - low);
  const mean = [r / n / 255, g / n / 255, b / n / 255] as const;
  const grey = (mean[0] + mean[1] + mean[2]) / 3 || 1;
  return {
    exposure: round(exposure, 0.8),
    contrast: round((0.9 - spread) * 0.5, 0.25),
    temperature: round(((mean[2] - mean[0]) / grey) * 0.9, 0.35),
    tint: round(((mean[1] - (mean[0] + mean[2]) / 2) / grey) * 0.8, 0.3),
  };
}

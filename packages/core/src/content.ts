import { z } from 'zod';
import { BUILTIN_MUSIC_COLLECTIONS, MusicCollectionSchema, type MusicCollection } from './music';
import { TextAnimationSchema, TextStyleSchema } from './schema/project';
import { TemplateSchema, type Template } from './template';
import {
  EffectStackPresetSchema,
  SAFE_AREA_OTHER,
  SAFE_AREA_VERTICAL,
  TEXT_PRESETS,
  type EffectStackPreset,
  type SafeArea,
  type TextPreset,
} from './text-presets';

/**
 * Content packs (SPEC §9.4): text presets, effect presets, colour looks (.cube LUTs), safe-zone
 * overlays and templates that update without an app release. A pack is one JSON file. Built-in packs ship with
 * the installer; newer versions listed in the hosted manifest are downloaded, checked against
 * their SHA-256 and cached for offline use. Later packs override earlier items with the same id,
 * so a pack can also fix a built-in preset.
 */

export const CONTENT_FORMAT = 1;

const Id = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'lower-case letters, digits and dashes');
const Name = z.string().trim().min(1).max(80);
const Version = z.string().regex(/^\d+\.\d+\.\d+$/, 'a version like 0.3.0');
const Fraction = z.number().min(0).max(1);

export const SafeZoneRegionSchema = z.object({
  /** What covers this part of the frame, e.g. "Like, comment, share". */
  label: z.string().max(60),
  x: Fraction,
  y: Fraction,
  w: Fraction,
  h: Fraction,
});

export const SafeZoneSchema = z.object({
  id: Id,
  name: Name,
  /** Which frame shape it is for. */
  aspect: z.enum(['vertical', 'square', 'landscape']).default('vertical'),
  /** Keep important things inside these margins (fractions of the frame). */
  area: z.object({
    top: z.number().min(0).max(0.5),
    bottom: z.number().min(0).max(0.5),
    left: z.number().min(0).max(0.5),
    right: z.number().min(0).max(0.5),
  }),
  /** Parts of the app's interface drawn over the video, shaded in the preview. */
  regions: z.array(SafeZoneRegionSchema).max(24).default([]),
});

export const PackTextPresetSchema = z.object({
  id: Id,
  name: Name,
  category: z.enum(['hook', 'subtitle', 'lower-third', 'callout', 'animated', 'editorial', 'impact']),
  content: z.string().min(1).max(200),
  style: TextStyleSchema,
  animation: TextAnimationSchema.prefault({}),
  placement: z.enum(['top', 'upper-third', 'center', 'lower-third', 'bottom']),
  rotation: z.number().min(-180).max(180).optional(),
  duration: z.number().int().min(100_000).max(60_000_000),
});

export const PackLookSchema = z.object({
  id: Id,
  name: Name,
  /** The look as Adobe/Resolve .cube text (3D LUT). */
  cube: z.string().min(1).max(8_000_000),
});

export const ContentPackSchema = z.object({
  format: z.literal(CONTENT_FORMAT),
  id: Id,
  name: Name,
  version: z.number().int().min(1),
  /** Older apps skip the pack (it may use effects they don't have). */
  minAppVersion: Version.default('0.0.0'),
  description: z.string().max(300).default(''),
  textPresets: z.array(PackTextPresetSchema).max(200).default([]),
  effectPresets: z.array(EffectStackPresetSchema).max(200).default([]),
  looks: z.array(PackLookSchema).max(50).default([]),
  safeZones: z.array(SafeZoneSchema).max(20).default([]),
  templates: z.array(TemplateSchema).max(200).default([]),
  /** Moods and sound-effect sets: saved searches for the music browser. */
  musicCollections: z.array(MusicCollectionSchema).max(100).default([]),
});

export const ContentManifestSchema = z.object({
  format: z.literal(CONTENT_FORMAT),
  packs: z
    .array(
      z.object({
        id: Id,
        name: Name,
        version: z.number().int().min(1),
        minAppVersion: Version.default('0.0.0'),
        /** Bytes. */
        size: z
          .number()
          .int()
          .positive()
          .max(32 * 1024 * 1024),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        /** Relative to the manifest (same server). */
        url: z.string().min(1).max(500),
      }),
    )
    .max(100),
});

export type SafeZoneRegion = z.infer<typeof SafeZoneRegionSchema>;
export type SafeZone = z.infer<typeof SafeZoneSchema>;
export type PackTextPreset = z.infer<typeof PackTextPresetSchema>;
export type PackLook = z.infer<typeof PackLookSchema>;
export type ContentPack = z.infer<typeof ContentPackSchema>;
export type ContentManifest = z.infer<typeof ContentManifestSchema>;
export type ContentManifestEntry = ContentManifest['packs'][number];

// ---------------------------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------------------------

/** Compares "1.2.3" style versions (pre-release suffixes ignored): negative, 0 or positive. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] =>
    v
      .replace(/^v/, '')
      .split(/[-+]/)[0]!
      .split('.')
      .map((x) => Number.parseInt(x, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------
// .cube LUTs
// ---------------------------------------------------------------------------------------------

export interface CubeLut {
  title: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** RGB output values, red changing fastest, then green, then blue. */
  data: Float32Array;
}

/** Reads a 3D .cube LUT (Adobe/Resolve format). Throws with a readable reason when it isn't one. */
export function parseCube(text: string): CubeLut {
  let title = '';
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  let data: Float32Array | null = null;
  let n = 0;
  const triple = (rest: string[], line: number): [number, number, number] => {
    const v = rest.slice(0, 3).map(Number);
    if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) throw new Error(`Line ${line}: expected three numbers`);
    return v as [number, number, number];
  };
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith('#')) continue;
    const c = line.charCodeAt(0);
    const isData = (c >= 48 && c <= 57) || c === 45 || c === 46 || c === 43; // digit - . +
    if (isData) {
      if (!data) throw new Error('LUT_3D_SIZE must come before the table');
      if (n >= size * size * size) throw new Error('More table rows than LUT_3D_SIZE allows');
      const [r, g, b] = triple(line.split(/\s+/), i + 1);
      data[n * 3] = r;
      data[n * 3 + 1] = g;
      data[n * 3 + 2] = b;
      n++;
      continue;
    }
    const [key, ...rest] = line.split(/\s+/);
    switch (key) {
      case 'TITLE':
        title = line.slice(5).trim().replace(/^"|"$/g, '');
        break;
      case 'LUT_3D_SIZE':
        size = Number.parseInt(rest[0] ?? '', 10);
        if (!(size >= 2 && size <= 65)) throw new Error('LUT_3D_SIZE must be between 2 and 65');
        data = new Float32Array(size * size * size * 3);
        break;
      case 'LUT_1D_SIZE':
        throw new Error('1D LUTs are not supported; use a 3D .cube file');
      case 'DOMAIN_MIN':
        domainMin = triple(rest, i + 1);
        break;
      case 'DOMAIN_MAX':
        domainMax = triple(rest, i + 1);
        break;
      case 'LUT_3D_INPUT_RANGE': {
        const [lo, hi] = rest.map(Number);
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) throw new Error(`Line ${i + 1}: bad input range`);
        domainMin = [lo!, lo!, lo!];
        domainMax = [hi!, hi!, hi!];
        break;
      }
      default:
        // Other keywords (LUT_IN_VIDEO_RANGE, comments some tools write without #) are ignored.
        break;
    }
  }
  if (!data) throw new Error('Not a .cube file: LUT_3D_SIZE is missing');
  if (n !== size * size * size) throw new Error(`The table has ${n} rows; LUT_3D_SIZE ${size} needs ${size ** 3}`);
  if (domainMax.some((hi, k) => hi <= domainMin[k]!)) throw new Error('DOMAIN_MAX must be above DOMAIN_MIN');
  return { title, size, domainMin, domainMax, data };
}

/** Resamples a .cube LUT to `size`³ RGBA8 (red fastest), the layout the compositor's 3D texture uses. */
export function cubeToRgba8(lut: CubeLut, size: number): Uint8Array {
  const out = new Uint8Array(size * size * size * 4);
  const s = lut.size;
  const d = lut.data;
  const at = (r: number, g: number, b: number, ch: number): number => d[((b * s + g) * s + r) * 3 + ch]!;
  const coord = (x: number, k: number): [number, number, number] => {
    const u = Math.min(1, Math.max(0, (x - lut.domainMin[k]!) / (lut.domainMax[k]! - lut.domainMin[k]!))) * (s - 1);
    const i0 = Math.min(s - 2, Math.floor(u));
    return [i0, i0 + 1, u - i0];
  };
  let o = 0;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const [r0, r1, fr] = coord(r / (size - 1), 0);
        const [g0, g1, fg] = coord(g / (size - 1), 1);
        const [b0, b1, fb] = coord(b / (size - 1), 2);
        for (let ch = 0; ch < 3; ch++) {
          const c00 = at(r0, g0, b0, ch) * (1 - fr) + at(r1, g0, b0, ch) * fr;
          const c10 = at(r0, g1, b0, ch) * (1 - fr) + at(r1, g1, b0, ch) * fr;
          const c01 = at(r0, g0, b1, ch) * (1 - fr) + at(r1, g0, b1, ch) * fr;
          const c11 = at(r0, g1, b1, ch) * (1 - fr) + at(r1, g1, b1, ch) * fr;
          const v = (c00 * (1 - fg) + c10 * fg) * (1 - fb) + (c01 * (1 - fg) + c11 * fg) * fb;
          out[o++] = Math.round(Math.min(1, Math.max(0, v)) * 255);
        }
        out[o++] = 255;
      }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Safe zones
// ---------------------------------------------------------------------------------------------

export type FrameShape = SafeZone['aspect'];

export function frameShape(canvas: { width: number; height: number }): FrameShape {
  const r = canvas.height / canvas.width;
  return r > 1.5 ? 'vertical' : r < 0.8 ? 'landscape' : 'square';
}

const margin = (area: SafeArea): SafeZone['regions'] => [
  { label: '', x: 0, y: 0, w: 1, h: area.top },
  { label: '', x: 0, y: 1 - area.bottom, w: 1, h: area.bottom },
];

/** Always available, also offline and before any pack loads. */
export const BUILTIN_SAFE_ZONES: readonly SafeZone[] = [
  {
    id: 'all-vertical',
    name: 'All platforms',
    aspect: 'vertical',
    area: SAFE_AREA_VERTICAL,
    regions: [
      { label: 'Status bar and tabs', x: 0, y: 0, w: 1, h: SAFE_AREA_VERTICAL.top },
      { label: 'Caption, name and sound', x: 0, y: 1 - SAFE_AREA_VERTICAL.bottom, w: 1, h: SAFE_AREA_VERTICAL.bottom },
      {
        label: 'Buttons',
        x: 1 - SAFE_AREA_VERTICAL.right,
        y: SAFE_AREA_VERTICAL.top,
        w: SAFE_AREA_VERTICAL.right,
        h: 1 - SAFE_AREA_VERTICAL.top - SAFE_AREA_VERTICAL.bottom,
      },
    ],
  },
  { id: 'margin-square', name: 'Safe margin', aspect: 'square', area: SAFE_AREA_OTHER, regions: margin(SAFE_AREA_OTHER) },
  { id: 'margin-landscape', name: 'Safe margin', aspect: 'landscape', area: SAFE_AREA_OTHER, regions: margin(SAFE_AREA_OTHER) },
];

// ---------------------------------------------------------------------------------------------
// Merging packs
// ---------------------------------------------------------------------------------------------

export interface ContentLook {
  id: string;
  name: string;
  packId: string;
  lut: CubeLut;
}

export type PackEffectPreset = EffectStackPreset & { packId: string };
export type PackTemplate = Template & { packId: string };

/** Everything the packs add, merged (later packs win on equal ids), with problems found on the way. */
export interface ContentLibrary {
  textPresets: TextPreset[];
  effectPresets: PackEffectPreset[];
  looks: ContentLook[];
  safeZones: SafeZone[];
  templates: PackTemplate[];
  musicCollections: MusicCollection[];
  problems: string[];
}

function mergeById<T extends { id: string }>(base: readonly T[], extra: readonly T[]): T[] {
  const out = [...base];
  for (const item of extra) {
    const i = out.findIndex((x) => x.id === item.id);
    if (i >= 0) out[i] = item;
    else out.push(item);
  }
  return out;
}

/**
 * Merges packs (in order) over the built-in text presets and safe zones. Effect presets that use
 * an effect this app doesn't have are left out, and so are looks whose .cube data doesn't read.
 */
export function buildLibrary(packs: readonly ContentPack[], options: { hasEffect: (type: string) => boolean }): ContentLibrary {
  const problems: string[] = [];
  let textPresets: TextPreset[] = [...TEXT_PRESETS];
  let effectPresets: PackEffectPreset[] = [];
  let looks: ContentLook[] = [];
  let safeZones: SafeZone[] = [...BUILTIN_SAFE_ZONES];
  let templates: PackTemplate[] = [];
  let musicCollections: MusicCollection[] = [...BUILTIN_MUSIC_COLLECTIONS];
  for (const pack of packs) {
    textPresets = mergeById(textPresets, pack.textPresets);
    const usable = pack.effectPresets.filter((p) => {
      const missing = p.effects.find((e) => !options.hasEffect(e.type));
      if (missing) problems.push(`${pack.name}: "${p.name}" needs the ${missing.type} effect, which this version doesn't have`);
      return !missing;
    });
    effectPresets = mergeById(
      effectPresets,
      usable.map((p) => ({ ...p, packId: pack.id })),
    );
    const parsed: ContentLook[] = [];
    for (const look of pack.looks) {
      try {
        parsed.push({ id: look.id, name: look.name, packId: pack.id, lut: parseCube(look.cube) });
      } catch (err) {
        problems.push(`${pack.name}: look "${look.name}" can't be read (${err instanceof Error ? err.message : String(err)})`);
      }
    }
    looks = mergeById(looks, parsed);
    safeZones = mergeById(safeZones, pack.safeZones);
    templates = mergeById(
      templates,
      pack.templates.map((t) => ({ ...t, packId: pack.id })),
    );
    musicCollections = mergeById(musicCollections, pack.musicCollections);
  }
  return { textPresets, effectPresets, looks, safeZones, templates, musicCollections, problems };
}

/** Checks a downloaded pack fully (schema and every look) before it is installed. */
export function validatePack(raw: unknown): ContentPack {
  const pack = ContentPackSchema.parse(raw);
  for (const look of pack.looks) {
    try {
      parseCube(look.cube);
    } catch (err) {
      throw new Error(`Look "${look.name}": ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
  }
  return pack;
}

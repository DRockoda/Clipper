import { createId } from './ids';
import { setPropertyValue, valueAt } from './keyframes';
import type { Size, UvRect } from './layout';
import { parseRegionPath, regionPath, type RectKey, type RegionRectKind } from './region-paths';
import { DEFAULT_CROP, DEFAULT_TRANSFORM, LayoutParamsSchema } from './schema/project';
import type { Layout, LayoutBackground, LayoutMode, LayoutParams, Region, Short, VideoItem } from './schema/project';
import type { Micros } from './time';

/**
 * Speaker layouts (SPEC §6.6): one source frame drawn as several regions, e.g. a two-person
 * podcast stacked for a vertical short. This file builds the presets, keeps source rectangles the
 * same shape as the windows they fill, and works out each region's rectangles at a moment. The
 * preview, the exporter and the on-canvas handles all call it, so they agree.
 *
 * All rectangles are fractions: `src` of the source frame (display orientation), `dst` of the canvas.
 */

export interface LayoutModeInfo {
  mode: LayoutMode;
  label: string;
  /** Regions the preset makes (custom keeps whatever is there). */
  regions: number;
  hint: string;
}

export const LAYOUT_MODES: readonly LayoutModeInfo[] = [
  { mode: 'single', label: '1 speaker', regions: 1, hint: 'One person fills the frame' },
  { mode: 'stack', label: '2 stacked', regions: 2, hint: 'Two people, one above the other' },
  { mode: 'stack3', label: '3 stacked', regions: 3, hint: 'Three people, one above the other' },
  { mode: 'side', label: '2 side by side', regions: 2, hint: 'Two people next to each other' },
  { mode: 'pip', label: 'Picture in picture', regions: 2, hint: 'A small window over the main picture' },
  { mode: 'grid3', label: '1 big + 2', regions: 3, hint: 'One person large on top, two below' },
  { mode: 'grid4', label: '4 grid', regions: 4, hint: 'Four people in a 2 × 2 grid' },
  { mode: 'custom', label: 'Custom', regions: 0, hint: 'Place every window yourself' },
];

export const MAX_REGIONS = 8;

/** The layouts offered in the library: no layout is "Normal". The other modes still work in projects that have them. */
export const LAYOUT_CHOICES: readonly LayoutMode[] = ['stack', 'side', 'stack3', 'grid3', 'grid4', 'pip', 'custom'];

export function layoutModeInfo(mode: LayoutMode): LayoutModeInfo {
  return LAYOUT_MODES.find((m) => m.mode === mode) ?? LAYOUT_MODES[0]!;
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Smallest a source rectangle or window can get, as a fraction. */
export const MIN_RECT = 0.04;

// ---------------------------------------------------------------------------------------------
// Rectangles
// ---------------------------------------------------------------------------------------------

/**
 * `src` reshaped to the aspect ratio of a window of `dstPx` pixels, about its centre and inside the
 * source frame, so the picture is never stretched.
 */
export function fitSrcToDst(src: UvRect, dstPx: Size, source: Size): UvRect {
  if (dstPx.width <= 0 || dstPx.height <= 0 || source.width <= 0 || source.height <= 0) return src;
  const want = dstPx.width / dstPx.height;
  let wPx = Math.max(MIN_RECT, src.width) * source.width;
  let hPx = Math.max(MIN_RECT, src.height) * source.height;
  if (wPx / hPx > want) wPx = hPx * want;
  else hPx = wPx / want;
  // Never larger than the frame: shrink both together.
  const over = Math.max(wPx / source.width, hPx / source.height, 1);
  wPx /= over;
  hPx /= over;
  const w = wPx / source.width;
  const h = hPx / source.height;
  const cx = clamp(src.x + src.width / 2, w / 2, 1 - w / 2);
  const cy = clamp(src.y + src.height / 2, h / 2, 1 - h / 2);
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

/** The eight handles of a rectangle: the sides it touches (n, e, s, w). */
export type ResizeHandle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export interface ResizeOptions {
  /** Like Alt in Photoshop or Illustrator: resize from the centre, so the opposite side moves the same distance the other way. */
  fromCentre?: boolean;
  /** Like Shift: keep the proportions the rectangle had. */
  keepRatio?: boolean;
  /** What the rectangle must stay inside. The whole frame by default. */
  bounds?: UvRect;
  /** Smallest width and height. */
  min?: number;
  /** Pulls a position (along 'x' or 'y') to something it should stick to. */
  snap?: (value: number, axis: 'x' | 'y') => number;
}

/**
 * The rectangle `r0` after a handle was dragged to `p`. A side the handle touches follows the pointer and the opposite side
 * stays, unless `fromCentre` (the centre stays) or `keepRatio` (width and height change together; a side handle then also
 * grows the other direction around the middle). Never leaves `bounds` or gets smaller than `min`.
 */
export function resizeRect(r0: UvRect, handle: ResizeHandle, p: { x: number; y: number }, o: ResizeOptions = {}): UvRect {
  const min = o.min ?? MIN_RECT;
  const bx = o.bounds?.x ?? 0;
  const by = o.bounds?.y ?? 0;
  const br = bx + (o.bounds?.width ?? 1);
  const bb = by + (o.bounds?.height ?? 1);
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');
  const px = o.snap ? o.snap(p.x, 'x') : p.x;
  const py = o.snap ? o.snap(p.y, 'y') : p.y;
  const right0 = r0.x + r0.width;
  const bottom0 = r0.y + r0.height;
  const cx = r0.x + r0.width / 2;
  const cy = r0.y + r0.height / 2;
  const horizontal = west || east;
  const vertical = north || south;

  if (o.keepRatio) {
    // How many times larger than the start the pointer asks for, along each direction it moves.
    const wantW = o.fromCentre ? 2 * Math.abs(px - cx) : west ? right0 - px : px - r0.x;
    const wantH = o.fromCentre ? 2 * Math.abs(py - cy) : north ? bottom0 - py : py - r0.y;
    let scale = horizontal && vertical ? Math.max(wantW / r0.width, wantH / r0.height) : horizontal ? wantW / r0.width : wantH / r0.height;
    // Room to grow: a side that stays holds its edge, otherwise it grows both ways around the middle.
    const roomW = o.fromCentre || !horizontal ? 2 * Math.min(cx - bx, br - cx) : west ? right0 - bx : br - r0.x;
    const roomH = o.fromCentre || !vertical ? 2 * Math.min(cy - by, bb - cy) : north ? bottom0 - by : bb - r0.y;
    scale = Math.min(scale, roomW / r0.width, roomH / r0.height);
    scale = Math.max(scale, min / r0.width, min / r0.height);
    const w = r0.width * scale;
    const h = r0.height * scale;
    const x = o.fromCentre || !horizontal ? cx - w / 2 : west ? right0 - w : r0.x;
    const y = o.fromCentre || !vertical ? cy - h / 2 : north ? bottom0 - h : r0.y;
    return { x, y, width: w, height: h };
  }

  let l = r0.x;
  let rt = right0;
  let t = r0.y;
  let b = bottom0;
  if (o.fromCentre) {
    if (horizontal) {
      const half = Math.min(Math.max(min / 2, Math.abs(px - cx)), cx - bx, br - cx);
      l = cx - half;
      rt = cx + half;
    }
    if (vertical) {
      const half = Math.min(Math.max(min / 2, Math.abs(py - cy)), cy - by, bb - cy);
      t = cy - half;
      b = cy + half;
    }
  } else {
    if (west) l = Math.min(Math.max(bx, px), rt - min);
    if (east) rt = Math.max(Math.min(br, px), l + min);
    if (north) t = Math.min(Math.max(by, py), b - min);
    if (south) b = Math.max(Math.min(bb, py), t + min);
  }
  return { x: l, y: t, width: rt - l, height: b - t };
}

/** A window's size in canvas pixels. */
export function dstPixels(dst: UvRect, canvas: Size): Size {
  return { width: dst.width * canvas.width, height: dst.height * canvas.height };
}

// ---------------------------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------------------------

interface Slot {
  dst: UvRect;
  radius: number;
  border: Region['border'];
  shadow: boolean;
}

const plain = (dst: UvRect): Slot => ({ dst, radius: 0, border: null, shadow: false });

/** Destination rectangles (and look) a preset mode gives its regions on this canvas. */
export function arrangeSlots(mode: LayoutMode, params: LayoutParams, canvas: Size): Slot[] {
  const k = canvas.width / 1080;
  const W = canvas.width;
  const H = canvas.height;
  const gap = params.gap * k;
  const r = (x: number, y: number, w: number, h: number): UvRect => ({ x: x / W, y: y / H, width: w / W, height: h / H });
  switch (mode) {
    case 'stack': {
      const h0 = (H - gap) * params.split;
      return [plain(r(0, 0, W, h0)), plain(r(0, h0 + gap, W, H - h0 - gap))];
    }
    case 'stack3': {
      const h0 = (H - gap * 2) / 3;
      return [plain(r(0, 0, W, h0)), plain(r(0, h0 + gap, W, h0)), plain(r(0, (h0 + gap) * 2, W, H - (h0 + gap) * 2))];
    }
    case 'side': {
      const w0 = (W - gap) * params.split;
      return [plain(r(0, 0, w0, H)), plain(r(w0 + gap, 0, W - w0 - gap, H))];
    }
    case 'pip': {
      const w = params.pipSize * W;
      const h = Math.min(H, w * params.pipAspect);
      const m = params.pipMargin * k;
      const free = params.pipX !== null && params.pipY !== null;
      const x = free ? clamp(params.pipX! * W, 0, Math.max(0, W - w)) : params.pipCorner.endsWith('left') ? m : W - w - m;
      const y = free ? clamp(params.pipY! * H, 0, Math.max(0, H - h)) : params.pipCorner.startsWith('top') ? m : H - h - m;
      return [
        plain(r(0, 0, W, H)),
        {
          dst: r(x, y, w, h),
          radius: params.pipRadius,
          border: params.pipBorder > 0 ? { width: params.pipBorder, color: '#ffffff' } : null,
          shadow: params.pipShadow,
        },
      ];
    }
    case 'grid3': {
      const h0 = (H - gap) / 2;
      const w0 = (W - gap) / 2;
      return [plain(r(0, 0, W, h0)), plain(r(0, h0 + gap, w0, H - h0 - gap)), plain(r(w0 + gap, h0 + gap, W - w0 - gap, H - h0 - gap))];
    }
    case 'grid4': {
      const h0 = (H - gap) / 2;
      const w0 = (W - gap) / 2;
      return [
        plain(r(0, 0, w0, h0)),
        plain(r(w0 + gap, 0, W - w0 - gap, h0)),
        plain(r(0, h0 + gap, w0, H - h0 - gap)),
        plain(r(w0 + gap, h0 + gap, W - w0 - gap, H - h0 - gap)),
      ];
    }
    default:
      return [plain(r(0, 0, W, H))];
  }
}

/** The arrangement area when it is the whole canvas. */
const FULL_AREA: UvRect = { x: 0, y: 0, width: 1, height: 1 };

/** The box a layout is arranged in: the whole canvas, or the part of it the arrangement was fitted to. */
export function layoutBox(layout: Pick<Layout, 'area'>): UvRect {
  return layout.area ?? FULL_AREA;
}

/**
 * The largest rectangle of the given proportions (width over height, in pixels) that fits inside `box` of the canvas. It is
 * the box itself when the proportions match (within 1%); otherwise it is centred across, and either centred or at the bottom
 * where there is room to spare up and down.
 */
export function containRect(aspect: number, box: UvRect, canvas: Size, align: 'center' | 'bottom' = 'bottom'): UvRect {
  const bw = box.width * canvas.width;
  const bh = box.height * canvas.height;
  if (aspect <= 0 || bw <= 0 || bh <= 0) return box;
  const boxAspect = bw / bh;
  if (Math.abs(aspect / boxAspect - 1) < 0.01) return box;
  if (aspect > boxAspect) {
    const h = bw / aspect / canvas.height;
    return { x: box.x, y: align === 'bottom' ? box.y + box.height - h : box.y + (box.height - h) / 2, width: box.width, height: h };
  }
  const w = (bh * aspect) / canvas.width;
  return { x: box.x + (box.width - w) / 2, y: box.y, width: w, height: box.height };
}

const isFull = (r: UvRect): boolean => r.x === 0 && r.y === 0 && r.width === 1 && r.height === 1;

/** Destination rectangles of a preset inside `area` of the canvas (or the whole canvas). */
function arrangeIn(mode: LayoutMode, params: LayoutParams, canvas: Size, area?: UvRect): Slot[] {
  if (!area || isFull(area)) return arrangeSlots(mode, params, canvas);
  const size = { width: area.width * canvas.width, height: area.height * canvas.height };
  return arrangeSlots(mode, params, size).map((slot) => ({
    ...slot,
    dst: {
      x: area.x + slot.dst.x * area.width,
      y: area.y + slot.dst.y * area.height,
      width: slot.dst.width * area.width,
      height: slot.dst.height * area.height,
    },
    // The radius is in pixels of a 1080-wide canvas: it shrinks with the area.
    radius: slot.radius * area.width,
  }));
}

/** Where speaker `index` of `count` usually sits in the source: an even slice across it. The main picture of a PiP is the whole frame. */
function defaultSrc(mode: LayoutMode, index: number, count: number): UvRect {
  if (count <= 1 || (mode === 'pip' && index === 0)) return { x: 0, y: 0, width: 1, height: 1 };
  if (mode === 'pip') return { x: 0.5, y: 0, width: 0.5, height: 1 };
  const w = 1 / count;
  return { x: index * w, y: 0, width: w, height: 1 };
}

/**
 * How much of the source a speaker's frame can take at most: the whole frame for a single window or the main picture, an even
 * slice for each of several speakers (so they never overlap), and a small square-ish part for the small window of a picture in
 * picture (a face camera is only a small part of the picture).
 */
function frameLimit(mode: LayoutMode, index: number, count: number): { width: number; height: number } {
  if (count <= 1 || (mode === 'pip' && index === 0)) return { width: 1, height: 1 };
  if (mode === 'pip') return { width: 0.5, height: 0.42 };
  return { width: 1 / count, height: 1 };
}

/**
 * The best frame for a window of `dstPx` pixels: the largest one of its proportions inside the speaker's limit, centred on
 * `around` (or where the speaker usually is) and kept inside the source. It does not depend on what the frame was before, so
 * switching layouts back and forth never makes the frames smaller.
 */
function bestSrc(mode: LayoutMode, index: number, count: number, dstPx: Size, source: Size, around?: UvRect): UvRect {
  if (dstPx.width <= 0 || dstPx.height <= 0 || source.width <= 0 || source.height <= 0) return around ?? defaultSrc(mode, index, count);
  const limit = frameLimit(mode, index, count);
  const want = dstPx.width / dstPx.height;
  let wPx = limit.width * source.width;
  let hPx = wPx / want;
  if (hPx > limit.height * source.height) {
    hPx = limit.height * source.height;
    wPx = hPx * want;
  }
  const w = wPx / source.width;
  const h = hPx / source.height;
  let cx: number;
  let cy: number;
  if (around) {
    cx = around.x + around.width / 2;
    cy = around.y + around.height / 2;
  } else if (mode === 'pip' && index > 0) {
    // Face cameras sit in a corner: start at the bottom right.
    cx = 1 - w / 2 - 0.02;
    cy = 1 - h / 2 - 0.03;
  } else {
    const d = defaultSrc(mode, index, count);
    cx = d.x + d.width / 2;
    cy = d.y + d.height / 2;
  }
  cx = clamp(cx, w / 2, 1 - w / 2);
  cy = clamp(cy, h / 2, 1 - h / 2);
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

function regionName(mode: LayoutMode, index: number, count: number): string {
  if (mode === 'pip') return index === 0 ? 'Main' : 'Window';
  return count === 1 ? 'Speaker' : `Speaker ${index + 1}`;
}

/** Re-derives the destination rectangles and look of a preset layout from its mode and parameters (custom is left alone). */
export function rearrange(layout: Layout, canvas: Size, source: Size): Layout {
  if (layout.mode === 'custom') return layout;
  const slots = arrangeIn(layout.mode, layout.params, canvas, layout.area);
  const regions = layout.regions.slice(0, slots.length).map((region, i): Region => {
    const slot = slots[i]!;
    return {
      ...region,
      dst: slot.dst,
      radius: slot.radius,
      border: slot.border,
      shadow: slot.shadow,
      src: fitSrcToDst(region.src, dstPixels(slot.dst, canvas), source),
    };
  });
  return { ...layout, regions };
}

/**
 * A layout in `mode`. Pass the clip's current layout to keep what the user already drew (source
 * rectangles by position, background and parameters).
 */
export function buildLayout(mode: LayoutMode, canvas: Size, source: Size, previous: Layout | null = null): Layout {
  const params = previous?.params ?? LayoutParamsSchema.parse({});
  const background: LayoutBackground = previous?.background ?? { type: 'blur', dim: 0.25, amount: 0.5, zoom: 1 };
  if (mode === 'custom') {
    const regions: Region[] = previous?.regions ?? [
      {
        id: 'r1',
        name: 'Window 1',
        src: { x: 0, y: 0, width: 1, height: 1 },
        dst: { x: 0, y: 0, width: 1, height: 1 },
        radius: 0,
        border: null,
        shadow: false,
      },
    ];
    return { mode, regions, background, params, ...(previous?.area ? { area: previous.area } : {}) };
  }
  const slots = arrangeIn(mode, params, canvas, previous?.area);
  const regions = slots.map((slot, i): Region => {
    const old = previous?.regions[i];
    return {
      id: old?.id ?? `r${i + 1}`,
      name: regionName(mode, i, slots.length),
      // A face camera is a small part of the picture, in a corner: it starts there, not where another layout had a speaker.
      src: bestSrc(
        mode,
        i,
        slots.length,
        dstPixels(slot.dst, canvas),
        source,
        mode === 'pip' && i > 0 && (previous ? baseOf(previous) : undefined) !== 'pip' ? undefined : old?.src,
      ),
      dst: slot.dst,
      radius: slot.radius,
      border: slot.border,
      shadow: slot.shadow,
    };
  });
  return { mode, regions, background, params, ...(previous?.area ? { area: previous.area } : {}) };
}

/** The preset a layout is, or came from before it became custom. */
function baseOf(layout: Layout): LayoutMode | undefined {
  return layout.mode === 'custom' ? layout.base : layout.mode;
}

function freeRegionId(taken: ReadonlySet<string>): string {
  for (let i = 1; i < 100; i++) if (!taken.has(`r${i}`)) return `r${i}`;
  return createId('r');
}

/** Adds a window; a preset becomes a custom layout. */
export function addRegion(layout: Layout, canvas: Size, source: Size): Layout {
  if (layout.regions.length >= MAX_REGIONS) return layout;
  const dst: UvRect = { x: 0.55, y: 0.55, width: 0.4, height: Math.min(0.4, 0.4 * (canvas.width / canvas.height)) };
  const region: Region = {
    id: freeRegionId(new Set(layout.regions.map((r) => r.id))),
    name: `Window ${layout.regions.length + 1}`,
    src: fitSrcToDst({ x: 0.25, y: 0, width: 0.5, height: 1 }, dstPixels(dst, canvas), source),
    dst,
    radius: 0,
    border: null,
    shadow: false,
  };
  return { ...layout, mode: 'custom', base: baseOf(layout), regions: [...layout.regions, region] };
}

/**
 * Moves a window to another place in the stack of windows (the later a window is, the nearer the top it is drawn). The main
 * window (the first) always stays at the bottom and nothing can take its place; where the windows sit does not change, so a
 * preset becomes a custom layout (a window's keyframes follow it, they are kept by its id).
 */
export function moveRegion(layout: Layout, id: string, toIndex: number): Layout {
  const from = layout.regions.findIndex((r) => r.id === id);
  if (from <= 0) return layout;
  const to = Math.min(layout.regions.length - 1, Math.max(1, Math.round(toIndex)));
  if (to === from) return layout;
  const regions = [...layout.regions];
  const [moved] = regions.splice(from, 1);
  regions.splice(to, 0, moved!);
  return { ...layout, mode: 'custom', base: baseOf(layout), regions };
}

/** Removes a window (and its keyframes are left behind harmlessly); a preset becomes a custom layout. */
export function removeRegion(layout: Layout, id: string): Layout {
  if (layout.regions.length <= 1) return layout;
  return { ...layout, mode: 'custom', base: baseOf(layout), regions: layout.regions.filter((r) => r.id !== id) };
}

// ---------------------------------------------------------------------------------------------
// Keyframe paths
// ---------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------------------------

export interface ResolvedRegion {
  id: string;
  /** Part of the source shown, already reshaped to fit the window. */
  src: UvRect;
  /** The window, canvas fractions. */
  dst: UvRect;
  radius: number;
  border: Region['border'];
  shadow: boolean;
}

export interface ResolvedLayout {
  mode: LayoutMode;
  background: LayoutBackground;
  regions: ResolvedRegion[];
  /** Divider lines in canvas pixels. */
  dividers: Array<{ x: number; y: number; width: number; height: number; color: string }>;
}

function rectAt(item: VideoItem, id: string, kind: RegionRectKind, base: UvRect, local: Micros): UvRect {
  const v = (key: RectKey): number => valueAt(item, regionPath(id, kind, key), local, base[key]);
  return { x: v('x'), y: v('y'), width: Math.max(0, v('width')), height: Math.max(0, v('height')) };
}

/** Divider lines of a preset layout, in canvas pixels. */
export function layoutDividers(layout: Layout, regions: ReadonlyArray<{ dst: UvRect }>, canvas: Size): ResolvedLayout['dividers'] {
  const d = layout.params.divider;
  if (!d || d.width <= 0 || layout.mode === 'custom' || layout.mode === 'single' || layout.mode === 'pip') return [];
  const W = canvas.width;
  const H = canvas.height;
  const box = layoutBox(layout);
  const ax = box.x * W;
  const ay = box.y * H;
  const aw = box.width * W;
  const ah = box.height * H;
  const t = d.width * (aw / 1080);
  const a = regions[0]?.dst;
  const b = regions[1]?.dst;
  if (!a || !b) return [];
  const line = (cx: number, cy: number, w: number, h: number) => ({ x: cx - w / 2, y: cy - h / 2, width: w, height: h, color: d.color });
  switch (layout.mode) {
    case 'stack':
      return [line(ax + aw / 2, ((a.y + a.height + b.y) / 2) * H, aw, t)];
    case 'stack3': {
      const c = regions[2]?.dst ?? b;
      return [line(ax + aw / 2, ((a.y + a.height + b.y) / 2) * H, aw, t), line(ax + aw / 2, ((b.y + b.height + c.y) / 2) * H, aw, t)];
    }
    case 'side':
      return [line(((a.x + a.width + b.x) / 2) * W, ay + ah / 2, t, ah)];
    case 'grid3': {
      const c = regions[2]?.dst ?? b;
      const y = ((a.y + a.height + b.y) / 2) * H;
      return [line(ax + aw / 2, y, aw, t), line(((b.x + b.width + c.x) / 2) * W, (y + ay + ah) / 2, t, ay + ah - y)];
    }
    case 'grid4': {
      const c = regions[2]?.dst ?? b;
      return [line(ax + aw / 2, ((a.y + a.height + c.y) / 2) * H, aw, t), line(((a.x + a.width + b.x) / 2) * W, ay + ah / 2, t, ah)];
    }
    default:
      return [];
  }
}

/**
 * A clip's layout at item-local time `local`: keyframes applied, and each source rectangle reshaped
 * to its window. Null for a clip without a layout.
 */
export function resolveLayout(item: VideoItem, local: Micros, canvas: Size, source: Size): ResolvedLayout | null {
  const layout = item.layout;
  if (!layout) return null;
  const regions = layout.regions.map((region): ResolvedRegion => {
    const dst = rectAt(item, region.id, 'dst', region.dst, local);
    const src = rectAt(item, region.id, 'src', region.src, local);
    return {
      id: region.id,
      src: fitSrcToDst(src, dstPixels(dst, canvas), source),
      dst,
      radius: region.radius,
      border: region.border,
      shadow: region.shadow,
    };
  });
  return { mode: layout.mode, background: layout.background, regions, dividers: layoutDividers(layout, regions, canvas) };
}

// ---------------------------------------------------------------------------------------------
// Editing a clip's layout
// ---------------------------------------------------------------------------------------------

/** Drops the keyframes of region rectangles (`kind` omitted = both). */
function withoutRegionKeyframes<T extends VideoItem>(item: T, kind?: RegionRectKind): T {
  const keyframes = Object.fromEntries(
    Object.entries(item.keyframes).filter(([path]) => {
      const ref = parseRegionPath(path);
      return !ref || (kind !== undefined && ref.kind !== kind);
    }),
  );
  return Object.keys(keyframes).length === Object.keys(item.keyframes).length ? item : { ...item, keyframes };
}

/** Gives a clip a layout in `mode`, keeping what was drawn before. A new layout is built on the whole source. */
export function setLayoutMode(item: VideoItem, mode: LayoutMode, canvas: Size, source: Size): VideoItem {
  // Leaving "face cam + screen": its uneven split and its frames are its own, the next layout starts afresh.
  const facecam = isFacecam(item.layout);
  const from = facecam ? withoutRegionKeyframes(item) : item;
  const previous =
    from.layout && facecam
      ? { ...from.layout, area: undefined, params: { ...from.layout.params, split: 0.5 }, regions: [] }
      : from.layout
        ? { ...from.layout, area: undefined }
        : null;
  // A layout chosen from the library fills the canvas (a smaller arrangement area is left behind).
  const layout = buildLayout(mode, canvas, source, previous);
  // Windows move to the preset's places: keyframes on where they sit no longer apply.
  return { ...withoutRegionKeyframes(from, 'dst'), layout };
}

/** How much of the height the face camera takes above the screen. */
export const FACECAM_SPLIT = 0.36;
const FACECAM_NAME = 'Face cam';
/** Where each window of the face-cam arrangement starts on the picture: the camera's corner, then all of it. */
const FACECAM_STARTS: ReadonlyArray<UvRect> = [
  { x: 0.7, y: 0.64, width: 0.28, height: 0.34 },
  { x: 0, y: 0, width: 1, height: 1 },
];

/** True for the "face cam + screen" arrangement (also once its windows were moved by hand): two stacked, the top one the camera. */
export function isFacecam(layout: Pick<Layout, 'mode' | 'base' | 'regions'> | null | undefined): boolean {
  return !!layout && (layout.mode === 'stack' || layout.base === 'stack') && layout.regions[0]?.name === FACECAM_NAME;
}

/** What a layout is called: its mode, or the arrangement a hand-edited one came from. */
export function layoutLabel(layout: Pick<Layout, 'mode' | 'base' | 'regions'>): string {
  const name = isFacecam(layout)
    ? 'Face cam + screen'
    : layoutModeInfo(layout.mode === 'custom' ? (layout.base ?? 'custom') : layout.mode).label;
  return layout.mode === 'custom' && layout.base ? `${name} (edited)` : name;
}

/**
 * A face camera above the screen, as streams and screen recordings are cut: the top window starts on the corner of the
 * picture where the camera usually is, the lower one on the whole picture. Both frames can be drawn again.
 */
export function setFacecamLayout(item: VideoItem, canvas: Size, source: Size): VideoItem {
  const params = { ...(item.layout?.params ?? LayoutParamsSchema.parse({})), split: FACECAM_SPLIT };
  const background: LayoutBackground = item.layout?.background ?? { type: 'blur', dim: 0.25, amount: 0.5, zoom: 1 };
  const base = buildLayout('stack', canvas, source, { mode: 'stack', regions: [], background, params });
  const regions = base.regions.map((region, i) => ({
    ...region,
    name: i === 0 ? FACECAM_NAME : 'Screen',
    src: fitSrcToDst(FACECAM_STARTS[i]!, dstPixels(region.dst, canvas), source),
  }));
  return { ...withoutRegionKeyframes(item), layout: { ...base, regions } };
}

/** Back to a plain clip. */
export function clearLayout(item: VideoItem): VideoItem {
  return item.layout ? { ...withoutRegionKeyframes(item), layout: null } : item;
}

/** Changes the numbers a preset is built from (split, gap, PiP corner…) and re-arranges the windows. */
export function setLayoutParams(item: VideoItem, patch: Partial<LayoutParams>, canvas: Size, source: Size): VideoItem {
  if (!item.layout) return item;
  const layout = rearrange({ ...item.layout, params: { ...item.layout.params, ...patch } }, canvas, source);
  return { ...withoutRegionKeyframes(item, 'dst'), layout };
}

export function setLayoutBackground(item: VideoItem, background: LayoutBackground): VideoItem {
  return item.layout ? { ...item, layout: { ...item.layout, background } } : item;
}

/** Changes a window's look or name (rectangles go through keyframe-aware writes instead). */
export function updateRegion(
  item: VideoItem,
  regionId: string,
  patch: Partial<Pick<Region, 'name' | 'radius' | 'border' | 'shadow'>>,
): VideoItem {
  if (!item.layout) return item;
  return { ...item, layout: { ...item.layout, regions: item.layout.regions.map((r) => (r.id === regionId ? { ...r, ...patch } : r)) } };
}

/** The largest corner radius a window can have (half its shorter side), in pixels of a 1080-wide canvas. */
export function maxWindowRadius(dst: UvRect, canvas: Size): number {
  const px = dstPixels(dst, canvas);
  return Math.max(0, Math.min(px.width, px.height) / 2 / (canvas.width / 1080));
}

export type WindowShape = 'rectangle' | 'square' | 'rounded' | 'circle';

/** Radius of a "rounded" window: a clear curve that still reads as a rectangle. */
export const ROUNDED_RADIUS = 48;

/**
 * Gives a window a shape: a rectangle, a square (equal sides), rounded corners, or a circle (a square window with the largest
 * radius). A square and a circle keep the window's centre and the shorter of its sides; a rectangle that was square becomes 4:3. A picture-in-picture window stays one
 * (its size and corners are parameters); any other window makes the layout custom. `local` is the moment a
 * keyframed rectangle is written at.
 */
export function setWindowShape(
  item: VideoItem,
  regionId: string,
  shape: WindowShape,
  local: Micros,
  canvas: Size,
  source: Size,
): VideoItem {
  const layout = item.layout;
  const region = layout?.regions.find((r) => r.id === regionId);
  if (!layout || !region) return item;
  const dst = rectAt(item, regionId, 'dst', region.dst, local);
  const px = dstPixels(dst, canvas);
  const side = Math.min(px.width, px.height);
  const k = canvas.width / 1080;
  const pipWindow = layout.mode === 'pip' && layout.regions[1]?.id === regionId;
  if (pipWindow) {
    if (shape === 'square') return setLayoutParams(item, { pipAspect: 1, pipRadius: 0 }, canvas, source);
    if (shape === 'rectangle') {
      const aspect = layout.params.pipAspect;
      return setLayoutParams(item, { pipAspect: Math.abs(aspect - 1) < 0.02 ? 0.75 : aspect, pipRadius: 0 }, canvas, source);
    }
    if (shape === 'rounded') return setLayoutParams(item, { pipRadius: ROUNDED_RADIUS }, canvas, source);
    const pipSize = clamp(side / canvas.width, 0.1, 0.9);
    return setLayoutParams(item, { pipAspect: 1, pipSize, pipRadius: (pipSize * canvas.width) / 2 / k }, canvas, source);
  }
  let next = makeCustom(item);
  if (shape === 'square' || shape === 'rectangle') {
    const square = Math.abs(px.width - px.height) <= 1.5;
    // A square window keeps its width when it becomes a rectangle; any other keeps its shape.
    const w = shape === 'square' ? side : px.width;
    const h = shape === 'square' ? side : square ? px.width * 0.75 : px.height;
    const cx = dst.x + dst.width / 2;
    const cy = dst.y + dst.height / 2;
    const rect: UvRect = {
      x: cx - w / canvas.width / 2,
      y: cy - h / canvas.height / 2,
      width: w / canvas.width,
      height: h / canvas.height,
    };
    for (const key of ['x', 'y', 'width', 'height'] as const)
      next = setPropertyValue(next, regionPath(regionId, 'dst', key), local, rect[key]);
    return updateRegion(next, regionId, { radius: 0 });
  }
  if (shape === 'circle') {
    const cx = dst.x + dst.width / 2;
    const cy = dst.y + dst.height / 2;
    const w = side / canvas.width;
    const h = side / canvas.height;
    const square: UvRect = { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
    for (const key of ['x', 'y', 'width', 'height'] as const)
      next = setPropertyValue(next, regionPath(regionId, 'dst', key), local, square[key]);
    return updateRegion(next, regionId, { radius: maxWindowRadius(square, canvas) });
  }
  return updateRegion(next, regionId, { radius: shape === 'rounded' ? Math.min(ROUNDED_RADIUS, maxWindowRadius(dst, canvas)) : 0 });
}

/** What shape a window is, for showing it: a circle when it is square with the largest radius (within a pixel). */
export function windowShape(region: { dst: UvRect; radius: number }, canvas: Size): WindowShape {
  const px = dstPixels(region.dst, canvas);
  const square = Math.abs(px.width - px.height) <= 1.5;
  if (region.radius <= 0.5) return square ? 'square' : 'rectangle';
  return square && region.radius >= maxWindowRadius(region.dst, canvas) - 0.5 ? 'circle' : 'rounded';
}

/** A hand-placed window: the layout becomes custom, so presets stop re-arranging it. */
export function makeCustom(item: VideoItem): VideoItem {
  return item.layout && item.layout.mode !== 'custom'
    ? { ...item, layout: { ...item.layout, mode: 'custom', base: item.layout.mode } }
    : item;
}

/** Drops every keyframe of one window's rectangles. */
function withoutKeyframesOf<T extends VideoItem>(item: T, regionId: string): T {
  const keyframes = Object.fromEntries(Object.entries(item.keyframes).filter(([path]) => parseRegionPath(path)?.regionId !== regionId));
  return Object.keys(keyframes).length === Object.keys(item.keyframes).length ? item : { ...item, keyframes };
}

const near = (a: UvRect, b: UvRect): boolean =>
  Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4 && Math.abs(a.width - b.width) < 1e-4 && Math.abs(a.height - b.height) < 1e-4;

/**
 * Puts one window back the way its preset makes it (where it sits, its size, corners and the part of the video it shows), and
 * forgets its keyframes. When every window is back, a layout that had become custom is the preset again.
 */
export function resetRegion(item: VideoItem, regionId: string, canvas: Size, source: Size): VideoItem {
  const layout = item.layout;
  const index = layout ? layout.regions.findIndex((r) => r.id === regionId) : -1;
  if (!layout || index < 0) return item;
  const preset = baseOf(layout);
  if (isFacecam(layout) && FACECAM_STARTS[index]) {
    const regions = layout.regions.map((r) =>
      r.id === regionId ? { ...r, src: fitSrcToDst(FACECAM_STARTS[index]!, dstPixels(r.dst, canvas), source) } : r,
    );
    return { ...withoutKeyframesOf(item, regionId), layout: { ...layout, regions } };
  }
  if (!preset || preset === 'custom') {
    const regions = layout.regions.map((r) =>
      r.id === regionId ? { ...r, src: fitSrcToDst({ x: 0, y: 0, width: 1, height: 1 }, dstPixels(r.dst, canvas), source), radius: 0 } : r,
    );
    return { ...withoutKeyframesOf(item, regionId), layout: { ...layout, regions } };
  }
  const defaults = LayoutParamsSchema.parse({});
  const params: LayoutParams =
    preset === 'pip' && index === 1
      ? {
          ...layout.params,
          pipCorner: defaults.pipCorner,
          pipSize: defaults.pipSize,
          pipAspect: defaults.pipAspect,
          pipX: null,
          pipY: null,
          pipMargin: defaults.pipMargin,
          pipRadius: defaults.pipRadius,
          pipBorder: defaults.pipBorder,
          pipShadow: defaults.pipShadow,
        }
      : layout.params;
  const fresh = buildLayout(preset, canvas, source, { ...layout, mode: preset, params, regions: [] });
  const target = fresh.regions[index];
  if (!target) return item;
  const regions = layout.regions.map((r) => (r.id === regionId ? { ...target, id: r.id, name: r.name } : r));
  const next: VideoItem = { ...withoutKeyframesOf(item, regionId), layout: { ...layout, params, regions } };
  if (layout.mode !== 'custom') return { ...next, layout: rearrange(next.layout!, canvas, source) };
  const same =
    fresh.regions.length === regions.length &&
    regions.every((r, k) => near(r.dst, fresh.regions[k]!.dst) && Math.abs(r.radius - fresh.regions[k]!.radius) < 0.5);
  return same ? { ...next, layout: { ...next.layout!, mode: preset, base: undefined } } : next;
}

/** Every window back to the preset (the clip's background stays). A layout that never had a preset is left alone. */
export function resetLayout(item: VideoItem, canvas: Size, source: Size): VideoItem {
  const layout = item.layout;
  const preset = layout ? baseOf(layout) : undefined;
  if (!layout || !preset || preset === 'custom') return item;
  if (isFacecam(layout))
    return setFacecamLayout({ ...item, layout: { ...layout, area: undefined, params: LayoutParamsSchema.parse({}) } }, canvas, source);
  const fresh = buildLayout(preset, canvas, source, {
    ...layout,
    area: undefined,
    mode: preset,
    params: LayoutParamsSchema.parse({}),
    regions: [],
  });
  return { ...withoutRegionKeyframes(item), layout: { ...fresh, base: undefined } };
}

/**
 * The largest part of the source of the proportions of a window (`dstPx` pixels) that is inside the frame, around the centre of
 * `src`. Used when a window that shows the whole picture (the main one) is reshaped, so it keeps showing as much as fits.
 */
export function growSrcToDst(src: UvRect, dstPx: Size, source: Size): UvRect {
  if (dstPx.width <= 0 || dstPx.height <= 0 || source.width <= 0 || source.height <= 0) return src;
  const want = dstPx.width / dstPx.height;
  let wPx = source.width;
  let hPx = wPx / want;
  if (hPx > source.height) {
    hPx = source.height;
    wPx = hPx * want;
  }
  const w = wPx / source.width;
  const h = hPx / source.height;
  const cx = clamp(src.x + src.width / 2, w / 2, 1 - w / 2);
  const cy = clamp(src.y + src.height / 2, h / 2, 1 - h / 2);
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

/**
 * The id of the window that is the main picture of a layout (the big one of a picture in picture, or the only one), if it
 * has one. It is shown whole when it is reshaped, and a smaller one is fitted into the canvas instead of cropped.
 */
export function mainRegionId(layout: Layout): string | null {
  const first = layout.regions[0];
  if (!first) return null;
  return layout.regions.length === 1 || baseOf(layout) === 'pip' ? first.id : null;
}

/**
 * The layout for a canvas of another shape (the format changed). The arrangement keeps its proportions, so no window is
 * squashed and every speaker keeps its frame: it is fitted into the new canvas (bottom aligned, centred across) and the layout's
 * background (blur or a colour) fills what is left. Switching back to the original shape gives the original arrangement.
 */
export function reflowLayout(layout: Layout, from: Size, to: Size, source: Size): Layout {
  if (from.width <= 0 || from.height <= 0 || to.width <= 0 || to.height <= 0) return layout;
  const old = layoutBox(layout);
  const oldW = old.width * from.width;
  const oldH = old.height * from.height;
  const next = containRect(oldW / oldH, FULL_AREA, to, 'bottom');
  const area = isFull(next) ? undefined : next;
  if (layout.mode !== 'custom') return rearrange({ ...layout, area }, to, source);
  // Hand-made windows keep their place inside the arrangement.
  const scale = (next.width * to.width) / oldW;
  const regions = layout.regions.map((r): Region => {
    const dst: UvRect = {
      x: next.x + ((r.dst.x - old.x) / old.width) * next.width,
      y: next.y + ((r.dst.y - old.y) / old.height) * next.height,
      width: (r.dst.width / old.width) * next.width,
      height: (r.dst.height / old.height) * next.height,
    };
    return {
      ...r,
      dst,
      // The radius is in pixels of a 1080-wide canvas: it scales with the window, whatever the new width is.
      radius: r.radius * scale * (from.width / to.width),
      src: fitSrcToDst(r.src, dstPixels(dst, to), source),
    };
  });
  const { area: _drop, ...rest } = layout;
  void _drop;
  return { ...rest, ...(area ? { area } : {}), regions };
}

/**
 * The short as the preview shows it while source rectangles are drawn: only that clip, as a plain
 * picture of the whole source frame (no layout, effects or animation), on a canvas the shape of the source.
 */
export function sourceViewShort(short: Short, itemId: string, source: Size): Short {
  return {
    ...short,
    // The canvas takes the source frame's shape, so the whole frame fills the preview.
    canvas: { ...short.canvas, width: source.width, height: source.height },
    tracks: short.tracks.map((track) => {
      const has = track.items.some((i) => i.id === itemId);
      if (!has) return { ...track, hidden: true };
      return {
        ...track,
        transitions: [],
        items: track.items.map((i) =>
          i.id === itemId && i.type === 'video'
            ? {
                ...i,
                layout: null,
                fit: 'fit' as const,
                transform: { ...DEFAULT_TRANSFORM },
                crop: { ...DEFAULT_CROP },
                effects: [],
                keyframes: {},
              }
            : i,
        ),
      };
    }),
  };
}

/**
 * The short for positioning a clip's picture inside one window: the same short plus a see-through copy of the whole video laid
 * where it would lie if it were not cut off by the window (so the part the window hides shows, greyed, around it). The copy sits
 * on a track of its own above the clip, never exported (it only lives in the preview), and shows the same frame.
 */
export function contentGhostShort(short: Short, itemId: string, regionId: string, local: Micros, source: Size, opacity = 0.5): Short {
  let item: VideoItem | null = null;
  for (const track of short.tracks) {
    const found = track.items.find((i) => i.id === itemId);
    if (found && found.type === 'video') item = found;
  }
  if (!item?.layout) return short;
  const resolved = resolveLayout(item, local, short.canvas, source);
  const region = resolved?.regions.find((r) => r.id === regionId);
  if (!region || region.src.width <= 0 || region.src.height <= 0) return short;
  // Where the whole video lies on the canvas.
  const whole: UvRect = {
    x: region.dst.x - (region.src.x * region.dst.width) / region.src.width,
    y: region.dst.y - (region.src.y * region.dst.height) / region.src.height,
    width: region.dst.width / region.src.width,
    height: region.dst.height / region.src.height,
  };
  const ghost: VideoItem = {
    ...item,
    id: `${item.id}~ghost`,
    linkGroupId: undefined,
    slotId: undefined,
    transform: { ...DEFAULT_TRANSFORM, opacity },
    crop: { ...DEFAULT_CROP },
    fit: 'fit',
    masks: [],
    effects: [],
    keyframes: {},
    layout: {
      mode: 'custom',
      regions: [{ id: 'ghost', name: '', src: { x: 0, y: 0, width: 1, height: 1 }, dst: whole, radius: 0, border: null, shadow: false }],
      background: { type: 'none' },
      params: item.layout.params,
    },
  };
  return {
    ...short,
    tracks: [
      ...short.tracks,
      { id: 'ghost-track', kind: 'video', name: 'Ghost', locked: true, muted: true, hidden: false, items: [ghost], transitions: [] },
    ],
  };
}

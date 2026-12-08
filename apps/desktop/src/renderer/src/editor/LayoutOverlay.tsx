import {
  DEFAULT_CROP,
  DEFAULT_TRANSFORM,
  dstPixels,
  findItem,
  layerGeometry,
  MIN_RECT,
  regionPath,
  resolveLayout,
  setLayoutParams,
  setPropertyValue,
  setWindowShape,
  updateItem,
  makeCustom,
  maxWindowRadius,
  updateRegion,
  windowShape,
  type Micros,
  type ResolvedRegion,
  type Short,
  type UvRect,
  type VideoItem,
  type WindowShape,
} from '@clipper/core';
import { Button } from '@clipper/ui';
import { Check } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { beginGesture, commitShort, endGesture, previewShortGesture, useEditor } from '../state/editor';
import { doneEditingSource, endFrameEdit, selectRegion, startFrameEdit, useLayoutEdit } from '../state/layout-edit';
import { usePlayback } from '../state/playback';
import { REGION_COLORS } from './inspector/LayoutSection';

/** The selected video clip that has a layout, if any. */
export function useLayoutItem(short: Short | null): VideoItem | null {
  const selection = useEditor((s) => s.selection);
  if (!short) return null;
  for (const id of selection) {
    const item = findItem(short, id)?.item;
    if (item?.type === 'video' && item.layout) return item;
  }
  return null;
}

function useSource(item: VideoItem): { width: number; height: number } {
  const media = useEditor((s) => s.doc?.project.media.find((m) => m.id === item.mediaId));
  return { width: media?.width || 1920, height: media?.height || 1080 };
}

/** Item-local time of the playhead, clamped to the clip. */
function useLocal(item: VideoItem): Micros {
  const time = usePlayback((s) => s.time);
  return Math.max(0, Math.min(item.duration, time - item.start));
}

type Corner = 'nw' | 'ne' | 'sw' | 'se';
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];
/** A resize handle: a corner changes both sides, an edge one side. */
type Handle = Corner | 'n' | 's' | 'e' | 'w';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CURSOR: Record<Handle, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
};
/** How far inside its corner the round-the-corners handle sits when the corner is square (screen pixels). */
const RADIUS_HANDLE_OFFSET = 16;

function writeRect(item: VideoItem, regionId: string, kind: 'src' | 'dst', local: Micros, r: UvRect): VideoItem {
  let next = item;
  for (const key of ['x', 'y', 'width', 'height'] as const) next = setPropertyValue(next, regionPath(regionId, kind, key), local, r[key]);
  return next;
}

// ---------------------------------------------------------------------------------------------
// Source frame: one rectangle per speaker
// ---------------------------------------------------------------------------------------------

type SourceDrag =
  | { kind: 'move'; region: string; x0: number; y0: number; rect: UvRect; item: VideoItem; local: Micros }
  | {
      kind: 'resize';
      region: string;
      corner: Corner;
      anchor: { x: number; y: number };
      ratio: number;
      /** A window that does not cover the canvas takes the shape of the rectangle drawn (its box is where it was). */
      free: boolean;
      box: UvRect;
      item: VideoItem;
      local: Micros;
    };

/**
 * While speakers are being picked out, the preview shows the clip's whole source frame and this
 * draws a rectangle for each window: drag one over a speaker, drag a corner to resize it: the window takes the shape
 * of the rectangle (any rectangle; `Shift` keeps the shape it has). The buttons make the frame a rectangle, a square or a circle. Where a rectangle is animated the change is a keyframe at the playhead.
 */
export function SourceRects({ short, item, width, height }: { short: Short; item: VideoItem; width: number; height: number }) {
  const source = useSource(item);
  const local = useLocal(item);
  const activeId = useLayoutEdit((s) => s.regionId);
  const drag = useRef<SourceDrag | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const resolved = resolveLayout(item, local, short.canvas, source);
  if (!resolved) return null;

  const g = layerGeometry({ width, height }, source, { transform: { ...DEFAULT_TRANSFORM }, crop: { ...DEFAULT_CROP }, fit: 'fit' });
  const left = g.cx - g.width / 2;
  const top = g.cy - g.height / 2;
  const toScreen = (r: UvRect): UvRect => ({
    x: left + r.x * g.width,
    y: top + r.y * g.height,
    width: r.width * g.width,
    height: r.height * g.height,
  });
  const pointer = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const b = rootRef.current!.getBoundingClientRect();
    // Normalized position on the source frame.
    return { x: (e.clientX - b.left - left) / g.width, y: (e.clientY - b.top - top) / g.height };
  };
  const active = resolved.regions.find((r) => r.id === activeId) ?? resolved.regions[0]!;

  const apply = (d: SourceDrag, r: UvRect): void => {
    previewShortGesture((s) => updateItem<VideoItem>(s, item.id, () => writeRect(d.item, d.region, 'src', d.local, r)));
  };

  /** A rectangle of any shape: the window follows its proportions (inside the box it had), and the layout becomes hand-made. */
  const applyFree = (d: Extract<SourceDrag, { kind: 'resize' }>, r: UvRect): void => {
    const aspect = (r.width * source.width) / (r.height * source.height);
    const canvas = short.canvas;
    const pip = d.item.layout?.mode === 'pip' && d.item.layout.regions[1]?.id === d.region;
    previewShortGesture((s) =>
      updateItem<VideoItem>(s, item.id, () => {
        if (pip)
          return writeRect(
            setLayoutParams(d.item, { pipAspect: Math.min(5, Math.max(0.2, 1 / aspect)) }, canvas, source),
            d.region,
            'src',
            d.local,
            r,
          );
        const box = dstPixels(d.box, canvas);
        const w = aspect > box.width / box.height ? box.width : box.height * aspect;
        const h = aspect > box.width / box.height ? box.width / aspect : box.height;
        const cx = d.box.x + d.box.width / 2;
        const cy = d.box.y + d.box.height / 2;
        const dst: UvRect = {
          x: cx - w / canvas.width / 2,
          y: cy - h / canvas.height / 2,
          width: w / canvas.width,
          height: h / canvas.height,
        };
        return writeRect(writeRect(makeCustom(d.item), d.region, 'dst', d.local, dst), d.region, 'src', d.local, r);
      }),
    );
  };

  const setShape = (shape: WindowShape): void => {
    commitShort('Window shape', (s) =>
      updateItem<VideoItem>(s, item.id, (it) => setWindowShape(it, active.id, shape, local, s.canvas, source)),
    );
  };
  const activeShape = windowShape(active, short.canvas);

  const startMove = (e: React.PointerEvent, r: ResolvedRegion): void => {
    if (e.button !== 0) return;
    selectRegion(r.id);
    const p = pointer(e);
    beginGesture();
    drag.current = { kind: 'move', region: r.id, x0: p.x, y0: p.y, rect: r.src, item, local };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.stopPropagation();
    e.preventDefault();
  };

  const startResize = (e: React.PointerEvent, r: ResolvedRegion, corner: Corner): void => {
    if (e.button !== 0) return;
    const dst = dstPixels(r.dst, short.canvas);
    const ratio = dst.width / dst.height / (source.width / source.height);
    // The opposite corner stays where it is.
    const anchor = {
      x: corner.endsWith('w') ? r.src.x + r.src.width : r.src.x,
      y: corner.startsWith('n') ? r.src.y + r.src.height : r.src.y,
    };
    beginGesture();
    const covers = r.dst.width >= 0.995 && r.dst.height >= 0.995;
    drag.current = { kind: 'resize', region: r.id, corner, anchor, ratio, free: !covers && !e.shiftKey, box: r.dst, item, local };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.stopPropagation();
    e.preventDefault();
  };

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current;
    if (!d) return;
    const p = pointer(e);
    if (d.kind === 'move') {
      const x = Math.min(1 - d.rect.width, Math.max(0, d.rect.x + p.x - d.x0));
      const y = Math.min(1 - d.rect.height, Math.max(0, d.rect.y + p.y - d.y0));
      apply(d, { ...d.rect, x, y });
      return;
    }
    const sx = d.corner.endsWith('e') ? 1 : -1;
    const sy = d.corner.startsWith('s') ? 1 : -1;
    const maxW = sx > 0 ? 1 - d.anchor.x : d.anchor.x;
    const maxH = sy > 0 ? 1 - d.anchor.y : d.anchor.y;
    if (d.free) {
      const fw = Math.min(maxW, Math.max(MIN_RECT, sx * (p.x - d.anchor.x)));
      const fh = Math.min(maxH, Math.max(MIN_RECT, sy * (p.y - d.anchor.y)));
      applyFree(d, { x: sx > 0 ? d.anchor.x : d.anchor.x - fw, y: sy > 0 ? d.anchor.y : d.anchor.y - fh, width: fw, height: fh });
      return;
    }
    let w = Math.min(maxW, Math.max(MIN_RECT, sx * (p.x - d.anchor.x)));
    let h = w / d.ratio;
    if (h > maxH) {
      h = maxH;
      w = h * d.ratio;
    }
    apply(d, { x: sx > 0 ? d.anchor.x : d.anchor.x - w, y: sy > 0 ? d.anchor.y : d.anchor.y - h, width: w, height: h });
  };

  const onUp = (): void => {
    if (!drag.current) return;
    drag.current = null;
    endGesture('Draw speaker');
  };

  return (
    <div
      ref={rootRef}
      className="absolute inset-0 overflow-hidden"
      data-source-rects
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      <div className="pointer-events-none absolute inset-0 bg-black/45" />
      <div
        className="pointer-events-none absolute"
        style={{ left, top, width: g.width, height: g.height, boxShadow: '0 0 0 1px rgb(255 255 255 / 0.25)' }}
      />
      {resolved.regions.map((r, i) => {
        const s = toScreen(r.src);
        const color = REGION_COLORS[i % REGION_COLORS.length]!;
        const isActive = r.id === active.id;
        return (
          <div key={r.id}>
            <div
              data-src-rect={r.id}
              className="absolute cursor-move"
              style={{
                left: s.x,
                top: s.y,
                width: s.width,
                height: s.height,
                border: `${isActive ? 2.5 : 1.5}px solid ${color}`,
                background: `${color}${isActive ? '2e' : '1a'}`,
                boxShadow: isActive ? '0 0 0 1px rgb(0 0 0 / 0.5)' : undefined,
              }}
              onPointerDown={(e) => startMove(e, r)}
            >
              <span
                className="pointer-events-none absolute top-0 left-0 truncate rounded-br px-1 text-[10px] leading-4 font-medium text-white"
                style={{ background: color }}
              >
                {item.layout?.regions[i]?.name || `Window ${i + 1}`}
              </span>
            </div>
            {isActive &&
              CORNERS.map((c) => (
                <div
                  key={c}
                  data-src-handle={c}
                  className="absolute size-2.5 -translate-1/2 rounded-sm border-2 bg-white"
                  style={{
                    borderColor: color,
                    left: c.endsWith('w') ? s.x : s.x + s.width,
                    top: c.startsWith('n') ? s.y : s.y + s.height,
                    cursor: CURSOR[c],
                  }}
                  onPointerDown={(e) => startResize(e, r, c)}
                />
              ))}
          </div>
        );
      })}
      <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center">
        <div className="pointer-events-auto flex items-center gap-2 rounded-md bg-black/70 py-1 pr-1 pl-2.5 text-[11px] text-white">
          Drag a frame over each speaker, pull a corner to reshape it
          {(['rectangle', 'square', 'circle'] as const).map((shape) => (
            <Button
              key={shape}
              size="sm"
              variant={activeShape === shape || (shape === 'rectangle' && activeShape === 'rounded') ? 'primary' : 'secondary'}
              data-frame-shape={shape}
              onClick={() => setShape(shape)}
            >
              {shape === 'rectangle' ? 'Rectangle' : shape === 'square' ? 'Square' : 'Circle'}
            </Button>
          ))}
          <Button size="sm" variant="primary" icon={<Check size={13} />} onClick={doneEditingSource}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Canvas: the windows
// ---------------------------------------------------------------------------------------------

type WindowDrag =
  | { kind: 'move'; region: string; x0: number; y0: number; rect: UvRect; item: VideoItem; local: Micros }
  | { kind: 'resize'; region: string; handle: Handle; rect: UvRect; item: VideoItem; local: Micros }
  | { kind: 'radius'; region: string; rect: UvRect; item: VideoItem }
  | { kind: 'pan'; region: string; x0: number; y0: number; src: UvRect; dst: UvRect; item: VideoItem; local: Micros }
  | { kind: 'divider'; item: VideoItem };

/** Screen pixels within which a window snaps to the frame's centre and edges. */
const SNAP = 6;

/**
 * The windows of the selected layout clip on the canvas. A drag on a window moves the picture inside it (the frames stay as
 * they are). Double-click a window to edit the frames: then drag a window to move it, a corner or an edge to
 * resize it (hold Shift on a corner to keep its proportions), the round handle just inside the top left corner
 * to round the corners (all the way gives a circle), the line between two stacked or side-by-side windows to
 * change the split. Moving or resizing by hand turns a preset into a custom layout; a picture-in-picture window
 * instead stays one: it goes where it is dropped, or settles into the preset corner when dropped near it.
 */
export function LayoutWindows({ short, item, width, height }: { short: Short; item: VideoItem; width: number; height: number }) {
  const source = useSource(item);
  const local = useLocal(item);
  const activeId = useLayoutEdit((s) => s.regionId);
  const editing = useLayoutEdit((s) => s.frameEditItemId === item.id);
  const drag = useRef<WindowDrag | null>(null);
  const live = useRef<UvRect | null>(null);
  // Escape finishes editing the frames.
  useEffect(() => {
    if (!editing) return;
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') endFrameEdit();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [editing]);
  const rootRef = useRef<HTMLDivElement>(null);
  const resolved = resolveLayout(item, local, short.canvas, source);
  const layout = item.layout;
  if (!resolved || !layout) return null;
  const active = resolved.regions.find((r) => r.id === activeId) ?? resolved.regions[0]!;
  // The small window of a picture-in-picture layout (its numbers live in the layout's parameters).
  const pipWindow = (id: string): boolean => layout.mode === 'pip' && layout.regions[1]?.id === id;
  const canvas = short.canvas;

  const toScreen = (r: UvRect): UvRect => ({ x: r.x * width, y: r.y * height, width: r.width * width, height: r.height * height });
  const pointer = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const b = rootRef.current!.getBoundingClientRect();
    return { x: (e.clientX - b.left) / width, y: (e.clientY - b.top) / height };
  };
  const snap = (v: number, targets: number[], size: number): number => {
    for (const t of targets) if (Math.abs(t - v) * size <= SNAP) return t;
    return v;
  };

  const apply = (d: Extract<WindowDrag, { kind: 'move' | 'resize' }>, r: UvRect): void => {
    live.current = r;
    // A picture-in-picture window is written as a plain rectangle while dragged and becomes parameters on release.
    previewShortGesture((s) =>
      updateItem<VideoItem>(s, item.id, () => writeRect(pipWindow(d.region) ? d.item : makeCustom(d.item), d.region, 'dst', d.local, r)),
    );
  };

  const applyRadius = (d: Extract<WindowDrag, { kind: 'radius' }>, radius: number): void => {
    previewShortGesture((s) =>
      updateItem<VideoItem>(s, item.id, () =>
        pipWindow(d.region)
          ? setLayoutParams(d.item, { pipRadius: radius }, canvas, source)
          : updateRegion(makeCustom(d.item), d.region, { radius }),
      ),
    );
  };

  const start = (e: React.PointerEvent, d: WindowDrag): void => {
    if (e.button !== 0) return;
    beginGesture();
    drag.current = d;
    live.current = null;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.stopPropagation();
    e.preventDefault();
  };

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current;
    if (!d) return;
    const p = pointer(e);
    if (d.kind === 'pan') {
      // The picture follows the pointer inside the window: its part of the source moves the other way.
      const x = Math.min(1 - d.src.width, Math.max(0, d.src.x - ((p.x - d.x0) / Math.max(d.dst.width, 1e-6)) * d.src.width));
      const y = Math.min(1 - d.src.height, Math.max(0, d.src.y - ((p.y - d.y0) / Math.max(d.dst.height, 1e-6)) * d.src.height));
      previewShortGesture((s) => updateItem<VideoItem>(s, item.id, () => writeRect(d.item, d.region, 'src', d.local, { ...d.src, x, y })));
      return;
    }
    if (d.kind === 'move') {
      let x = d.rect.x + p.x - d.x0;
      let y = d.rect.y + p.y - d.y0;
      if (!e.altKey) {
        const w = d.rect.width;
        const h = d.rect.height;
        const mx = pipWindow(d.region) ? (layout.params.pipMargin * (canvas.width / 1080)) / canvas.width : 0;
        const my = pipWindow(d.region) ? (layout.params.pipMargin * (canvas.width / 1080)) / canvas.height : 0;
        x = snap(snap(snap(snap(snap(x, [0], width), [1 - w], width), [0.5 - w / 2], width), [mx], width), [1 - w - mx], width);
        y = snap(snap(snap(snap(snap(y, [0], height), [1 - h], height), [0.5 - h / 2], height), [my], height), [1 - h - my], height);
      }
      apply(d, { ...d.rect, x, y });
    } else if (d.kind === 'resize') {
      // Each side the handle touches follows the pointer; the opposite side stays where it was.
      const r0 = d.rect;
      const west = d.handle.includes('w');
      const east = d.handle.includes('e');
      const north = d.handle.includes('n');
      const south = d.handle.includes('s');
      const snapEdge = (v: number, size: number): number => (e.altKey ? v : snap(v, [0, 0.5, 1], size));
      let left = r0.x;
      let right = r0.x + r0.width;
      let top = r0.y;
      let bottom = r0.y + r0.height;
      if (west) left = Math.min(snapEdge(p.x, width), right - MIN_RECT);
      if (east) right = Math.max(snapEdge(p.x, width), left + MIN_RECT);
      if (north) top = Math.min(snapEdge(p.y, height), bottom - MIN_RECT);
      if (south) bottom = Math.max(snapEdge(p.y, height), top + MIN_RECT);
      if (e.shiftKey && (west || east) && (north || south)) {
        // A corner with Shift keeps the window's proportions (in pixels, not in fractions of the canvas).
        const ratio = (r0.height * canvas.height) / (r0.width * canvas.width);
        const h = ((right - left) * canvas.width * ratio) / canvas.height;
        if (north) top = bottom - h;
        else bottom = top + h;
      }
      apply(d, { x: left, y: top, width: right - left, height: bottom - top });
    } else if (d.kind === 'radius') {
      const box = toScreen(d.rect);
      const maxS = Math.min(box.width, box.height) / 2;
      let rs = (p.x * width - box.x + (p.y * height - box.y)) / 2 - RADIUS_HANDLE_OFFSET;
      rs = Math.min(maxS, Math.max(0, rs));
      if (!e.altKey) {
        if (maxS - rs <= SNAP) rs = maxS;
        else if (rs <= SNAP / 2) rs = 0;
      }
      const max = maxWindowRadius(d.rect, canvas);
      applyRadius(d, rs >= maxS ? max : Math.min(max, rs * (1080 / width)));
    } else {
      const along = layout.mode === 'stack' ? p.y * short.canvas.height : p.x * short.canvas.width;
      const total = layout.mode === 'stack' ? short.canvas.height : short.canvas.width;
      const gap = layout.params.gap * (short.canvas.width / 1080);
      const split = Math.min(0.8, Math.max(0.2, (along - gap / 2) / Math.max(1, total - gap)));
      previewShortGesture((s) => updateItem<VideoItem>(s, item.id, () => setLayoutParams(d.item, { split }, short.canvas, source)));
    }
  };

  const onUp = (): void => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if ((d.kind === 'move' || d.kind === 'resize') && pipWindow(d.region) && live.current) {
      // The window keeps the size and shape it was given. It stays where it was dropped, unless that is close to
      // the corner the preset would put it in, which it then goes back to (so it keeps following the margin).
      const r = live.current;
      const pipCorner = `${r.y + r.height / 2 < 0.5 ? 'top' : 'bottom'}-${r.x + r.width / 2 < 0.5 ? 'left' : 'right'}` as const;
      const pipSize = Math.min(0.9, Math.max(0.1, r.width));
      const pipAspect = Math.min(5, Math.max(0.2, (r.height * canvas.height) / (r.width * canvas.width)));
      const k = canvas.width / 1080;
      const m = layout.params.pipMargin * k;
      const w = pipSize * canvas.width;
      const h = Math.min(canvas.height, w * pipAspect);
      const cornerX = pipCorner.endsWith('left') ? m : canvas.width - w - m;
      const cornerY = pipCorner.startsWith('top') ? m : canvas.height - h - m;
      const near = (SNAP * 2 * canvas.width) / width;
      const atCorner = Math.abs(r.x * canvas.width - cornerX) <= near && Math.abs(r.y * canvas.height - cornerY) <= near;
      const patch = atCorner
        ? { pipCorner, pipSize, pipAspect, pipX: null, pipY: null }
        : { pipCorner, pipSize, pipAspect, pipX: r.x, pipY: r.y };
      previewShortGesture((s) => updateItem<VideoItem>(s, item.id, () => setLayoutParams(d.item, patch, canvas, source)));
    }
    live.current = null;
    endGesture(
      d.kind === 'divider'
        ? 'Split'
        : d.kind === 'pan'
          ? 'Move picture'
          : d.kind === 'move'
            ? 'Move window'
            : d.kind === 'radius'
              ? 'Round corners'
              : 'Resize window',
    );
  };

  // The line between the first two windows.
  const [a, b] = resolved.regions;
  const divider =
    editing && (layout.mode === 'stack' || layout.mode === 'side') && a && b
      ? layout.mode === 'stack'
        ? { x: 0, y: ((a.dst.y + a.dst.height + b.dst.y) / 2) * height, w: width, h: 0 }
        : { x: ((a.dst.x + a.dst.width + b.dst.x) / 2) * width, y: 0, w: 0, h: height }
      : null;

  return (
    <div
      ref={rootRef}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      data-layout-windows
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {resolved.regions.map((r, i) => {
        const s = toScreen(r.dst);
        const color = REGION_COLORS[i % REGION_COLORS.length]!;
        const isActive = r.id === active.id;
        return (
          <div key={r.id}>
            <div
              data-window={r.id}
              title={editing ? undefined : 'Drag to move the picture in this window. Double-click to edit the frame'}
              className="pointer-events-auto absolute cursor-move"
              style={{
                left: s.x,
                top: s.y,
                width: s.width,
                height: s.height,
                outline: `${isActive ? 2 : 1}px solid ${color}`,
                outlineOffset: -1,
                borderRadius: Math.min(r.radius * (width / 1080), Math.min(s.width, s.height) / 2),
              }}
              onPointerDown={(e) => {
                selectRegion(r.id);
                const p = pointer(e);
                if (editing) start(e, { kind: 'move', region: r.id, x0: p.x, y0: p.y, rect: r.dst, item, local });
                else start(e, { kind: 'pan', region: r.id, x0: p.x, y0: p.y, src: r.src, dst: r.dst, item, local });
              }}
              onDoubleClick={() => startFrameEdit(item.id, r.id)}
            >
              <span
                className="pointer-events-none absolute top-0 left-0 rounded-br px-1 text-[10px] leading-4 font-medium text-white"
                style={{ background: color }}
              >
                {layout.regions[i]?.name || `Window ${i + 1}`}
              </span>
            </div>
            {editing &&
              isActive &&
              HANDLES.map((h) => {
                const corner = h.length === 2;
                return (
                  <div
                    key={h}
                    data-window-handle={h}
                    className={`pointer-events-auto absolute border-2 bg-white ${
                      corner ? 'size-2.5 rounded-sm' : h === 'n' || h === 's' ? 'h-2 w-5 rounded-full' : 'h-5 w-2 rounded-full'
                    } -translate-1/2`}
                    style={{
                      borderColor: color,
                      left: h.includes('w') ? s.x : h.includes('e') ? s.x + s.width : s.x + s.width / 2,
                      top: h.includes('n') ? s.y : h.includes('s') ? s.y + s.height : s.y + s.height / 2,
                      cursor: CURSOR[h],
                    }}
                    onPointerDown={(e) => start(e, { kind: 'resize', region: r.id, handle: h, rect: r.dst, item, local })}
                  />
                );
              })}
            {editing && isActive && (
              <div
                data-window-radius
                title="Drag to round the corners; all the way makes a circle"
                className="pointer-events-auto absolute size-3 -translate-1/2 rounded-full border-2 bg-white"
                style={{
                  borderColor: color,
                  left: s.x + RADIUS_HANDLE_OFFSET + Math.min(r.radius * (width / 1080), Math.min(s.width, s.height) / 2),
                  top: s.y + RADIUS_HANDLE_OFFSET + Math.min(r.radius * (width / 1080), Math.min(s.width, s.height) / 2),
                  cursor: 'pointer',
                }}
                onPointerDown={(e) => start(e, { kind: 'radius', region: r.id, rect: r.dst, item })}
              />
            )}
          </div>
        );
      })}
      {editing && (
        <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center" data-frame-edit-bar>
          <div className="pointer-events-auto flex items-center gap-2 rounded-md bg-black/70 py-1 pr-1 pl-2.5 text-[11px] text-white">
            Editing the frames
            <Button size="sm" variant="primary" icon={<Check size={13} />} onClick={endFrameEdit}>
              Done
            </Button>
          </div>
        </div>
      )}
      {divider && (
        <div
          data-layout-divider
          title="Drag to change the split"
          className="pointer-events-auto absolute rounded-full bg-white shadow ring-1 ring-black/40"
          style={
            layout.mode === 'stack'
              ? { left: width / 2 - 18, top: divider.y - 3, width: 36, height: 6, cursor: 'row-resize' }
              : { left: divider.x - 3, top: height / 2 - 18, width: 6, height: 36, cursor: 'col-resize' }
          }
          onPointerDown={(e) => start(e, { kind: 'divider', item })}
        />
      )}
    </div>
  );
}

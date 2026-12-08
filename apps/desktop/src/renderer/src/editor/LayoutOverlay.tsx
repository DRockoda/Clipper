import {
  containRect,
  DEFAULT_CROP,
  DEFAULT_TRANSFORM,
  dstPixels,
  findItem,
  growSrcToDst,
  layerGeometry,
  layoutBox,
  MIN_RECT,
  mainRegionId,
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
import { doneEditingSource, endContentEdit, selectRegion, startContentEdit, useLayoutEdit } from '../state/layout-edit';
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
      handle: Handle;
      rect: UvRect;
      /** Shift on a corner keeps the proportions of the window. */
      ratio: number | null;
      /** The main picture is fitted into the whole canvas (bottom aligned), any other window into the box it had. */
      main: boolean;
      box: UvRect;
      item: VideoItem;
      local: Micros;
    }
  | { kind: 'radius'; region: string; dst: UvRect; item: VideoItem };

/**
 * While speakers are being picked out, the preview shows the clip's whole source frame and this draws a rectangle for each
 * window: drag one over a speaker; pull a corner or an edge to reshape it (the window takes the shape of the rectangle, `Shift` on a
 * corner keeps its proportions); the round dot inside the top left corner rounds the corners. The main picture can be reshaped
 * too: it is then fitted into the canvas, at the bottom, and the background fills the rest. The buttons make the frame a rectangle, a square or
 * a circle. Where a rectangle is animated the change is a keyframe at the playhead.
 */
export function SourceRects({ short, item, width, height }: { short: Short; item: VideoItem; width: number; height: number }) {
  const source = useSource(item);
  const local = useLocal(item);
  const activeId = useLayoutEdit((s) => s.regionId);
  const drag = useRef<SourceDrag | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const resolved = resolveLayout(item, local, short.canvas, source);
  if (!resolved) return null;
  const layout = item.layout;
  const canvas = short.canvas;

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
  const mainId = layout ? mainRegionId(layout) : null;
  const pipWindowId = layout?.mode === 'pip' ? layout.regions[1]?.id : undefined;

  const apply = (d: SourceDrag, r: UvRect): void => {
    if (d.kind === 'radius') return;
    previewShortGesture((s) => updateItem<VideoItem>(s, item.id, () => writeRect(d.item, d.region, 'src', d.local, r)));
  };

  /** A rectangle of any shape: the window follows its proportions, and the layout becomes hand-made. */
  const applyFree = (d: Extract<SourceDrag, { kind: 'resize' }>, r: UvRect): void => {
    const aspect = (r.width * source.width) / (r.height * source.height);
    previewShortGesture((s) =>
      updateItem<VideoItem>(s, item.id, () => {
        if (d.region === pipWindowId)
          return writeRect(
            setLayoutParams(d.item, { pipAspect: Math.min(5, Math.max(0.2, 1 / aspect)) }, canvas, source),
            d.region,
            'src',
            d.local,
            r,
          );
        const dst = containRect(aspect, d.box, canvas, d.main ? 'bottom' : 'center');
        return writeRect(writeRect(makeCustom(d.item), d.region, 'dst', d.local, dst), d.region, 'src', d.local, r);
      }),
    );
  };

  const applyRadius = (d: Extract<SourceDrag, { kind: 'radius' }>, radius: number): void => {
    previewShortGesture((s) =>
      updateItem<VideoItem>(s, item.id, () =>
        d.region === pipWindowId
          ? setLayoutParams(d.item, { pipRadius: radius }, canvas, source)
          : updateRegion(makeCustom(d.item), d.region, { radius }),
      ),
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

  const startResize = (e: React.PointerEvent, r: ResolvedRegion, handle: Handle): void => {
    if (e.button !== 0) return;
    const dst = dstPixels(r.dst, canvas);
    const main = r.id === mainId;
    beginGesture();
    drag.current = {
      kind: 'resize',
      region: r.id,
      handle,
      rect: r.src,
      ratio: e.shiftKey && handle.length === 2 ? dst.width / dst.height / (source.width / source.height) : null,
      main,
      box: main && layout ? layoutBox(layout) : r.dst,
      item,
      local,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.stopPropagation();
    e.preventDefault();
  };

  const startRadius = (e: React.PointerEvent, r: ResolvedRegion): void => {
    if (e.button !== 0) return;
    beginGesture();
    drag.current = { kind: 'radius', region: r.id, dst: r.dst, item };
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
    if (d.kind === 'radius') {
      const box = toScreen(active.src);
      const maxS = Math.min(box.width, box.height) / 2;
      const rect = rootRef.current!.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      let rs = (sx - box.x + (sy - box.y)) / 2 - RADIUS_HANDLE_OFFSET;
      rs = Math.min(maxS, Math.max(0, rs));
      if (!e.altKey) {
        if (maxS - rs <= 6) rs = maxS;
        else if (rs <= 3) rs = 0;
      }
      const max = maxWindowRadius(d.dst, canvas);
      applyRadius(d, rs >= maxS ? max : Math.min(max, (rs / maxS) * max));
      return;
    }
    // Each side the handle touches follows the pointer; the others stay where they were.
    const r0 = d.rect;
    const west = d.handle.includes('w');
    const east = d.handle.includes('e');
    const north = d.handle.includes('n');
    const south = d.handle.includes('s');
    let l = r0.x;
    let rt = r0.x + r0.width;
    let t = r0.y;
    let b = r0.y + r0.height;
    if (west) l = Math.min(Math.max(0, p.x), rt - MIN_RECT);
    if (east) rt = Math.max(Math.min(1, p.x), l + MIN_RECT);
    if (north) t = Math.min(Math.max(0, p.y), b - MIN_RECT);
    if (south) b = Math.max(Math.min(1, p.y), t + MIN_RECT);
    if (d.ratio) {
      // Shift on a corner: the window keeps its proportions.
      let w = rt - l;
      let h = w / d.ratio;
      const room = north ? b : 1 - t;
      if (h > room) {
        h = room;
        w = h * d.ratio;
      }
      if (west) l = rt - w;
      else rt = l + w;
      if (north) t = b - h;
      else b = t + h;
    }
    applyFree(d, { x: l, y: t, width: rt - l, height: b - t });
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
        const maxR = maxWindowRadius(r.dst, canvas);
        const fraction = maxR > 0 ? Math.min(1, r.radius / maxR) : 0;
        const round = fraction * (Math.min(s.width, s.height) / 2);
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
                borderRadius: round,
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
              HANDLES.map((h) => {
                const corner = h.length === 2;
                return (
                  <div
                    key={h}
                    data-src-handle={h}
                    className={`absolute border-2 bg-white ${
                      corner ? 'size-2.5 rounded-sm' : h === 'n' || h === 's' ? 'h-2 w-5 rounded-full' : 'h-5 w-2 rounded-full'
                    } -translate-1/2`}
                    style={{
                      borderColor: color,
                      left: h.includes('w') ? s.x : h.includes('e') ? s.x + s.width : s.x + s.width / 2,
                      top: h.includes('n') ? s.y : h.includes('s') ? s.y + s.height : s.y + s.height / 2,
                      cursor: CURSOR[h],
                    }}
                    onPointerDown={(e) => startResize(e, r, h)}
                  />
                );
              })}
            {isActive && (
              <div
                data-src-radius
                title="Drag to round the corners; all the way makes a circle"
                className="absolute size-3 -translate-1/2 rounded-full border-2 bg-white"
                style={{
                  borderColor: color,
                  left: s.x + RADIUS_HANDLE_OFFSET + round,
                  top: s.y + RADIUS_HANDLE_OFFSET + round,
                  cursor: 'pointer',
                }}
                onPointerDown={(e) => startRadius(e, r)}
              />
            )}
          </div>
        );
      })}
      <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center">
        <div className="pointer-events-auto flex items-center gap-2 rounded-md bg-black/70 py-1 pr-1 pl-2.5 text-[11px] text-white">
          Drag a frame over each speaker; pull a corner or an edge to reshape it, the dot to round it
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
  | { kind: 'resize'; region: string; handle: Handle; rect: UvRect; src: UvRect; main: boolean; item: VideoItem; local: Micros }
  | { kind: 'pan'; region: string; x0: number; y0: number; src: UvRect; dst: UvRect; item: VideoItem; local: Micros }
  | { kind: 'zoom'; region: string; src: UvRect; cx: number; cy: number; d0: number; item: VideoItem; local: Micros }
  | { kind: 'divider'; item: VideoItem };

/** Screen pixels within which a window snaps to the frame's centre and edges. */
const SNAP = 6;

/**
 * The windows of the selected layout clip on the canvas. Drag a window to move it, a corner or an edge of the selected one to
 * resize it (hold Shift on a corner to keep its proportions), the line between two stacked or side-by-side windows to change
 * the split. Moving or resizing by hand turns a preset into a custom layout; a picture-in-picture window instead stays one: it
 * goes where it is dropped, or settles into the preset corner when dropped near it. The main picture shows as much of the video
 * as fits whatever shape it is given. Double-click a window to position the video inside it, as in a video editor: drag the
 * picture, pull a corner to zoom it; OK (or Enter) sets it, and a drag moves the whole window again.
 */
export function LayoutWindows({ short, item, width, height }: { short: Short; item: VideoItem; width: number; height: number }) {
  const source = useSource(item);
  const local = useLocal(item);
  const activeId = useLayoutEdit((s) => s.regionId);
  const content = useLayoutEdit((s) => s.contentEditItemId === item.id);
  const drag = useRef<WindowDrag | null>(null);
  const live = useRef<UvRect | null>(null);
  // Enter sets the picture where it is, Escape too (what was done stays; Undo takes it back).
  useEffect(() => {
    if (!content) return;
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        endContentEdit();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [content]);
  const rootRef = useRef<HTMLDivElement>(null);
  const resolved = resolveLayout(item, local, short.canvas, source);
  const layout = item.layout;
  if (!resolved || !layout) return null;
  const active = resolved.regions.find((r) => r.id === activeId) ?? resolved.regions[0]!;
  // The small window of a picture-in-picture layout (its numbers live in the layout's parameters).
  const pipWindow = (id: string): boolean => layout.mode === 'pip' && layout.regions[1]?.id === id;
  const mainId = mainRegionId(layout);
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

  const apply = (d: Extract<WindowDrag, { kind: 'move' | 'resize' }>, r: UvRect, src?: UvRect): void => {
    live.current = r;
    // A picture-in-picture window is written as a plain rectangle while dragged and becomes parameters on release.
    previewShortGesture((s) =>
      updateItem<VideoItem>(s, item.id, () => {
        const next = writeRect(pipWindow(d.region) ? d.item : makeCustom(d.item), d.region, 'dst', d.local, r);
        return src ? writeRect(next, d.region, 'src', d.local, src) : next;
      }),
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
    if (d.kind === 'zoom') {
      // Pulling a corner away from the window's centre zooms the picture in, towards it zooms out (never past the whole video).
      const dist = Math.hypot((p.x - d.cx) * width, (p.y - d.cy) * height);
      const factor = Math.max(Math.max(d.src.width, d.src.height), Math.min(1 / MIN_RECT, dist / Math.max(1, d.d0)));
      const w = d.src.width / factor;
      const h = d.src.height / factor;
      const cx = Math.min(1 - w / 2, Math.max(w / 2, d.src.x + d.src.width / 2));
      const cy = Math.min(1 - h / 2, Math.max(h / 2, d.src.y + d.src.height / 2));
      previewShortGesture((s) =>
        updateItem<VideoItem>(s, item.id, () =>
          writeRect(d.item, d.region, 'src', d.local, { x: cx - w / 2, y: cy - h / 2, width: w, height: h }),
        ),
      );
      return;
    }
    if (d.kind === 'move') {
      let x = d.rect.x + p.x - d.x0;
      let y = d.rect.y + p.y - d.y0;
      const w = d.rect.width;
      const h = d.rect.height;
      if (!e.altKey) {
        const mx = pipWindow(d.region) ? (layout.params.pipMargin * (canvas.width / 1080)) / canvas.width : 0;
        const my = pipWindow(d.region) ? (layout.params.pipMargin * (canvas.width / 1080)) / canvas.height : 0;
        x = snap(snap(snap(snap(snap(x, [0], width), [1 - w], width), [0.5 - w / 2], width), [mx], width), [1 - w - mx], width);
        y = snap(snap(snap(snap(snap(y, [0], height), [1 - h], height), [0.5 - h / 2], height), [my], height), [1 - h - my], height);
      }
      // A window stays on the canvas.
      apply(d, { ...d.rect, x: Math.min(Math.max(0, 1 - w), Math.max(0, x)), y: Math.min(Math.max(0, 1 - h), Math.max(0, y)) });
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
      if (west) left = Math.min(Math.max(0, snapEdge(p.x, width)), right - MIN_RECT);
      if (east) right = Math.max(Math.min(1, snapEdge(p.x, width)), left + MIN_RECT);
      if (north) top = Math.min(Math.max(0, snapEdge(p.y, height)), bottom - MIN_RECT);
      if (south) bottom = Math.max(Math.min(1, snapEdge(p.y, height)), top + MIN_RECT);
      if (e.shiftKey && (west || east) && (north || south)) {
        // A corner with Shift keeps the window's proportions (in pixels, not in fractions of the canvas).
        const ratio = (r0.height * canvas.height) / (r0.width * canvas.width);
        const h = ((right - left) * canvas.width * ratio) / canvas.height;
        if (north) top = bottom - h;
        else bottom = top + h;
      }
      const rect = { x: left, y: top, width: right - left, height: bottom - top };
      // The main picture keeps showing as much of the video as fits its new shape.
      apply(d, rect, d.main ? growSrcToDst(d.src, dstPixels(rect, canvas), source) : undefined);
    } else {
      const box = layoutBox(layout);
      const along = layout.mode === 'stack' ? (p.y - box.y) * short.canvas.height : (p.x - box.x) * short.canvas.width;
      const total = layout.mode === 'stack' ? box.height * short.canvas.height : box.width * short.canvas.width;
      const gap = layout.params.gap * ((box.width * short.canvas.width) / 1080);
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
          : d.kind === 'zoom'
            ? 'Zoom picture'
            : d.kind === 'move'
              ? 'Move window'
              : 'Resize window',
    );
  };

  // The line between the first two windows.
  const [a, b] = resolved.regions;
  const divider =
    !content && (layout.mode === 'stack' || layout.mode === 'side') && a && b
      ? layout.mode === 'stack'
        ? { x: 0, y: ((a.dst.y + a.dst.height + b.dst.y) / 2) * height, w: width, h: 0 }
        : { x: ((a.dst.x + a.dst.width + b.dst.x) / 2) * width, y: 0, w: 0, h: height }
      : null;
  const box = toScreen(layoutBox(layout));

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
        const radius = Math.min(r.radius * (width / 1080), Math.min(s.width, s.height) / 2);
        // Where the whole video lies on the canvas (while the picture is being positioned in the window).
        const whole = toScreen({
          x: r.dst.x - (r.src.x * r.dst.width) / r.src.width,
          y: r.dst.y - (r.src.y * r.dst.height) / r.src.height,
          width: r.dst.width / r.src.width,
          height: r.dst.height / r.src.height,
        });
        return (
          <div key={r.id}>
            {content && isActive && (
              <div
                className="pointer-events-none absolute border border-dashed"
                style={{ left: whole.x, top: whole.y, width: whole.width, height: whole.height, borderColor: color }}
              />
            )}
            <div
              data-window={r.id}
              title={
                content ? 'Drag to move the picture in the window' : 'Drag to move the window. Double-click to position the video in it'
              }
              className={`pointer-events-auto absolute ${content ? (isActive ? 'cursor-grab' : 'cursor-default') : 'cursor-move'}`}
              style={{
                left: s.x,
                top: s.y,
                width: s.width,
                height: s.height,
                outline: `${isActive ? 2 : 1}px solid ${color}`,
                outlineOffset: -1,
                borderRadius: radius,
              }}
              onPointerDown={(e) => {
                selectRegion(r.id);
                const p = pointer(e);
                if (content) {
                  if (r.id === active.id) start(e, { kind: 'pan', region: r.id, x0: p.x, y0: p.y, src: r.src, dst: r.dst, item, local });
                  return;
                }
                start(e, { kind: 'move', region: r.id, x0: p.x, y0: p.y, rect: r.dst, item, local });
              }}
              onDoubleClick={() => startContentEdit(item.id, r.id)}
            >
              <span
                className="pointer-events-none absolute top-0 left-0 rounded-br px-1 text-[10px] leading-4 font-medium text-white"
                style={{ background: color }}
              >
                {layout.regions[i]?.name || `Window ${i + 1}`}
              </span>
            </div>
            {!content &&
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
                    onPointerDown={(e) =>
                      start(e, { kind: 'resize', region: r.id, handle: h, rect: r.dst, src: r.src, main: r.id === mainId, item, local })
                    }
                  />
                );
              })}
            {content &&
              isActive &&
              CORNERS.map((c) => {
                const hx = c.endsWith('w') ? s.x : s.x + s.width;
                const hy = c.startsWith('n') ? s.y : s.y + s.height;
                const cx = s.x + s.width / 2;
                const cy = s.y + s.height / 2;
                return (
                  <div
                    key={c}
                    data-zoom-handle={c}
                    title="Pull to zoom the picture"
                    className="pointer-events-auto absolute size-3 -translate-1/2 rounded-full border-2 bg-white"
                    style={{ borderColor: color, left: hx, top: hy, cursor: CURSOR[c] }}
                    onPointerDown={(e) =>
                      start(e, {
                        kind: 'zoom',
                        region: r.id,
                        src: r.src,
                        cx: cx / width,
                        cy: cy / height,
                        d0: Math.hypot(hx - cx, hy - cy),
                        item,
                        local,
                      })
                    }
                  />
                );
              })}
          </div>
        );
      })}
      {content && (
        <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center" data-content-edit-bar>
          <div className="pointer-events-auto flex items-center gap-2 rounded-md bg-black/70 py-1 pr-1 pl-2.5 text-[11px] text-white">
            Drag the picture to move it, pull a corner to zoom
            <Button size="sm" variant="primary" icon={<Check size={13} />} data-content-edit-ok onClick={endContentEdit}>
              OK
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
              ? { left: box.x + box.width / 2 - 18, top: divider.y - 3, width: 36, height: 6, cursor: 'row-resize' }
              : { left: divider.x - 3, top: box.y + box.height / 2 - 18, width: 6, height: 36, cursor: 'col-resize' }
          }
          onPointerDown={(e) => start(e, { kind: 'divider', item })}
        />
      )}
    </div>
  );
}

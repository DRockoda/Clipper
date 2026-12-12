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
  resizeRect,
  resolveLayout,
  setLayoutParams,
  setPropertyValue,
  updateItem,
  makeCustom,
  maxWindowRadius,
  updateRegion,
  type Micros,
  type ResolvedRegion,
  type Short,
  type UvRect,
  type VideoItem,
} from '@clipper/core';
import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { beginGesture, endGesture, previewShortGesture, useEditor } from '../state/editor';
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

/**
 * As in Adobe's apps, an edit is confirmed by clicking away: while `on`, a click anywhere outside the editing controls (the
 * ones marked `data-keep-edit`) calls `confirm`.
 */
function useClickAway(on: boolean, confirm: () => void): void {
  useEffect(() => {
    if (!on) return;
    const down = (e: PointerEvent): void => {
      if (e.button !== 0) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('[data-keep-edit]')) return;
      confirm();
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [on, confirm]);
}

type Corner = 'nw' | 'ne' | 'sw' | 'se';
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];
/** A resize handle: a corner changes both sides, an edge one side. */
type Handle = Corner | 'n' | 's' | 'e' | 'w';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
/** A window is only resized from its corners and in proportion (its shape is changed on the draw-speakers screen); the main picture also has its edges. */
const CORNER_HANDLES: Handle[] = ['nw', 'ne', 'se', 'sw'];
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
      /** The main picture is fitted into the whole canvas (bottom aligned), any other window into the box it had. */
      main: boolean;
      box: UvRect;
      item: VideoItem;
      local: Micros;
    }
  | { kind: 'radius'; region: string; dst: UvRect; src: UvRect; main: boolean; box: UvRect; item: VideoItem; local: Micros };

/**
 * While speakers are being picked out, the preview shows the clip's whole source frame and this draws a rectangle for each
 * window: drag one over a speaker; pull a corner or an edge to reshape it (the window takes the shape of the rectangle, `Shift` on a
 * corner keeps its proportions); the round dot inside the top left corner rounds the corners. The main picture can be reshaped
 * too: it is then fitted into the canvas, at the bottom, and the background fills the rest. Where a rectangle is animated the change is a keyframe at the playhead.
 */
export function SourceRects({ short, item, width, height }: { short: Short; item: VideoItem; width: number; height: number }) {
  const source = useSource(item);
  const local = useLocal(item);
  const activeId = useLayoutEdit((s) => s.regionId);
  const drag = useRef<SourceDrag | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // The instructions go away as soon as a frame is touched.
  const [touched, setTouched] = useState(false);
  // Drawing goes on until "Done drawing" (the button here or the one in Properties): a click elsewhere does not end it.
  const resolved = resolveLayout(item, local, short.canvas, source);
  if (!resolved) return null;
  const layout = item.layout;
  const canvas = short.canvas;

  // The picture is drawn under this overlay exactly like this, so a frame lies right over what it frames.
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

  /**
   * The corner dot pulled all the way makes a circle: the frame becomes a true square (as wide as its shorter side, around the same
   * centre), so the window is a perfect circle that stays one when it is resized afterwards. Pulled back, the frame is as it was.
   */
  const applyCircle = (d: Extract<SourceDrag, { kind: 'radius' }>): void => {
    const side = Math.min(d.src.width * source.width, d.src.height * source.height);
    const w = side / source.width;
    const h = side / source.height;
    const square: UvRect = { x: d.src.x + d.src.width / 2 - w / 2, y: d.src.y + d.src.height / 2 - h / 2, width: w, height: h };
    previewShortGesture((s) =>
      updateItem<VideoItem>(s, item.id, () => {
        if (d.region === pipWindowId) {
          const px = dstPixels(d.dst, canvas);
          const pipSize = Math.min(0.9, Math.max(0.1, Math.min(px.width, px.height) / canvas.width));
          const next = setLayoutParams(d.item, { pipAspect: 1, pipSize, pipRadius: (pipSize * 1080) / 2 }, canvas, source);
          return writeRect(next, d.region, 'src', d.local, square);
        }
        const dst = containRect(1, d.box, canvas, d.main ? 'bottom' : 'center');
        const next = writeRect(writeRect(makeCustom(d.item), d.region, 'dst', d.local, dst), d.region, 'src', d.local, square);
        return updateRegion(next, d.region, { radius: maxWindowRadius(dst, canvas) });
      }),
    );
  };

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
    const main = r.id === mainId;
    beginGesture();
    drag.current = {
      kind: 'resize',
      region: r.id,
      handle,
      rect: r.src,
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
    const main = r.id === mainId;
    drag.current = {
      kind: 'radius',
      region: r.id,
      dst: r.dst,
      src: r.src,
      main,
      box: main && layout ? layoutBox(layout) : r.dst,
      item,
      local,
    };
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
      if (!e.altKey && !e.ctrlKey) {
        if (maxS - rs <= 6) rs = maxS;
        else if (rs <= 3) rs = 0;
      }
      const max = maxWindowRadius(d.dst, canvas);
      if (rs >= maxS) applyCircle(d);
      else applyRadius(d, Math.min(max, (rs / maxS) * max));
      return;
    }
    // Alt resizes from the centre, Shift keeps the proportions (both can be held, and are read as the pointer moves).
    applyFree(d, resizeRect(d.rect, d.handle, p, { fromCentre: e.altKey, keepRatio: e.shiftKey }));
  };

  const onUp = (): void => {
    if (!drag.current) return;
    drag.current = null;
    endGesture('Draw speaker');
  };

  return (
    <div
      ref={rootRef}
      className="absolute inset-0"
      data-source-rects
      onPointerDownCapture={() => setTouched(true)}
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
              data-keep-edit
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
                    data-keep-edit
                    className={`absolute border-2 bg-white ${
                      corner ? 'size-2.5 rounded-sm' : h === 'n' || h === 's' ? 'h-2 w-5 rounded-full' : 'h-5 w-2 rounded-full'
                    } -translate-1/2`}
                    style={{
                      borderColor: color,
                      left: h.includes('w') ? s.x : h.includes('e') ? s.x + s.width : s.x + s.width / 2,
                      top: h.includes('n') ? s.y : h.includes('s') ? s.y + s.height : s.y + s.height / 2,
                      cursor: CURSOR[h],
                      // Above every frame, so a handle where two frames meet is not taken by the neighbour.
                      zIndex: 10,
                    }}
                    onPointerDown={(e) => startResize(e, r, h)}
                  />
                );
              })}
            {isActive && (
              <div
                data-src-radius
                data-keep-edit
                title="Drag to round the corners; all the way makes a circle"
                className="absolute size-3 -translate-1/2 rounded-full border-2 bg-white"
                style={{
                  borderColor: color,
                  left: s.x + RADIUS_HANDLE_OFFSET + round,
                  top: s.y + RADIUS_HANDLE_OFFSET + round,
                  cursor: 'pointer',
                  zIndex: 10,
                }}
                onPointerDown={(e) => startRadius(e, r)}
              />
            )}
          </div>
        );
      })}
      {!touched && (
        <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center" data-source-bar data-keep-edit>
          <div className="pointer-events-auto rounded-md bg-black/70 px-2.5 py-1 text-center text-[11px] text-white">
            Drag a frame over each speaker; pull a corner or an edge to reshape it (Shift keeps the shape, Alt resizes from the centre), the
            dot rounds it.
          </div>
        </div>
      )}
      <button
        type="button"
        data-keep-edit
        data-done-drawing
        onClick={doneEditingSource}
        className="absolute right-3 bottom-3 z-20 flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-on-primary shadow-panel hover:brightness-95"
      >
        <Check size={14} aria-hidden /> Done drawing
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Canvas: the windows
// ---------------------------------------------------------------------------------------------

type WindowDrag =
  | { kind: 'move'; region: string; x0: number; y0: number; rect: UvRect; item: VideoItem; local: Micros }
  | {
      kind: 'resize';
      region: string;
      handle: Handle;
      rect: UvRect;
      src: UvRect;
      main: boolean;
      /** A circle is resized in proportion and stays a circle. */
      circle: boolean;
      item: VideoItem;
      local: Micros;
    }
  | { kind: 'pan'; region: string; x0: number; y0: number; src: UvRect; dst: UvRect; item: VideoItem; local: Micros }
  | { kind: 'zoom'; region: string; src: UvRect; cx: number; cy: number; d0: number; item: VideoItem; local: Micros }
  | { kind: 'divider'; item: VideoItem };

/** Screen pixels within which a window snaps to the frame's centre and edges. */
const SNAP = 6;
/** How far the zoom handles sit off the window's corners (screen pixels). */
const ZOOM_OFFSET = 16;

/**
 * The windows of the selected layout clip on the canvas. Drag a window to move it, a corner of the selected one to
 * resize it in proportion (Alt resizes from the centre, Ctrl turns snapping off), the line between two stacked or side-by-side windows to change
 * the split. Moving or resizing by hand turns a preset into a custom layout; a picture-in-picture window instead stays one: it
 * goes where it is dropped, or settles into the preset corner when dropped near it. The main picture shows as much of the video
 * as fits whatever shape it is given. Double-click a window to position the video inside it, as in a video editor: drag the
 * picture, pull a dot beside a corner to zoom it; clicking outside the window (or Enter) sets it, and a drag moves the whole window again.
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
  useClickAway(content, endContentEdit);
  const rootRef = useRef<HTMLDivElement>(null);
  const resolved = resolveLayout(item, local, short.canvas, source);
  const layout = item.layout;
  if (!resolved || !layout) return null;
  const active = resolved.regions.find((r) => r.id === activeId) ?? resolved.regions[0]!;
  // The small window of a picture-in-picture layout (its numbers live in the layout's parameters).
  const pipWindow = (id: string): boolean => layout.mode === 'pip' && layout.regions[1]?.id === id;
  const mainId = mainRegionId(layout);
  const canvas = short.canvas;

  // A circle keeps its shape: it is only resized from its corners, and always in proportion.
  const keepsShape = (id: string): boolean => {
    const r = resolved.regions.find((x) => x.id === id);
    if (!r) return false;
    // Close enough counts (a frame drawn by hand can be a pixel or two off square): it is then kept a perfect circle.
    const px = dstPixels(r.dst, canvas);
    const side = Math.min(px.width, px.height);
    return (
      r.radius > 0 &&
      Math.abs(px.width - px.height) <= Math.max(1.5, side * 0.03) &&
      r.radius >= maxWindowRadius(r.dst, canvas) - Math.max(0.5, side * 0.01)
    );
  };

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
        let next = writeRect(pipWindow(d.region) ? d.item : makeCustom(d.item), d.region, 'dst', d.local, r);
        if (d.kind === 'resize' && d.circle) next = updateRegion(next, d.region, { radius: maxWindowRadius(r, canvas) });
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
      if (!e.altKey && !e.ctrlKey) {
        const mx = pipWindow(d.region) ? (layout.params.pipMargin * (canvas.width / 1080)) / canvas.width : 0;
        const my = pipWindow(d.region) ? (layout.params.pipMargin * (canvas.width / 1080)) / canvas.height : 0;
        x = snap(snap(snap(snap(snap(x, [0], width), [1 - w], width), [0.5 - w / 2], width), [mx], width), [1 - w - mx], width);
        y = snap(snap(snap(snap(snap(y, [0], height), [1 - h], height), [0.5 - h / 2], height), [my], height), [1 - h - my], height);
      }
      // A window stays on the canvas.
      apply(d, { ...d.rect, x: Math.min(Math.max(0, 1 - w), Math.max(0, x)), y: Math.min(Math.max(0, 1 - h), Math.max(0, y)) });
    } else if (d.kind === 'resize') {
      // A window is always resized in proportion (its shape is changed on the draw-speakers screen); the main picture can be pulled
      // from any edge or corner (Shift keeps its shape). Alt resizes from the centre, Ctrl turns the snapping off.
      const rect = resizeRect(d.rect, d.handle, p, {
        fromCentre: e.altKey,
        keepRatio: d.main ? e.shiftKey || d.circle : true,
        snap: e.ctrlKey ? undefined : (v, axis) => snap(v, [0, 0.5, 1], axis === 'x' ? width : height),
      });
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
      // A circle that was resized is still a circle (its radius is in pixels of a 1080-wide canvas).
      const round = d.kind === 'resize' && d.circle ? { pipRadius: (pipSize * 1080) / 2 } : {};
      const patch = atCorner
        ? { pipCorner, pipSize, pipAspect, pipX: null, pipY: null, ...round }
        : { pipCorner, pipSize, pipAspect, pipX: r.x, pipY: r.y, ...round };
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
      className="pointer-events-none absolute inset-0"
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
              <>
                {/* Everything the window does not show is greyed, the hidden part of the video (drawn under it) included. */}
                <div className="pointer-events-none absolute inset-0 overflow-hidden">
                  <div
                    className="absolute"
                    data-content-scrim
                    style={{
                      left: s.x,
                      top: s.y,
                      width: s.width,
                      height: s.height,
                      borderRadius: radius,
                      boxShadow: '0 0 0 4000px rgb(0 0 0 / 0.4)',
                    }}
                  />
                </div>
                <div
                  className="pointer-events-none absolute border border-dashed"
                  style={{ left: whole.x, top: whole.y, width: whole.width, height: whole.height, borderColor: color }}
                />
              </>
            )}
            <div
              data-window={r.id}
              data-keep-edit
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
              (r.id === mainId ? HANDLES : CORNER_HANDLES).map((h) => {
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
                      // Above every window, so a handle under another window can still be taken.
                      zIndex: 10,
                    }}
                    onPointerDown={(e) =>
                      start(e, {
                        kind: 'resize',
                        region: r.id,
                        handle: h,
                        rect: r.dst,
                        src: r.src,
                        main: r.id === mainId,
                        circle: keepsShape(r.id),
                        item,
                        local,
                      })
                    }
                  />
                );
              })}
            {content &&
              isActive &&
              CORNERS.map((c) => {
                // Off the window's corner, so it is not taken for the corner itself (outside the frame it is still drawn).
                const west = c.endsWith('w');
                const north = c.startsWith('n');
                const hx = (west ? s.x : s.x + s.width) + (west ? -ZOOM_OFFSET : ZOOM_OFFSET);
                const hy = (north ? s.y : s.y + s.height) + (north ? -ZOOM_OFFSET : ZOOM_OFFSET);
                const cx = s.x + s.width / 2;
                const cy = s.y + s.height / 2;
                return (
                  <div
                    key={c}
                    data-zoom-handle={c}
                    data-keep-edit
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
        <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center" data-content-edit-bar data-keep-edit>
          <div className="pointer-events-auto rounded-md bg-black/70 px-2.5 py-1 text-[11px] text-white">
            Drag the picture to move it, pull a dot to zoom. Click outside to finish.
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
              ? { left: box.x + box.width / 2 - 18, top: divider.y - 3, width: 36, height: 6, cursor: 'row-resize', zIndex: 11 }
              : { left: divider.x - 3, top: box.y + box.height / 2 - 18, width: 6, height: 36, cursor: 'col-resize', zIndex: 11 }
          }
          onPointerDown={(e) => start(e, { kind: 'divider', item })}
        />
      )}
    </div>
  );
}

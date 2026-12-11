import {
  animatedLayer,
  cardData,
  fitSize,
  hitTestLayer,
  itemEnd,
  layerCorners,
  setPropertyValue,
  updateItem,
  valueAt,
  type Crop,
  type LayerGeometry,
  type Micros,
  type Short,
  type TextItem,
  type VideoItem,
  type VisualItem,
} from '@clipper/core';
import { cn } from '@clipper/ui';
import { useEffect, useReducer, useRef, useState } from 'react';
import { beginGesture, endGesture, previewShortGesture, select, useEditor } from '../state/editor';
import { usePlayback } from '../state/playback';
import { clearMeasured, itemGeometry } from './geometry';

/** Screen pixels within which a layer snaps to a guide. */
const SNAP_PX = 6;

type Drag =
  | { kind: 'move'; x0: number; y0: number; item: VisualItem; local: Micros }
  | { kind: 'scale'; item: VisualItem; local: Micros; d0: number }
  | { kind: 'rotate'; item: VisualItem; local: Micros; a0: number }
  | { kind: 'crop'; item: VideoItem; local: Micros; edge: Edge; x0: number; y0: number }
  | { kind: 'size'; item: TextItem; local: Micros; edge: Edge; x0: number; y0: number; g0: LayerGeometry };

type Edge = 'left' | 'right' | 'top' | 'bottom';
const EDGES: Edge[] = ['top', 'right', 'bottom', 'left'];
/** Smallest visible part of the source a crop may leave. */
const MIN_VISIBLE = 0.05;
const CROP_SIDES: Array<keyof Crop> = ['left', 'top', 'right', 'bottom'];

/** Base (keyframed, effect-free) transform values of an item at item-local time. */
function baseTransform(item: VisualItem, local: Micros): { x: number; y: number; scale: number; rotation: number } {
  const t = item.transform;
  return {
    x: valueAt(item, 'transform.x', local, t.x),
    y: valueAt(item, 'transform.y', local, t.y),
    scale: valueAt(item, 'transform.scale', local, t.scale),
    rotation: valueAt(item, 'transform.rotation', local, t.rotation),
  };
}

/** Writes transform values at item-local time: a keyframe on animated properties, the static value otherwise. */
function writeValues<T extends VisualItem>(item: T, local: Micros, values: Record<string, number>): T {
  let next = item;
  for (const [path, v] of Object.entries(values)) next = setPropertyValue(next, path, local, v);
  return next;
}

/** Visible picture and text items at `time`, bottom track (V1) to top. */
function visibleItems(short: Short, time: Micros): VisualItem[] {
  const out: VisualItem[] = [];
  for (const track of short.tracks) {
    if (track.kind !== 'video' || track.hidden) continue;
    for (const item of track.items) if (item.type !== 'audio' && time >= item.start && time < itemEnd(item)) out.push(item);
  }
  return out;
}

/**
 * On-canvas handles for the selected clip or text: drag to move (snaps to the frame centre and
 * edges; Alt turns snapping off), corners to scale, edge bars to crop video (the opposite edge and
 * the picture's size stay put), the knob to rotate (Shift = 15° steps). On an animated property a
 * drag sets a keyframe at the playhead. Clicking picks the topmost layer under the pointer.
 */
export function TransformOverlay({ short, width, height }: { short: Short; width: number; height: number }) {
  const time = usePlayback((s) => s.time);
  const selection = useEditor((s) => s.selection);
  const media = useEditor((s) => s.doc?.project.media);
  const rootRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  // Text measured before its font arrived is the wrong size: measure again once fonts load.
  useEffect(() => {
    const onFonts = (): void => {
      clearMeasured();
      refresh();
    };
    document.fonts.addEventListener('loadingdone', onFonts);
    return () => document.fonts.removeEventListener('loadingdone', onFonts);
  }, []);

  const box = { width, height };
  const sourceSize = (item: VideoItem): { width: number; height: number } => {
    const m = media?.find((x) => x.id === item.mediaId);
    return { width: m?.width || 1920, height: m?.height || 1080 };
  };

  /** Where the item is drawn at item-local time: keyframes and motion effects applied. */
  const geometryAt = (item: VisualItem, local: Micros): LayerGeometry =>
    itemGeometry(item, local, box, short.canvas, item.type === 'video' ? sourceSize(item) : box);

  const visuals = visibleItems(short, time);
  // The selected layer on top, if any is on screen now.
  const selected = [...visuals].reverse().find((v) => selection.includes(v.id)) ?? null;
  const isLayout = selected?.type === 'video' && !!selected.layout;
  const g = selected && !isLayout ? geometryAt(selected, time - selected.start) : null;

  const pointer = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = rootRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const apply = (item: VisualItem, local: Micros, values: Record<string, number>): void => {
    previewShortGesture((s) => updateItem<VisualItem>(s, item.id, () => writeValues(item, local, values)));
  };

  const onPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return;
    const p = pointer(e);
    const target = (e.target as HTMLElement).dataset.handle;
    if (selected && g && target) {
      const local = time - selected.start;
      beginGesture();
      if (target === 'rotate') drag.current = { kind: 'rotate', item: selected, local, a0: Math.atan2(p.y - g.cy, p.x - g.cx) };
      else if (target.startsWith('crop-') && selected.type === 'video')
        drag.current = { kind: 'crop', item: selected, local, edge: target.slice(5) as Edge, x0: p.x, y0: p.y };
      else if (target.startsWith('size-') && selected.type === 'text')
        drag.current = { kind: 'size', item: selected, local, edge: target.slice(5) as Edge, x0: p.x, y0: p.y, g0: g };
      else drag.current = { kind: 'scale', item: selected, local, d0: Math.max(1, Math.hypot(p.x - g.cx, p.y - g.cy)) };
    } else {
      // Topmost visible layer under the pointer.
      const hit = [...visuals].reverse().find((v) => hitTestLayer(geometryAt(v, time - v.start), p));
      if (!hit) {
        select([]);
        return;
      }
      if (!selection.includes(hit.id)) select([hit.id]);
      // A layout clip fills the frame: its windows are moved on their own, not the clip.
      if (hit.type === 'video' && hit.layout) return;
      beginGesture();
      drag.current = { kind: 'move', x0: p.x, y0: p.y, item: hit, local: time - hit.start };
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent): void => {
    const d = drag.current;
    if (!d) return;
    const p = pointer(e);
    const t = baseTransform(d.item, d.local);
    if (d.kind === 'move') {
      let x = t.x + (p.x - d.x0) / width;
      let y = t.y + (p.y - d.y0) / height;
      let gx: number | null = null;
      let gy: number | null = null;
      if (!e.altKey) {
        // Snap the layer's centre or bounding-box edges to the frame's centre and edges.
        const moved = geometryAt(writeValues(d.item, d.local, { 'transform.x': x, 'transform.y': y }), d.local);
        const xs = layerCorners(moved).map((c) => c.x);
        const ys = layerCorners(moved).map((c) => c.y);
        const sx = bestSnap([moved.cx, Math.min(...xs), Math.max(...xs)], [width / 2, 0, width]);
        const sy = bestSnap([moved.cy, Math.min(...ys), Math.max(...ys)], [height / 2, 0, height]);
        if (sx) {
          x += sx.delta / width;
          gx = sx.guide;
        }
        if (sy) {
          y += sy.delta / height;
          gy = sy.guide;
        }
      }
      setGuides({ x: gx, y: gy });
      apply(d.item, d.local, { 'transform.x': x, 'transform.y': y });
    } else if (d.kind === 'crop') {
      apply(d.item, d.local, cropDrag(d.item, d.local, d.edge, p.x - d.x0, p.y - d.y0));
    } else if (d.kind === 'size') {
      resizeShape(d, p.x - d.x0, p.y - d.y0, e.altKey);
    } else if (d.kind === 'scale') {
      const g0 = geometryAt(d.item, d.local);
      const dist = Math.hypot(p.x - g0.cx, p.y - g0.cy);
      apply(d.item, d.local, { 'transform.scale': Math.max(0.02, Math.min(20, t.scale * (dist / d.d0))) });
    } else {
      const g0 = geometryAt(d.item, d.local);
      const a = Math.atan2(p.y - g0.cy, p.x - g0.cx);
      let rotation = t.rotation + ((a - d.a0) * 180) / Math.PI;
      rotation = ((((rotation + 180) % 360) + 360) % 360) - 180;
      if (e.shiftKey) rotation = Math.round(rotation / 15) * 15;
      else if (Math.abs(rotation) < 2) rotation = 0;
      apply(d.item, d.local, { 'transform.rotation': Math.round(rotation * 10) / 10 });
    }
  };

  const onPointerUp = (): void => {
    const d = drag.current;
    drag.current = null;
    setGuides({ x: null, y: null });
    if (d) endGesture({ move: 'Move', scale: 'Scale', rotate: 'Rotate', crop: 'Crop', size: 'Resize shape' }[d.kind]);
  };

  /** Drags one side of a shape: its width or height changes, the opposite side stays (with Alt, the middle does). */
  const resizeShape = (d: Extract<Drag, { kind: 'size' }>, dx: number, dy: number, fromMiddle: boolean): void => {
    const horizontal = d.edge === 'left' || d.edge === 'right';
    const sign = d.edge === 'left' || d.edge === 'top' ? -1 : 1;
    const cos = Math.cos(d.g0.rotation);
    const sin = Math.sin(d.g0.rotation);
    const [ax, ay] = horizontal ? [cos, sin] : [-sin, cos];
    const key = horizontal ? 'width' : 'height';
    const units = Number(cardData(d.item.card!)[key]);
    const pxPerUnit = (horizontal ? d.g0.width : d.g0.height) / units;
    const grow = (sign * (dx * ax + dy * ay) * (fromMiddle ? 2 : 1)) / pxPerUnit;
    const next = Math.min(4000, Math.max(4, Math.round(units + grow)));
    const shift = fromMiddle ? 0 : (sign * (next - units) * pxPerUnit) / 2;
    const base = baseTransform(d.item, d.local);
    previewShortGesture((s) =>
      updateItem<VisualItem>(s, d.item.id, () => {
        const moved = writeValues(d.item, d.local, {
          'transform.x': base.x + (shift * ax) / width,
          'transform.y': base.y + (shift * ay) / height,
        });
        return { ...moved, card: { ...moved.card!, data: { ...moved.card!.data, [key]: next } } };
      }),
    );
  };

  /**
   * New crop (and the transform that compensates for it) for dragging one screen edge by (dx, dy)
   * canvas pixels. Keeps the source's on-screen pixel size and the opposite edge fixed, allowing for
   * the fit mode re-fitting the cropped source and for zoom effects scaling the drawn layer.
   */
  const cropDrag = (item: VideoItem, local: Micros, edge: Edge, dx: number, dy: number): Record<string, number> => {
    const anim = animatedLayer(item, local, short.canvas);
    const base = baseTransform(item, local);
    const flipH = item.transform.flipH;
    const flipV = item.transform.flipV;
    const g0 = geometryAt(item, local);
    const src = sourceSize(item);
    const c0 = anim.crop;
    const cw0 = Math.max(1e-6, 1 - c0.left - c0.right);
    const ch0 = Math.max(1e-6, 1 - c0.top - c0.bottom);
    // Screen pixels per source pixel (the same on both axes).
    const k = g0.width / (src.width * cw0);
    // Pointer movement in the layer's own (unrotated) axes.
    const cos = Math.cos(-g0.rotation);
    const sin = Math.sin(-g0.rotation);
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;
    // A flipped picture shows the source's left edge on the right.
    const side: keyof Crop =
      edge === 'left'
        ? flipH
          ? 'right'
          : 'left'
        : edge === 'right'
          ? flipH
            ? 'left'
            : 'right'
          : edge === 'top'
            ? flipV
              ? 'bottom'
              : 'top'
            : flipV
              ? 'top'
              : 'bottom';
    const inward = edge === 'left' ? lx : edge === 'right' ? -lx : edge === 'top' ? ly : -ly;
    const horizontal = edge === 'left' || edge === 'right';
    const delta = inward / (k * (horizontal ? src.width : src.height));
    const room = (horizontal ? cw0 : ch0) - MIN_VISIBLE;
    const amount = Math.min(1 - MIN_VISIBLE, Math.max(0, c0[side] + Math.min(room, delta)));
    const crop: Crop = { ...c0, [side]: Math.round(amount * 10000) / 10000 };
    const applied = crop[side] - c0[side];

    // Keep the on-screen size: scale so the cropped source still shows k screen px per source px.
    const cw = 1 - crop.left - crop.right;
    const ch = 1 - crop.top - crop.bottom;
    const fitted = fitSize(box, { width: src.width * cw, height: src.height * ch }, item.fit);
    const drawnScale = fitted.width > 0 ? (k * src.width * cw) / fitted.width : anim.transform.scale;
    // Keep the opposite edge: move the centre half the cropped amount, along the layer's axes.
    const shift = (applied * k * (horizontal ? src.width : src.height)) / 2;
    const localX = edge === 'left' ? shift : edge === 'right' ? -shift : 0;
    const localY = edge === 'top' ? shift : edge === 'bottom' ? -shift : 0;
    const rc = Math.cos(g0.rotation);
    const rs = Math.sin(g0.rotation);
    const values: Record<string, number> = {
      'transform.scale': base.scale * (drawnScale / Math.max(1e-6, anim.transform.scale)),
      'transform.x': base.x + (localX * rc - localY * rs) / width,
      'transform.y': base.y + (localX * rs + localY * rc) / height,
    };
    for (const s of CROP_SIDES) if (crop[s] !== c0[s]) values[`crop.${s}`] = crop[s];
    return values;
  };

  const corners = g ? layerCorners(g) : null;
  // The side handles crop a video and resize a shape.
  const sides = selected?.type === 'video' ? 'crop' : selected?.type === 'text' && selected.card?.kind === 'shape' ? 'size' : null;
  const edgeMids =
    corners && sides
      ? EDGES.map((edge, i) => ({
          edge,
          x: (corners[i]!.x + corners[(i + 1) % 4]!.x) / 2,
          y: (corners[i]!.y + corners[(i + 1) % 4]!.y) / 2,
        }))
      : null;
  const top = g ? { x: g.cx + Math.sin(g.rotation) * (g.height / 2 + 22), y: g.cy - Math.cos(g.rotation) * (g.height / 2 + 22) } : null;
  const edgeTop = corners ? { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 } : null;

  return (
    <div
      ref={rootRef}
      className="absolute inset-0"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible">
        {guides.x !== null && <line x1={guides.x} x2={guides.x} y1={0} y2={height} stroke="#f472b6" strokeWidth={1} />}
        {guides.y !== null && <line y1={guides.y} y2={guides.y} x1={0} x2={width} stroke="#f472b6" strokeWidth={1} />}
        {corners && (
          <polygon points={corners.map((c) => `${c.x},${c.y}`).join(' ')} fill="none" stroke="var(--highlight)" strokeWidth={1.5} />
        )}
        {top && edgeTop && <line x1={edgeTop.x} y1={edgeTop.y} x2={top.x} y2={top.y} stroke="var(--highlight)" strokeWidth={1.5} />}
      </svg>
      {corners?.map((c, i) => (
        <div
          key={i}
          data-handle="scale"
          title="Drag to scale"
          className="absolute size-2.5 -translate-1/2 rounded-sm border-2 border-highlight bg-white"
          style={{ left: c.x, top: c.y, cursor: i % 2 === 0 ? 'nwse-resize' : 'nesw-resize' }}
        />
      ))}
      {g &&
        edgeMids?.map((m) => (
          <div
            key={m.edge}
            data-handle={`${sides}-${m.edge}`}
            title={sides === 'crop' ? 'Drag to crop' : 'Drag to resize (Alt: from the middle)'}
            className={cn(
              'absolute -translate-1/2 rounded-sm border border-highlight bg-white',
              m.edge === 'left' || m.edge === 'right' ? 'h-4 w-1.5' : 'h-1.5 w-4',
            )}
            style={{
              left: m.x,
              top: m.y,
              rotate: `${g.rotation}rad`,
              cursor: Math.abs(Math.cos(g.rotation)) > 0.7 === (m.edge === 'left' || m.edge === 'right') ? 'ew-resize' : 'ns-resize',
            }}
          />
        ))}
      {top && (
        <div
          data-handle="rotate"
          title="Drag to rotate (Shift: 15° steps)"
          className="absolute size-3 -translate-1/2 cursor-grab rounded-full border-2 border-highlight bg-white"
          style={{ left: top.x, top: top.y }}
        />
      )}
    </div>
  );
}

function bestSnap(values: number[], guides: number[]): { delta: number; guide: number } | null {
  let best: { delta: number; guide: number } | null = null;
  for (const v of values) {
    for (const g of guides) {
      const delta = g - v;
      if (Math.abs(delta) <= SNAP_PX && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, guide: g };
    }
  }
  return best;
}

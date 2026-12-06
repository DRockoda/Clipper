import {
  activeVisuals,
  fitSize,
  hitTestLayer,
  layerCorners,
  layerGeometry,
  updateItem,
  type Crop,
  type LayerGeometry,
  type Short,
  type VideoItem,
} from '@clipper/core';
import { cn } from '@clipper/ui';
import { useRef, useState } from 'react';
import { beginGesture, endGesture, previewShortGesture, select, useEditor } from '../state/editor';
import { usePlayback } from '../state/playback';

/** Screen pixels within which a layer snaps to a guide. */
const SNAP_PX = 6;

type Drag =
  | { kind: 'move'; x0: number; y0: number; item: VideoItem }
  | { kind: 'scale'; item: VideoItem; d0: number }
  | { kind: 'rotate'; item: VideoItem; a0: number }
  | { kind: 'crop'; item: VideoItem; edge: Edge; x0: number; y0: number };

type Edge = 'left' | 'right' | 'top' | 'bottom';
const EDGES: Edge[] = ['top', 'right', 'bottom', 'left'];
/** Smallest visible part of the source a crop may leave. */
const MIN_VISIBLE = 0.05;

/**
 * On-canvas handles for the selected clip: drag to move (snaps to the frame centre and edges),
 * corners to scale, edge bars to crop (the opposite edge and the picture's size stay put), the
 * knob to rotate (Shift = 15° steps). Clicking picks the topmost clip under the pointer.
 */
export function TransformOverlay({ short, width, height }: { short: Short; width: number; height: number }) {
  const time = usePlayback((s) => s.time);
  const selection = useEditor((s) => s.selection);
  const media = useEditor((s) => s.doc?.project.media);
  const rootRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });

  const box = { width, height };
  const sourceSize = (item: VideoItem): { width: number; height: number } => {
    const m = media?.find((x) => x.id === item.mediaId);
    return { width: m?.width || 1920, height: m?.height || 1080 };
  };
  const visuals = activeVisuals(short, time);
  const geometry = (item: VideoItem): LayerGeometry => layerGeometry(box, sourceSize(item), item);
  // The selected visual on top, if any is on screen now.
  const selected = [...visuals].reverse().find((v) => selection.includes(v.item.id))?.item ?? null;
  const g = selected ? geometry(selected) : null;

  const local = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = rootRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const applyTransform = (item: VideoItem, patch: Partial<VideoItem['transform']>): void => {
    previewShortGesture((s) => updateItem<VideoItem>(s, item.id, (it) => ({ ...it, transform: { ...it.transform, ...patch } })));
  };

  const onPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return;
    const p = local(e);
    const target = (e.target as HTMLElement).dataset.handle;
    if (selected && g && target) {
      beginGesture();
      if (target === 'rotate') drag.current = { kind: 'rotate', item: selected, a0: Math.atan2(p.y - g.cy, p.x - g.cx) };
      else if (target.startsWith('crop-')) drag.current = { kind: 'crop', item: selected, edge: target.slice(5) as Edge, x0: p.x, y0: p.y };
      else drag.current = { kind: 'scale', item: selected, d0: Math.max(1, Math.hypot(p.x - g.cx, p.y - g.cy)) };
    } else {
      // Topmost visible clip under the pointer.
      const hit = [...visuals].reverse().find((v) => hitTestLayer(geometry(v.item), p));
      if (!hit) {
        select([]);
        return;
      }
      if (!selection.includes(hit.item.id)) select([hit.item.id]);
      beginGesture();
      drag.current = { kind: 'move', x0: p.x, y0: p.y, item: hit.item };
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent): void => {
    const d = drag.current;
    if (!d) return;
    const p = local(e);
    const t = d.item.transform;
    if (d.kind === 'move') {
      let x = t.x + (p.x - d.x0) / width;
      let y = t.y + (p.y - d.y0) / height;
      let gx: number | null = null;
      let gy: number | null = null;
      if (!e.altKey) {
        // Snap the layer's centre or bounding-box edges to the frame's centre and edges.
        const moved = geometry({ ...d.item, transform: { ...t, x, y } });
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
      applyTransform(d.item, { x, y });
    } else if (d.kind === 'crop') {
      const next = cropDrag(d.item, d.edge, p.x - d.x0, p.y - d.y0);
      previewShortGesture((s) =>
        updateItem<VideoItem>(s, d.item.id, (it) => ({ ...it, crop: next.crop, transform: { ...it.transform, ...next.transform } })),
      );
    } else if (d.kind === 'scale') {
      const g0 = geometry(d.item);
      const dist = Math.hypot(p.x - g0.cx, p.y - g0.cy);
      applyTransform(d.item, { scale: Math.max(0.02, Math.min(20, t.scale * (dist / d.d0))) });
    } else {
      const g0 = geometry(d.item);
      const a = Math.atan2(p.y - g0.cy, p.x - g0.cx);
      let rotation = t.rotation + ((a - d.a0) * 180) / Math.PI;
      rotation = ((((rotation + 180) % 360) + 360) % 360) - 180;
      if (e.shiftKey) rotation = Math.round(rotation / 15) * 15;
      else if (Math.abs(rotation) < 2) rotation = 0;
      applyTransform(d.item, { rotation: Math.round(rotation * 10) / 10 });
    }
  };

  const onPointerUp = (): void => {
    const d = drag.current;
    drag.current = null;
    setGuides({ x: null, y: null });
    if (d) endGesture({ move: 'Move', scale: 'Scale', rotate: 'Rotate', crop: 'Crop' }[d.kind]);
  };

  /**
   * New crop for dragging one screen edge by (dx, dy) canvas pixels. Keeps the source's on-screen
   * pixel size and the opposite edge fixed, compensating for the fit mode re-fitting the cropped
   * source.
   */
  const cropDrag = (item: VideoItem, edge: Edge, dx: number, dy: number): { crop: Crop; transform: Partial<VideoItem['transform']> } => {
    const t = item.transform;
    const g0 = geometry(item);
    const src = sourceSize(item);
    const c0 = item.crop;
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
        ? t.flipH
          ? 'right'
          : 'left'
        : edge === 'right'
          ? t.flipH
            ? 'left'
            : 'right'
          : edge === 'top'
            ? t.flipV
              ? 'bottom'
              : 'top'
            : t.flipV
              ? 'top'
              : 'bottom';
    const inward = edge === 'left' ? lx : edge === 'right' ? -lx : edge === 'top' ? ly : -ly;
    const horizontal = edge === 'left' || edge === 'right';
    const delta = inward / (k * (horizontal ? src.width : src.height));
    const room = (horizontal ? cw0 : ch0) - MIN_VISIBLE;
    const amount = Math.min(1 - MIN_VISIBLE, Math.max(0, c0[side] + Math.min(room, delta)));
    const crop = { ...c0, [side]: Math.round(amount * 10000) / 10000 };
    const applied = crop[side] - c0[side];

    // Keep the on-screen size: scale so the cropped source still shows k screen px per source px.
    const cw = 1 - crop.left - crop.right;
    const ch = 1 - crop.top - crop.bottom;
    const base = fitSize(box, { width: src.width * cw, height: src.height * ch }, item.fit);
    const scale = base.width > 0 ? (k * src.width * cw) / base.width : t.scale;
    // Keep the opposite edge: move the centre half the cropped amount, along the layer's axes.
    const shift = (applied * k * (horizontal ? src.width : src.height)) / 2;
    const localX = edge === 'left' ? shift : edge === 'right' ? -shift : 0;
    const localY = edge === 'top' ? shift : edge === 'bottom' ? -shift : 0;
    const rc = Math.cos(g0.rotation);
    const rs = Math.sin(g0.rotation);
    const cx = g0.cx + localX * rc - localY * rs;
    const cy = g0.cy + localX * rs + localY * rc;
    return { crop, transform: { scale, x: cx / width, y: cy / height } };
  };

  const corners = g ? layerCorners(g) : null;
  const edgeMids = corners
    ? EDGES.map((edge, i) => ({ edge, x: (corners[i]!.x + corners[(i + 1) % 4]!.x) / 2, y: (corners[i]!.y + corners[(i + 1) % 4]!.y) / 2 }))
    : null;
  const top = g ? { x: g.cx + Math.sin(g.rotation) * (g.height / 2 + 22), y: g.cy - Math.cos(g.rotation) * (g.height / 2 + 22) } : null;
  const edgeTop = corners ? { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 } : null;

  return (
    <div
      ref={rootRef}
      className="absolute inset-0 overflow-hidden"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible">
        {guides.x !== null && <line x1={guides.x} x2={guides.x} y1={0} y2={height} stroke="#f472b6" strokeWidth={1} />}
        {guides.y !== null && <line y1={guides.y} y2={guides.y} x1={0} x2={width} stroke="#f472b6" strokeWidth={1} />}
        {corners && <polygon points={corners.map((c) => `${c.x},${c.y}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth={1.5} />}
        {top && edgeTop && <line x1={edgeTop.x} y1={edgeTop.y} x2={top.x} y2={top.y} stroke="var(--accent)" strokeWidth={1.5} />}
      </svg>
      {corners?.map((c, i) => (
        <div
          key={i}
          data-handle="scale"
          title="Drag to scale"
          className="absolute size-2.5 -translate-1/2 cursor-nwse-resize rounded-sm border-2 border-accent bg-white"
          style={{ left: c.x, top: c.y, cursor: i % 2 === 0 ? 'nwse-resize' : 'nesw-resize' }}
        />
      ))}
      {g &&
        edgeMids?.map((m) => (
          <div
            key={m.edge}
            data-handle={`crop-${m.edge}`}
            title="Drag to crop"
            className={cn(
              'absolute -translate-1/2 rounded-sm border border-accent bg-white',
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
          className="absolute size-3 -translate-1/2 cursor-grab rounded-full border-2 border-accent bg-white"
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

import {
  canvasToPicture,
  cornerPoint,
  deletePoint,
  ellipsePoints,
  evaluateMask,
  flattenOutline,
  insertPoint,
  isSmoothPoint,
  isStraightSegment,
  lassoPoints,
  maskPath,
  nearestOnOutline,
  outlineBounds,
  pictureToCanvas,
  pointInPolygon,
  rectPoints,
  restructureMask,
  roundRectPoints,
  setPointSmooth,
  setPropertyValue,
  transformPoint,
  transformPoints,
  untransformPoint,
  updateItem,
  videoLayerGeometry,
  writeMaskPoints,
  type LayerGeometry,
  type MaskPoint,
  type MaskShape,
  type Point,
  type VideoItem,
} from '@clipper/core';
import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { beginGesture, commitShort, endGesture, previewShortGesture, useEditor } from '../state/editor';
import { createMask, deleteMask, editMask, selectMaskPoint, stopMaskEditing, useMaskUi, armMaskTool } from '../state/masks';
import { usePlayback } from '../state/playback';
import { isTyping } from './common';

/** Screen pixels within which a click counts as on a point or on the outline. */
const NEAR_PX = 8;
const ROUND_RADIUS = 0.22;

type Drag =
  | { kind: 'draw' }
  | { kind: 'lasso' }
  | { kind: 'pen-handle'; index: number }
  | { kind: 'point'; index: number; base: MaskPoint[]; id: string }
  | { kind: 'handle'; index: number; side: 'in' | 'out'; base: MaskPoint[]; id: string; independent: boolean }
  | { kind: 'move'; id: string; start: Point; x0: number; y0: number }
  | { kind: 'scale'; id: string; d0: number; s0: number; centre: Point }
  | { kind: 'rotate'; id: string; a0: number; r0: number; centre: Point };

type Draft =
  | { kind: 'box'; tool: 'rect' | 'roundrect' | 'ellipse'; a: Point; b: Point; shift: boolean; alt: boolean }
  | { kind: 'poly'; tool: 'polygon' | 'pen'; pts: MaskPoint[]; cursor: Point | null }
  | { kind: 'free'; tool: 'lasso'; pts: Point[] };

const HINTS: Record<MaskShape, string> = {
  rect: 'Drag to draw a rectangle. Shift: square. Alt: from the centre. Esc cancels.',
  roundrect: 'Drag to draw a rounded rectangle. Shift: square. Alt: from the centre. Esc cancels.',
  ellipse: 'Drag to draw an ellipse. Shift: circle. Alt: from the centre. Esc cancels.',
  polygon: 'Click the corners. Click the first one or press Enter to close. Backspace removes the last point.',
  pen: 'Click for corners, click and drag for curves. Click the first point or press Enter to close.',
  lasso: 'Press and draw around the area, then let go.',
};

/** The box a drag from a to b makes (picture fractions), with Shift squared up on screen and Alt from the centre. */
function dragBox(a: Point, b: Point, shift: boolean, alt: boolean, aspect: number): { x0: number; y0: number; x1: number; y1: number } {
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  if (shift) {
    const side = Math.max(Math.abs(dx * aspect), Math.abs(dy));
    dx = ((dx < 0 ? -1 : 1) * side) / aspect;
    dy = (dy < 0 ? -1 : 1) * side;
  }
  return alt ? { x0: a.x - dx, y0: a.y - dy, x1: a.x + dx, y1: a.y + dy } : { x0: a.x, y0: a.y, x1: a.x + dx, y1: a.y + dy };
}

function boxPoints(
  tool: 'rect' | 'roundrect' | 'ellipse',
  box: { x0: number; y0: number; x1: number; y1: number },
  aspect: number,
): MaskPoint[] {
  if (tool === 'rect') return rectPoints(box.x0, box.y0, box.x1, box.y1);
  if (tool === 'roundrect') return roundRectPoints(box.x0, box.y0, box.x1, box.y1, ROUND_RADIUS, aspect);
  return ellipsePoints((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, Math.abs(box.x1 - box.x0) / 2, Math.abs(box.y1 - box.y0) / 2);
}

/** SVG path of a closed outline given in picture fractions. */
function pathD(points: readonly MaskPoint[], toCanvas: (p: Point) => Point): string {
  const n = points.length;
  if (n < 2) return '';
  const c0 = toCanvas(points[0]!);
  let d = `M${c0.x},${c0.y}`;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    const e = toCanvas(b);
    if (isStraightSegment(a, b)) d += `L${e.x},${e.y}`;
    else {
      const c1 = toCanvas({ x: a.x + a.outX, y: a.y + a.outY });
      const c2 = toCanvas({ x: b.x + b.inX, y: b.y + b.inY });
      d += `C${c1.x},${c1.y} ${c2.x},${c2.y} ${e.x},${e.y}`;
    }
  }
  return `${d}Z`;
}

/**
 * Mask handles over the preview (SPEC §6.7). With a tool armed, draw: drag a rectangle, rounded
 * rectangle or ellipse; click the corners of a polygon; click (and drag for curves) with the pen; or
 * draw freehand with the lasso. Otherwise edit the selected mask: drag a point or a handle (Alt+click
 * deletes a point, double-click turns it smooth or sharp), double-click the outline to add a point, drag
 * inside to move the mask, drag a corner to scale and the knob to rotate. On an animated property a
 * change sets a keyframe at the playhead, so a mask can follow a subject by hand.
 */
export function MaskOverlay({ item, width, height }: { item: VideoItem; width: number; height: number }) {
  const time = usePlayback((s) => s.time);
  const media = useEditor((s) => s.doc?.project.media);
  const tool = useMaskUi((s) => s.tool);
  const maskId = useMaskUi((s) => s.maskId);
  const point = useMaskUi((s) => s.point);
  const rootRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;

  const box = { width, height };
  const raw = time - item.start;
  const inside = raw >= 0 && raw < item.duration;
  const local = Math.max(0, Math.min(item.duration - 1, raw));
  const asset = media?.find((m) => m.id === item.mediaId);
  const source = { width: asset?.width || 1920, height: asset?.height || 1080 };
  const g: LayerGeometry = videoLayerGeometry(item, local, box, source);
  const aspect = g.width / Math.max(1, g.height);
  const toCanvas = (p: Point): Point => pictureToCanvas(g, p);
  const toPic = (p: Point): Point => canvasToPicture(g, p);

  const shown = item.masks.map((mask) => {
    const ev = evaluateMask(item, mask, local);
    return { mask, ev, pts: transformPoints(ev.base, ev.xform, aspect) };
  });
  const sel = shown.find((x) => x.mask.id === maskId) ?? null;

  const pointer = (e: { clientX: number; clientY: number }): Point => {
    const r = rootRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /** Runs an edit of the clip as part of the current drag. */
  const preview = (fn: (it: VideoItem) => VideoItem): void => previewShortGesture((s) => updateItem<VideoItem>(s, item.id, fn));

  // ---- drawing

  const finishDraft = (): void => {
    const d = draftRef.current;
    setDraft(null);
    drag.current = null;
    if (!d) return;
    if (d.kind === 'box') {
      const b = dragBox(d.a, d.b, d.shift, d.alt, aspect);
      if (Math.abs(b.x1 - b.x0) * aspect < 0.02 || Math.abs(b.y1 - b.y0) < 0.02) return;
      createMask(item.id, d.tool, boxPoints(d.tool, b, aspect));
    } else if (d.kind === 'free') {
      if (d.pts.length >= 4) createMask(item.id, 'lasso', lassoPoints(d.pts, aspect));
    } else {
      // Two clicks of a double-click land on the same spot: keep one.
      const pts = d.pts.filter((p, i) => i === 0 || Math.hypot((p.x - d.pts[i - 1]!.x) * aspect, p.y - d.pts[i - 1]!.y) > 0.004);
      if (pts.length >= 3) createMask(item.id, d.tool, pts);
    }
  };

  // ---- editing

  const baseOf = (id: string): MaskPoint[] =>
    evaluateMask(
      item,
      item.masks.find((m) => m.id === id)!,
      local,
    ).base;

  const setPointsNow = (id: string, points: MaskPoint[]): void => preview((it) => writeMaskPoints(it, id, local, points));

  const deletePointAt = (index: number): void => {
    if (!sel) return;
    commitShort('Delete point', (s) =>
      updateItem<VideoItem>(s, item.id, (it) => restructureMask(it, sel.mask.id, local, (m) => deletePoint(m, index))),
    );
    selectMaskPoint(null);
  };

  const toggleSmooth = (index: number): void => {
    if (!sel) return;
    const flat = { ...sel.mask, points: sel.ev.base };
    const next = setPointSmooth(flat, index, !isSmoothPoint(sel.ev.base[index]!), aspect);
    commitShort('Smooth point', (s) => updateItem<VideoItem>(s, item.id, (it) => writeMaskPoints(it, sel.mask.id, local, next.points)));
  };

  const addPointAt = (pic: Point): boolean => {
    if (!sel) return false;
    const hit = nearestOnOutline(sel.pts, pic, aspect);
    if (!hit || hit.distance * g.height > NEAR_PX) return false;
    // The segment and parameter are the same before and after the transform, so insert in the stored outline.
    const base = sel.ev.base;
    const target = { ...sel.mask, points: base };
    let index = -1;
    commitShort('Add point', (s) =>
      updateItem<VideoItem>(s, item.id, (it) =>
        restructureMask(it, sel.mask.id, local, () => {
          const r = insertPoint(target, hit.segment, hit.t);
          index = r.index;
          return r.index >= 0 ? r.mask : null;
        }),
      ),
    );
    if (index >= 0) selectMaskPoint(index);
    return true;
  };

  const onPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0 || !inside) return;
    if ((e.target as HTMLElement).closest('[data-ui]')) return;
    const p = pointer(e);
    const pic = toPic(p);
    const capture = (): void => (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    if (tool) {
      capture();
      e.preventDefault();
      if (tool === 'polygon' || tool === 'pen') {
        const cd = draftRef.current;
        const d = cd && cd.kind === 'poly' && cd.tool === tool ? cd : null;
        if (d && d.pts.length >= 3) {
          const first = toCanvas(d.pts[0]!);
          if (Math.hypot(first.x - p.x, first.y - p.y) <= NEAR_PX + 2) return finishDraft();
        }
        const pts = [...(d?.pts ?? []), cornerPoint(pic.x, pic.y)];
        setDraft({ kind: 'poly', tool, pts, cursor: pic });
        drag.current = tool === 'pen' ? { kind: 'pen-handle', index: pts.length - 1 } : null;
      } else if (tool === 'lasso') {
        setDraft({ kind: 'free', tool, pts: [pic] });
        drag.current = { kind: 'lasso' };
      } else {
        setDraft({ kind: 'box', tool, a: pic, b: pic, shift: e.shiftKey, alt: e.altKey });
        drag.current = { kind: 'draw' };
      }
      return;
    }

    const handle = (e.target as HTMLElement).dataset.handle;
    if (sel && handle) {
      const id = sel.mask.id;
      capture();
      e.preventDefault();
      if (handle.startsWith('point:')) {
        const index = Number(handle.slice(6));
        if (e.altKey) {
          drag.current = null;
          return deletePointAt(index);
        }
        selectMaskPoint(index);
        if (e.detail >= 2) {
          drag.current = null;
          return toggleSmooth(index);
        }
        beginGesture();
        drag.current = { kind: 'point', index, base: baseOf(id), id };
      } else if (handle.startsWith('hin:') || handle.startsWith('hout:')) {
        beginGesture();
        const [side, i] = handle.split(':');
        drag.current = {
          kind: 'handle',
          index: Number(i),
          side: side === 'hin' ? 'in' : 'out',
          base: baseOf(id),
          id,
          independent: e.altKey,
        };
      } else {
        const centre = toCanvas({ x: sel.ev.xform.anchorX + sel.ev.xform.x, y: sel.ev.xform.anchorY + sel.ev.xform.y });
        beginGesture();
        if (handle === 'scale')
          drag.current = { kind: 'scale', id, centre, d0: Math.max(1, Math.hypot(p.x - centre.x, p.y - centre.y)), s0: sel.ev.xform.scale };
        else drag.current = { kind: 'rotate', id, centre, a0: Math.atan2(p.y - centre.y, p.x - centre.x), r0: sel.ev.xform.rotation };
      }
      return;
    }

    // Double-click on the outline adds a point.
    if (sel && e.detail >= 2 && addPointAt(pic)) {
      e.preventDefault();
      return;
    }
    // Inside the selected mask: move it.
    if (sel && pointInPolygon(flattenOutline(sel.pts), pic)) {
      capture();
      e.preventDefault();
      beginGesture();
      selectMaskPoint(null);
      drag.current = { kind: 'move', id: sel.mask.id, start: pic, x0: sel.ev.xform.x, y0: sel.ev.xform.y };
      return;
    }
    // Another mask under the pointer, or nothing: pick it, or leave mask editing.
    const hit = [...shown].reverse().find((x) => pointInPolygon(flattenOutline(x.pts), pic));
    if (hit) editMask(hit.mask.id);
    else stopMaskEditing();
  };

  const onPointerMove = (e: React.PointerEvent): void => {
    const p = pointer(e);
    const pic = toPic(p);
    const d = drag.current;
    const cur = draftRef.current;
    if (!d) {
      if (cur && cur.kind === 'poly') setDraft({ ...cur, cursor: pic });
      return;
    }
    if (d.kind === 'draw' && cur?.kind === 'box') setDraft({ ...cur, b: pic, shift: e.shiftKey, alt: e.altKey });
    else if (d.kind === 'lasso' && cur?.kind === 'free') {
      const last = cur.pts[cur.pts.length - 1]!;
      if (Math.hypot((pic.x - last.x) * aspect * g.height, (pic.y - last.y) * g.height) >= 2) setDraft({ ...cur, pts: [...cur.pts, pic] });
    } else if (d.kind === 'pen-handle' && cur?.kind === 'poly') {
      const pts = [...cur.pts];
      const base = pts[d.index]!;
      const ox = pic.x - base.x;
      const oy = pic.y - base.y;
      if (Math.hypot(ox * aspect * g.height, oy * g.height) >= 3) {
        pts[d.index] = { ...base, outX: ox, outY: oy, inX: -ox, inY: -oy };
        setDraft({ ...cur, pts });
      }
    } else if (d.kind === 'point') {
      const ev = evaluateMask(
        item,
        item.masks.find((m) => m.id === d.id)!,
        local,
      );
      const q = untransformPoint(pic, ev.xform, aspect);
      setPointsNow(
        d.id,
        d.base.map((b, i) => (i === d.index ? { ...b, x: q.x, y: q.y } : b)),
      );
    } else if (d.kind === 'handle') {
      const ev = evaluateMask(
        item,
        item.masks.find((m) => m.id === d.id)!,
        local,
      );
      const anchor = d.base[d.index]!;
      const q = untransformPoint(pic, ev.xform, aspect);
      const off = { x: q.x - anchor.x, y: q.y - anchor.y };
      const next = d.base.map((b, i) => {
        if (i !== d.index) return b;
        if (d.side === 'out')
          return d.independent || !isSmoothPoint(b)
            ? { ...b, outX: off.x, outY: off.y }
            : { ...b, outX: off.x, outY: off.y, inX: -off.x, inY: -off.y };
        return d.independent || !isSmoothPoint(b)
          ? { ...b, inX: off.x, inY: off.y }
          : { ...b, inX: off.x, inY: off.y, outX: -off.x, outY: -off.y };
      });
      setPointsNow(d.id, next);
    } else if (d.kind === 'move') {
      const x = d.x0 + (pic.x - d.start.x);
      const y = d.y0 + (pic.y - d.start.y);
      preview((it) => setPropertyValue(setPropertyValue(it, maskPath(d.id, 'x'), local, x), maskPath(d.id, 'y'), local, y));
    } else if (d.kind === 'scale') {
      const s = Math.max(0.05, Math.min(20, d.s0 * (Math.hypot(p.x - d.centre.x, p.y - d.centre.y) / d.d0)));
      preview((it) => setPropertyValue(it, maskPath(d.id, 'scale'), local, Math.round(s * 1000) / 1000));
    } else if (d.kind === 'rotate') {
      let delta = ((Math.atan2(p.y - d.centre.y, p.x - d.centre.x) - d.a0) * 180) / Math.PI;
      if (g.flipH !== g.flipV) delta = -delta;
      let r = d.r0 + delta;
      r = ((((r + 180) % 360) + 360) % 360) - 180;
      if (e.shiftKey) r = Math.round(r / 15) * 15;
      preview((it) => setPropertyValue(it, maskPath(d.id, 'rotation'), local, Math.round(r * 10) / 10));
    }
  };

  const onPointerUp = (): void => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'draw' || d.kind === 'lasso') return finishDraft();
    drag.current = null;
    if (d.kind === 'pen-handle') return;
    endGesture({ point: 'Move point', handle: 'Move handle', move: 'Move mask', scale: 'Scale mask', rotate: 'Rotate mask' }[d.kind]);
  };

  // Keys while masks are being edited: they must not reach the timeline shortcuts (Delete would remove the clip).
  const latest = useRef({ finishDraft, deletePointAt, item });
  latest.current = { finishDraft, deletePointAt, item };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey) return;
      const ui = useMaskUi.getState();
      const d = draftRef.current;
      const { finishDraft: finish, deletePointAt: delPoint, item: it } = latest.current;
      let handled = true;
      if (e.key === 'Escape') {
        if (d) {
          setDraft(null);
          drag.current = null;
        } else if (ui.tool) armMaskTool(null);
        else if (ui.point !== null) selectMaskPoint(null);
        else stopMaskEditing();
      } else if (e.key === 'Enter') {
        if (d) finish();
        else handled = false;
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (d?.kind === 'poly') setDraft(d.pts.length > 1 ? { ...d, pts: d.pts.slice(0, -1) } : null);
        else if (d) setDraft(null);
        else if (ui.point !== null) delPoint(ui.point);
        else if (ui.maskId) deleteMask(it.id, ui.maskId);
        else handled = false;
      } else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // A draft belongs to the tool that started it.
  useEffect(() => {
    if (draftRef.current && draftRef.current.tool !== tool) setDraft(null);
  }, [tool]);

  // ---- picture

  const stroke = 'var(--accent)';
  let draftPath = '';
  if (draft?.kind === 'box')
    draftPath = pathD(boxPoints(draft.tool, dragBox(draft.a, draft.b, draft.shift, draft.alt, aspect), aspect), toCanvas);
  else if (draft?.kind === 'free') draftPath = `M${draft.pts.map((q) => `${toCanvas(q).x},${toCanvas(q).y}`).join('L')}`;
  else if (draft?.kind === 'poly')
    draftPath =
      pathD(draft.pts, toCanvas).replace(/Z$/, '') + (draft.cursor ? `L${toCanvas(draft.cursor).x},${toCanvas(draft.cursor).y}` : '');

  // Box around the selected mask (turned with it): corners scale, the knob rotates.
  let frame: { corners: Point[]; knob: Point; edge: Point; anchor: Point } | null = null;
  if (sel && !tool) {
    const b = outlineBounds(flattenOutline(sel.ev.base));
    const corners = [
      { x: b.x0, y: b.y0 },
      { x: b.x1, y: b.y0 },
      { x: b.x1, y: b.y1 },
      { x: b.x0, y: b.y1 },
    ].map((c) => toCanvas(transformPoint(c, sel.ev.xform, aspect)));
    const edge = { x: (corners[0]!.x + corners[1]!.x) / 2, y: (corners[0]!.y + corners[1]!.y) / 2 };
    const centre = { x: (corners[0]!.x + corners[2]!.x) / 2, y: (corners[0]!.y + corners[2]!.y) / 2 };
    const len = Math.hypot(edge.x - centre.x, edge.y - centre.y) || 1;
    const knob = { x: edge.x + ((edge.x - centre.x) / len) * 22, y: edge.y + ((edge.y - centre.y) / len) * 22 };
    const anchor = toCanvas({ x: sel.ev.xform.anchorX + sel.ev.xform.x, y: sel.ev.xform.anchorY + sel.ev.xform.y });
    frame = { corners, knob, edge, anchor };
  }
  const selPoint = sel && point !== null ? sel.pts[point] : null;

  return (
    <div
      ref={rootRef}
      data-mask-overlay
      className="absolute inset-0 overflow-hidden"
      style={{ cursor: tool ? 'crosshair' : undefined, pointerEvents: inside ? 'auto' : 'none', touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible">
        {shown.map(({ mask, pts }) => {
          const selected = mask.id === maskId;
          return (
            <path
              key={mask.id}
              d={pathD(pts, toCanvas)}
              fill={selected ? 'var(--accent)' : 'none'}
              fillOpacity={selected ? 0.12 : 0}
              stroke={selected ? stroke : 'rgba(255,255,255,0.75)'}
              strokeWidth={selected ? 1.5 : 1}
              strokeDasharray={selected ? undefined : '4 3'}
              opacity={mask.enabled ? 1 : 0.35}
            />
          );
        })}
        {selPoint && sel && point !== null && (
          <>
            {(
              [
                ['in', selPoint.inX, selPoint.inY],
                ['out', selPoint.outX, selPoint.outY],
              ] as const
            ).map(([side, hx, hy]) =>
              hx || hy ? (
                <line
                  key={side}
                  x1={toCanvas(selPoint).x}
                  y1={toCanvas(selPoint).y}
                  x2={toCanvas({ x: selPoint.x + hx, y: selPoint.y + hy }).x}
                  y2={toCanvas({ x: selPoint.x + hx, y: selPoint.y + hy }).y}
                  stroke={stroke}
                  strokeWidth={1}
                />
              ) : null,
            )}
          </>
        )}
        {frame && (
          <>
            <polygon
              points={frame.corners.map((c) => `${c.x},${c.y}`).join(' ')}
              fill="none"
              stroke={stroke}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <line x1={frame.edge.x} y1={frame.edge.y} x2={frame.knob.x} y2={frame.knob.y} stroke={stroke} strokeWidth={1} />
            <path
              d={`M${frame.anchor.x - 5},${frame.anchor.y}H${frame.anchor.x + 5}M${frame.anchor.x},${frame.anchor.y - 5}V${frame.anchor.y + 5}`}
              stroke={stroke}
              strokeWidth={1.5}
            />
          </>
        )}
        {draft && (
          <path d={draftPath} fill={draft.kind === 'box' ? 'var(--accent)' : 'none'} fillOpacity={0.15} stroke={stroke} strokeWidth={1.5} />
        )}
        {draft?.kind === 'poly' &&
          draft.pts.map((q, i) => {
            const c = toCanvas(q);
            return <rect key={i} x={c.x - 3.5} y={c.y - 3.5} width={7} height={7} fill={i === 0 ? stroke : 'white'} stroke={stroke} />;
          })}
      </svg>

      {!tool &&
        sel &&
        sel.pts.map((q, i) => {
          const c = toCanvas(q);
          const selected = i === point;
          return (
            <div
              key={i}
              data-handle={`point:${i}`}
              title="Drag to move. Double-click: smooth or sharp. Alt+click: delete"
              className="absolute size-2.5 -translate-1/2 cursor-move border-2 border-accent"
              style={{ left: c.x, top: c.y, background: selected ? 'var(--accent)' : 'white', borderRadius: isSmoothPoint(q) ? '50%' : 2 }}
            />
          );
        })}
      {!tool &&
        selPoint &&
        (
          [
            ['hin', selPoint.inX, selPoint.inY],
            ['hout', selPoint.outX, selPoint.outY],
          ] as const
        ).map(([kind, hx, hy]) =>
          hx || hy ? (
            <div
              key={kind}
              data-handle={`${kind}:${point}`}
              title="Drag to bend the curve. Alt: move one side only"
              className="absolute size-2 -translate-1/2 cursor-pointer rounded-full border-2 border-accent bg-white"
              style={{
                left: toCanvas({ x: selPoint.x + hx, y: selPoint.y + hy }).x,
                top: toCanvas({ x: selPoint.x + hx, y: selPoint.y + hy }).y,
              }}
            />
          ) : null,
        )}
      {frame?.corners.map((c, i) => (
        <div
          key={i}
          data-handle="scale"
          title="Drag to scale the mask"
          className="absolute size-2.5 -translate-1/2 rounded-sm border-2 border-accent bg-white"
          style={{ left: c.x, top: c.y, cursor: i % 2 === 0 ? 'nwse-resize' : 'nesw-resize' }}
        />
      ))}
      {frame && (
        <div
          data-handle="rotate"
          title="Drag to rotate the mask (Shift: 15° steps)"
          className="absolute size-3 -translate-1/2 cursor-grab rounded-full border-2 border-accent bg-white"
          style={{ left: frame.knob.x, top: frame.knob.y }}
        />
      )}

      <div data-ui className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-1.5">
        <p className="rounded bg-black/70 px-1.5 py-1 text-[10px] leading-snug text-white/90">
          {!inside
            ? 'Move the playhead over the clip to edit its masks.'
            : tool
              ? HINTS[tool]
              : sel
                ? 'Drag inside to move, corners to scale, the knob to rotate. Double-click the outline to add a point. Esc to finish.'
                : 'Click a mask to edit it. Esc to finish.'}
        </p>
        <button
          type="button"
          className="pointer-events-auto flex h-6 shrink-0 items-center gap-1 rounded bg-accent px-2 text-[11px] font-medium text-white"
          onClick={() => (draft ? finishDraft() : stopMaskEditing())}
        >
          <Check size={12} />
          Done
        </button>
      </div>
    </div>
  );
}

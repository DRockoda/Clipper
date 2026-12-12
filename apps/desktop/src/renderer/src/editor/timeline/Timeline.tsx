import { TransportBar } from '../TransportBar';
import {
  addTrackOfKind,
  addTransition,
  defaultParams,
  expandLinked,
  findItem,
  frameDurationMicros,
  insertClip,
  itemEnd,
  itemsInBox,
  moveItems,
  nearestCut,
  rippleTrim,
  rollEdit,
  shortDuration,
  snapDelta,
  snapTargets,
  splitAt,
  tracksOfKind,
  transitionDef,
  transitionSpans,
  trimItem,
  shortRange,
  withRange,
  updateMarker,
  updateTransition,
  type Short,
  type SnapTarget,
  type TrackTarget,
  type Track,
  type Transition,
} from '@clipper/core';
import { cn, IconButton, Menu, MenuContent, MenuItem, MenuTrigger, Panel, Tooltip } from '@clipper/ui';
import {
  ArrowLeftToLine,
  Columns2,
  Ellipsis,
  Eye,
  EyeOff,
  Link2,
  Lock,
  Magnet,
  MousePointer2,
  Scissors,
  SquareSplitHorizontal,
  Plus,
  Trash2,
  UnfoldHorizontal,
  Unlock,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  activeShort,
  beginGesture,
  cancelGesture,
  addEffectTo,
  applyLook,
  addSoundEffect,
  applySoundFilter,
  applyEffectPresetTo,
  closeAllGaps,
  commitShort,
  deleteSelection,
  endGesture,
  mediaDurationLookup,
  previewShortGesture,
  select,
  selectMarker,
  setMode,
  sourceSelection,
  notify,
  splitAtTime,
  toggleLinkSelection,
  updateShort,
  useEditor,
  addShortToTimeline,
} from '../../state/editor';
import { setPosition, shortTime, usePlayback } from '../../state/playback';
import { MarkerEditor } from './MarkerEditor';
import { useRowHeights } from './row-heights';
import {
  EFFECT_DRAG_TYPE,
  EFFECT_PRESET_DRAG_TYPE,
  ADD_DRAG_TYPE,
  FILTER_DRAG_TYPE,
  SHORT_DRAG_TYPE,
  takeAddDrop,
  SOUND_EFFECT_DRAG_TYPE,
  SOUND_FILTER_DRAG_TYPE,
  TRANSITION_DRAG_TYPE,
} from '../drag-types';
import { useContent } from '../../state/content';
import { usePresets } from '../../state/presets';
import { MEDIA_DRAG_TYPE, MEDIA_HAS_PICTURE_TYPE, MEDIA_HAS_SOUND_TYPE } from '../MediaPanel';
import { openContextMenu } from '../ContextMenu';
import { addTrack, clipMenu, laneMenu, trackMenu } from './menus';
import { popOutMaskArea, useMaskUi } from '../../state/masks';
import { rulerLabel, rulerTicks } from './ruler';
import { TimelineScrollbar } from './TimelineScrollbar';
import { LiveTimecode, LivePlayheadFlag, LivePlayheadLine, timeNow } from './LiveTime';
import { ShortAnchors, type AnchorDrag, type AnchorEdge } from './RulerHandles';
import { CLIP_COLORS, CLIP_INKS, TimelineItemView } from './TimelineItem';
import { DrawTools } from './DrawTools';

const HEADER_W = 112;
const RULER_H = 40;
const VIDEO_LANE_H = 56;
const AUDIO_LANE_H = 44;
/** The empty row at the bottom that holds the "+". */
const ADD_ROW_H = 30;
/** Distance from a clip edge (px) that grabs the edge for trimming. */
const EDGE_PX = 6;
/** Distance from a transition's edge (px) that grabs it to change its length. */
const TRANSITION_EDGE_PX = 5;
/** A transition dropped this close (px) to a cut lands on it. */
const DROP_CUT_PX = 40;

/** Snap distance in screen pixels. */
const SNAP_PX = 8;
export const MIN_PX_PER_SEC = 0.5;
export const MAX_PX_PER_SEC = 600;

interface Lane {
  track: Track;
  /** Index into short.tracks. */
  index: number;
  /** Position among tracks of its kind (V1 = 0, A1 = 0). */
  laneOfKind: number;
  top: number;
  height: number;
  /**
   * An empty row shown while media is dragged over the timeline: `layer` is the one at the top that takes the drop, `sound` shows
   * where its sound will go while the pointer is on it.
   */
  ghost?: 'layer' | 'sound';
}

/** What the dragged media holds. */
type DraggedMedia = 'both' | 'picture' | 'sound';

/** Stand-ins for the empty rows (nothing in them, never saved). */
const ghostTrack = (kind: Track['kind']): Track => ({
  id: `ghost-${kind}`,
  kind,
  name: '+',
  locked: false,
  muted: false,
  hidden: false,
  items: [],
  transitions: [],
});

type Drag =
  | {
      kind: 'move';
      ids: string[];
      x0: number;
      grabKind: Track['kind'];
      lane0: number;
      edges: number[];
      targets: SnapTarget[];
      /** The rows as they were when the grab began: rows come and go while a clip is carried, but this stays. */
      rows: Array<{ kind: Track['kind']; laneOfKind: number; top: number; bottom: number }>;
    }
  | {
      kind: 'trim';
      id: string;
      edge: 'start' | 'end';
      x0: number;
      edgeTime: number;
      targets: SnapTarget[];
      solo: boolean;
      /** trim: this clip only; ripple: later clips follow; roll: the cut moves between two clips. */
      mode: 'trim' | 'ripple' | 'roll';
      /** Roll: the clips left and right of the cut. */
      pair?: [string, string];
    }
  | { kind: 'transition'; id: string; cut: number; alignment: Transition['alignment']; side: 'start' | 'end' }
  | { kind: 'marker'; id: string; x0: number; time0: number; moved: boolean }
  | { kind: 'box'; x0: number; y0: number; x1: number; y1: number; additive: boolean; base: string[] }
  | { kind: 'scrub'; offset: number };

/** Viewport width of the last mounted timeline, for "zoom to fit" from the keyboard. */
let lastViewportWidth = 800;
/** Each short keeps its own zoom while the app runs. */
const zoomByShort = new Map<string, number>();

export function zoomToFit(): void {
  const short = activeShort();
  if (!short) return;
  const seconds = Math.max(5, shortDuration(short) / 1e6);
  useEditor.setState({ pxPerSec: clampZoom((lastViewportWidth - 40) / seconds) });
}

export function zoomBy(factor: number): void {
  useEditor.setState((s) => ({ pxPerSec: clampZoom(s.pxPerSec * factor) }));
}

/** Rounds a time offset to whole frames, so clips that sit on the frame grid stay on it. */
/** Snaps to whole frames, in whole microseconds (a 30 fps frame is 33333.3 µs; times are integers). */
function snapFrameDelta(delta: number, frame: number): number {
  return Math.round(Math.round(delta / frame) * frame);
}

function clampZoom(px: number): number {
  return Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, px));
}

/** The transport row (undo, playback, source marks) above the timeline itself. */
export function Timeline() {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <TransportBar />
      <TimelinePanel />
    </div>
  );
}

function TimelinePanel() {
  const short = useEditor((s) => activeShort(s));
  if (!short) {
    return (
      <Panel title="Timeline" className="flex-1">
        <div className="flex flex-1 items-center justify-center text-xs text-muted">No short selected.</div>
      </Panel>
    );
  }
  return <TimelineBody short={short} />;
}

function TimelineBody({ short }: { short: Short }) {
  const pxPerSec = useEditor((s) => s.pxPerSec);
  const selection = useEditor((s) => s.selection);
  const revealItemId = useEditor((s) => s.revealItemId);
  const tool = useEditor((s) => s.tool);
  const snapping = useEditor((s) => s.snapping);
  const insertMode = useEditor((s) => s.insertMode);
  const media = useEditor((s) => s.doc?.project.media);
  const runtime = useEditor((s) => s.media);
  const key = `short:${short.id}`;
  // The playhead's time is read when it is needed (in handlers) or by the small pieces that follow it, so playing does
  // not draw the whole timeline again for every frame.
  const playing = usePlayback((s) => s.playing && s.contextKey === key);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const pendingScroll = useRef<number | null>(null);
  const [view, setView] = useState({ left: 0, width: 800 });
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [razorX, setRazorX] = useState<number | null>(null);
  const [dropX, setDropX] = useState<number | null>(null);
  const [dropCut, setDropCut] = useState<{ trackIndex: number; time: number } | null>(null);
  const [editingMarker, setEditingMarker] = useState<string | null>(null);
  const [dropClip, setDropClip] = useState<string | null>(null);
  /** Media being dragged over the timeline: a row at the top takes it as a new layer. */
  const [mediaDrag, setMediaDrag] = useState<DraggedMedia | null>(null);
  const [overGhost, setOverGhost] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [anchorDrag, setAnchorDrag] = useState<AnchorDrag | null>(null);
  const selectedMarkerId = useEditor((s) => s.selectedMarkerId);
  // A drag that ends anywhere (dropped elsewhere, cancelled with Escape) takes the empty rows away.
  useEffect(() => {
    const stop = (): void => {
      setMediaDrag(null);
      setOverGhost(false);
    };
    window.addEventListener('dragend', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragend', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  const fps = short.canvas.fps;
  const frame = frameDurationMicros(fps);
  const duration = shortDuration(short);
  const contentWidth = Math.max(view.width - HEADER_W, ((duration / 1e6 + 30) * pxPerSec) | 0);
  const selected = useMemo(() => new Set(selection), [selection]);
  const mediaById = useMemo(() => new Map((media ?? []).map((m) => [m.id, m])), [media]);
  const spans = useMemo(() => transitionSpans(short), [short]);

  const rowHeights = useRowHeights((s) => s.heights);
  const lanes = useMemo<Lane[]>(() => {
    const out: Lane[] = [];
    let top = 0;
    const video = tracksOfKind(short, 'video');
    // One empty row takes the drop: on top for media with a picture, at the bottom for sound alone. The app sorts the rest out.
    if (mediaDrag && mediaDrag !== 'sound') {
      out.push({ track: ghostTrack('video'), index: -1, laneOfKind: video.length, top, height: VIDEO_LANE_H, ghost: 'layer' });
      top += VIDEO_LANE_H;
    }
    for (let i = video.length - 1; i >= 0; i--) {
      const height = rowHeights[video[i]!.track.id] ?? VIDEO_LANE_H;
      out.push({ track: video[i]!.track, index: video[i]!.index, laneOfKind: i, top, height });
      top += height;
    }
    tracksOfKind(short, 'audio').forEach(({ track, index }, i) => {
      const height = rowHeights[track.id] ?? AUDIO_LANE_H;
      out.push({ track, index, laneOfKind: i, top, height });
      top += height;
    });
    if (mediaDrag === 'sound') {
      const audioCount = tracksOfKind(short, 'audio').length;
      out.push({ track: ghostTrack('audio'), index: -1, laneOfKind: audioCount, top, height: AUDIO_LANE_H, ghost: 'sound' });
    }
    return out;
  }, [short, mediaDrag, rowHeights]);
  const lanesHeight = lanes.reduce((h, l) => h + l.height, 0);

  // A short fits its length the first time it's shown with content; after that it keeps its zoom.
  const hasContent = short.tracks.some((t) => t.items.length > 0);
  useEffect(() => {
    const saved = zoomByShort.get(short.id);
    if (saved !== undefined) useEditor.setState({ pxPerSec: saved });
    else if (hasContent) requestAnimationFrame(zoomToFit);
  }, [short.id, hasContent]);
  useEffect(() => {
    if (hasContent) zoomByShort.set(short.id, pxPerSec);
  }, [short.id, pxPerSec, hasContent]);

  // Another short starts at its beginning, not where the last one was scrolled to.
  useLayoutEffect(() => {
    if (scrollerRef.current) scrollerRef.current.scrollLeft = 0;
  }, [short.id]);

  // Track scroll position / viewport for culling, auto-scroll and zoom anchoring.
  useEffect(() => {
    const el = scrollerRef.current!;
    let raf = 0;
    const update = (): void => {
      raf = 0;
      lastViewportWidth = el.clientWidth - HEADER_W;
      setView((v) => (v.left === el.scrollLeft && v.width === el.clientWidth ? v : { left: el.scrollLeft, width: el.clientWidth }));
    };
    const onScroll = (): void => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(onScroll);
    observer.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    update();
    // Ctrl+wheel zooms around the pointer.
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = useEditor.getState().pxPerSec;
      const pointerX = e.clientX - rect.left - HEADER_W;
      const t = (el.scrollLeft + pointerX) / px;
      const next = clampZoom(px * (e.deltaY < 0 ? 1.2 : 1 / 1.2));
      pendingScroll.current = Math.max(0, t * next - pointerX);
      useEditor.setState({ pxPerSec: next });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  useLayoutEffect(() => {
    if (pendingScroll.current === null) return;
    scrollerRef.current!.scrollLeft = pendingScroll.current;
    pendingScroll.current = null;
  }, [pxPerSec]);

  // A clip that is selected, or one just added from the Music tab, is brought into view, so a new audio lane under a
  // tall stack of tracks doesn't look like nothing happened.
  useEffect(() => {
    const el = scrollerRef.current;
    const id = revealItemId ?? selection[0];
    // A reveal is used once, so a later selection isn't overridden by it.
    if (revealItemId) useEditor.setState({ revealItemId: null });
    if (!el || !id || drag.current?.kind === 'box') return;
    const lane = lanes.find((l) => l.track.items.some((it) => it.id === id));
    if (!lane) return;
    const top = RULER_H + lane.top;
    const bottom = top + lane.height;
    // The ruler stays pinned at the top, so the lanes are seen between its bottom edge and the panel's.
    if (top < el.scrollTop + RULER_H) el.scrollTop = Math.max(0, top - RULER_H);
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new selection moves the view
  }, [selection, revealItemId]);

  // Keep the playhead in view while playing.
  useEffect(() => {
    if (!playing) return;
    const follow = (): void => {
      const el = scrollerRef.current;
      if (!el) return;
      const x = (timeNow(key) / 1e6) * pxPerSec;
      const visible = el.clientWidth - HEADER_W;
      if (x < el.scrollLeft || x > el.scrollLeft + visible - 30) el.scrollLeft = Math.max(0, x - 30);
    };
    follow();
    return usePlayback.subscribe(follow);
  }, [key, playing, pxPerSec]);

  // ---------------------------------------------------------------- geometry helpers

  const toContent = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const el = scrollerRef.current!;
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left + el.scrollLeft - HEADER_W, y: e.clientY - r.top + el.scrollTop - RULER_H };
  };
  const timeAt = (x: number): number => Math.max(0, Math.round((x / pxPerSec) * 1e6));
  /** Signed time distance between two pointer positions. */
  const dtime = (from: number, to: number): number => Math.round(((to - from) / pxPerSec) * 1e6);
  const laneAt = (y: number): Lane | undefined =>
    lanes.find((l) => y >= l.top && y < l.top + l.height) ?? (y < 0 ? lanes[0] : lanes[lanes.length - 1]);
  const snapThreshold = (SNAP_PX / pxPerSec) * 1e6;
  const snapFrame = (t: number): number => Math.round(Math.round(t / frame) * frame);

  const hitItem = (target: EventTarget, x: number): { id: string; edge: 'start' | 'end' | null } | null => {
    const el = (target as HTMLElement).closest<HTMLElement>('[data-item-id]');
    const id = el?.dataset.itemId;
    if (!id) return null;
    const ref = findItem(short, id);
    if (!ref) return null;
    const left = (ref.item.start / 1e6) * pxPerSec;
    const right = (itemEnd(ref.item) / 1e6) * pxPerSec;
    const edgePx = Math.min(EDGE_PX, (right - left) / 3);
    const edge = x - left <= edgePx ? 'start' : right - x <= edgePx ? 'end' : null;
    return { id, edge };
  };

  /** The clip touching `id` at one of its edges (for rolling edits). */
  const neighborAt = (id: string, edge: 'start' | 'end'): string | null => {
    const ref = findItem(short, id);
    if (!ref) return null;
    const at = edge === 'start' ? ref.item.start : itemEnd(ref.item);
    const other = ref.track.items.find((i) => i.id !== id && (edge === 'start' ? itemEnd(i) === at : i.start === at));
    return other?.id ?? null;
  };

  const hitTransition = (target: EventTarget, x: number): { id: string; side: 'start' | 'end' | null } | null => {
    const el = (target as HTMLElement).closest<HTMLElement>('[data-transition-id]');
    const id = el?.dataset.transitionId;
    const span = id ? spans.find((sp) => sp.transition.id === id) : undefined;
    if (!span) return null;
    const left = (span.start / 1e6) * pxPerSec;
    const right = (span.end / 1e6) * pxPerSec;
    const edge = span.transition.edge;
    // On the free start or end of a clip only the inner side is pulled; the outer side stays the clip's own edge, for trimming.
    if (edge === 'in' && x - left <= EDGE_PX) return null;
    if (edge === 'out' && right - x <= EDGE_PX) return null;
    const side =
      edge === 'in'
        ? right - x <= TRANSITION_EDGE_PX
          ? 'end'
          : null
        : edge === 'out'
          ? x - left <= TRANSITION_EDGE_PX
            ? 'start'
            : null
          : x - left <= TRANSITION_EDGE_PX
            ? 'start'
            : right - x <= TRANSITION_EDGE_PX
              ? 'end'
              : null;
    return { id: span.transition.id, side };
  };

  // ---------------------------------------------------------------- pointer handling

  const onLanesPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return;
    setMode('timeline');
    const p = toContent(e);
    const tr = hitTransition(e.target, p.x);
    if (tr) {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      const span = spans.find((sp) => sp.transition.id === tr.id)!;
      if (e.shiftKey || e.ctrlKey) select([tr.id], { additive: true, linked: false });
      else if (!selected.has(tr.id)) select([tr.id], { linked: false });
      if (tr.side && !span.track.locked) {
        beginGesture();
        drag.current = { kind: 'transition', id: tr.id, cut: span.cut, alignment: span.transition.alignment, side: tr.side };
      }
      return;
    }
    const hit = hitItem(e.target, p.x);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    if (hit && tool === 'razor') {
      const ref = findItem(short, hit.id)!;
      let t = snapFrame(timeAt(p.x));
      const playhead = timeNow(key);
      if (snapping && Math.abs(t - playhead) < snapThreshold) t = playhead;
      if (t > ref.item.start && t < itemEnd(ref.item)) {
        commitShort('Razor', (s) => splitAt(s, t, e.altKey ? [hit.id] : expandLinked(s, [hit.id])).short);
      }
      return;
    }

    if (hit) {
      const ref = findItem(short, hit.id)!;
      if (ref.track.locked) return;
      if (hit.edge) {
        if (!selected.has(hit.id)) select([hit.id], { linked: !e.altKey });
        beginGesture();
        const edgeTime = hit.edge === 'start' ? ref.item.start : itemEnd(ref.item);
        const neighbor = tool === 'roll' ? neighborAt(hit.id, hit.edge) : null;
        const mode = tool === 'ripple' ? 'ripple' : neighbor ? 'roll' : 'trim';
        const exclude = expandLinked(short, neighbor ? [hit.id, neighbor] : [hit.id]);
        drag.current = {
          kind: 'trim',
          id: hit.id,
          edge: hit.edge,
          x0: p.x,
          edgeTime,
          targets: snapTargets(short, { playhead: timeNow(key), exclude }),
          solo: e.altKey,
          mode,
          ...(neighbor ? { pair: (hit.edge === 'end' ? [hit.id, neighbor] : [neighbor, hit.id]) as [string, string] } : {}),
        };
        return;
      }
      let ids = selection;
      if (additive) {
        select([hit.id], { additive: true, linked: !e.altKey });
        return;
      }
      if (!selected.has(hit.id)) {
        select([hit.id], { linked: !e.altKey });
        ids = [...(e.altKey ? new Set([hit.id]) : expandLinked(short, [hit.id]))];
      }
      const moving = ids.map((id) => findItem(short, id)).filter((r) => !!r);
      beginGesture();
      drag.current = {
        kind: 'move',
        ids,
        x0: p.x,
        grabKind: ref.track.kind,
        lane0: laneAt(p.y)?.laneOfKind ?? 0,
        edges: moving.flatMap((r) => [r.item.start, itemEnd(r.item)]),
        targets: snapTargets(short, { playhead: timeNow(key), exclude: new Set(ids) }),
        rows: lanes
          .filter((l) => !l.ghost)
          .map((l) => ({ kind: l.track.kind, laneOfKind: l.laneOfKind, top: l.top, bottom: l.top + l.height })),
      };
      return;
    }

    // Empty space: box select.
    drag.current = { kind: 'box', x0: p.x, y0: p.y, x1: p.x, y1: p.y, additive, base: additive ? selection : [] };
    if (!additive) select([]);
  };

  const onLanesPointerMove = (e: React.PointerEvent): void => {
    const p = toContent(e);
    const d = drag.current;
    if (!d) {
      // Hover feedback: trim cursor near edges (a cut cursor for rolling edits), cut line for the razor.
      const tr = hitTransition(e.target, p.x);
      const hit = tr ? null : hitItem(e.target, p.x);
      (e.currentTarget as HTMLElement).style.cursor = tr
        ? tr.side
          ? 'ew-resize'
          : 'pointer'
        : tool === 'razor'
          ? hit
            ? 'crosshair'
            : 'default'
          : hit?.edge
            ? tool === 'roll' && neighborAt(hit.id, hit.edge)
              ? 'col-resize'
              : 'ew-resize'
            : 'default';
      if (tool === 'razor') setRazorX(hit ? p.x : null);
      return;
    }
    if (d.kind === 'move') {
      let delta = snapFrameDelta(dtime(d.x0, p.x), frame);
      let line: number | null = null;
      if (snapping !== e.shiftKey) {
        const hitSnap = snapDelta(
          d.edges.map((t) => t + delta),
          d.targets,
          snapThreshold,
        );
        if (hitSnap) {
          delta += hitSnap.delta;
          line = hitSnap.target.time;
        }
      }
      // Which row the carried clips are over, judged against the rows as they were when the grab began. Above the top
      // picture row (or below the last sound row) is a new row of its own.
      const rows = d.rows;
      const over = rows.find((r) => p.y >= r.top && p.y < r.bottom);
      const lastBottom = rows.length ? rows[rows.length - 1]!.bottom : 0;
      const newRow = d.grabKind === 'video' ? p.y < 0 : p.y >= lastBottom + 4;
      const laneDelta = over && over.kind === d.grabKind ? over.laneOfKind - d.lane0 : 0;
      setSnapLine(line);
      const ids = d.ids;
      const kind = d.grabKind;
      previewShortGesture((base) => {
        if (!newRow) return moveItems(base, ids, delta, kind === 'video' ? { video: laneDelta, audio: 0 } : { video: 0, audio: laneDelta });
        const withRow = addTrackOfKind(base, kind);
        const lane = tracksOfKind(withRow, kind).length - 1 - d.lane0;
        return moveItems(withRow, ids, delta, kind === 'video' ? { video: lane, audio: 0 } : { video: 0, audio: lane });
      });
    } else if (d.kind === 'trim') {
      let delta = dtime(d.x0, p.x);
      let line: number | null = null;
      if (snapping !== e.shiftKey) {
        const hitSnap = snapDelta([d.edgeTime + delta], d.targets, snapThreshold);
        if (hitSnap) {
          delta += hitSnap.delta;
          line = hitSnap.target.time;
        }
      }
      if (line === null) delta = snapFrame(d.edgeTime + delta) - d.edgeTime;
      setSnapLine(line);
      const lookup = mediaDurationLookup();
      if (d.mode === 'ripple') previewShortGesture((base) => rippleTrim(base, d.id, d.edge, delta, lookup).short);
      else if (d.mode === 'roll' && d.pair) previewShortGesture((base) => rollEdit(base, d.pair![0], d.pair![1], delta, lookup).short);
      else previewShortGesture((base) => trimItem(base, d.id, d.edge, delta, lookup, { minDuration: frame, solo: d.solo }).short);
    } else if (d.kind === 'transition') {
      // Length from the dragged edge to the cut; a centred transition grows on both sides.
      const edge = snapFrame(timeAt(p.x));
      const reach = d.side === 'start' ? d.cut - edge : edge - d.cut;
      const duration = Math.round(Math.max(frame, d.alignment === 'center' ? 2 * reach : reach));
      previewShortGesture((base) => updateTransition(base, d.id, (t) => ({ ...t, duration })));
    } else if (d.kind === 'box') {
      d.x1 = p.x;
      d.y1 = p.y;
      setBox({ x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1 });
      const from = timeAt(Math.min(d.x0, d.x1));
      const to = timeAt(Math.max(d.x0, d.x1));
      const y0 = Math.min(d.y0, d.y1);
      const y1 = Math.max(d.y0, d.y1);
      const hitLanes = new Set(lanes.filter((l) => l.top < y1 && l.top + l.height > y0).map((l) => l.index));
      const ids = itemsInBox(short, from, to, hitLanes);
      useEditor.setState({ selection: [...new Set([...d.base, ...ids])] });
    }
  };

  const onLanesPointerUp = (): void => {
    const d = drag.current;
    drag.current = null;
    setSnapLine(null);
    setBox(null);
    if (!d) return;
    if (d.kind === 'move') endGesture('Move clips');
    else if (d.kind === 'trim') endGesture(d.mode === 'ripple' ? 'Ripple edit' : d.mode === 'roll' ? 'Rolling edit' : 'Trim');
    else if (d.kind === 'transition') endGesture('Transition length');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && drag.current && drag.current.kind !== 'box' && drag.current.kind !== 'scrub') {
        drag.current = null;
        cancelGesture();
        setSnapLine(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Ruler: click/drag to move the playhead (snaps to clip edges when snapping is on).
  const scrubTo = (e: React.PointerEvent, shift: boolean): void => {
    const p = toContent(e);
    const grab = drag.current?.kind === 'scrub' ? drag.current.offset : 0;
    let t = snapFrame(timeAt(p.x - grab));
    if (snapping !== shift) {
      const hitSnap = snapDelta([t], snapTargets(short), snapThreshold);
      if (hitSnap) t = hitSnap.target.time;
    }
    setPosition(key, Math.min(t, Math.max(0, duration)));
    // Held near the edge of the timeline, the view follows.
    const el = scrollerRef.current;
    if (el && e.type === 'pointermove') {
      const r = el.getBoundingClientRect();
      if (e.clientX > r.right - 28) el.scrollLeft += 24;
      else if (e.clientX < r.left + HEADER_W + 28) el.scrollLeft -= 24;
    }
  };

  const snapAnchor = (t: number, shift: boolean): number => {
    let v = snapFrame(t);
    if (snapping !== shift) {
      const hitSnap = snapDelta([v], snapTargets(short, { playhead: timeNow(key) }), snapThreshold);
      if (hitSnap) v = hitSnap.target.time;
    }
    return v;
  };

  /** The part of the short that plays and is exported on request, and while an anchor is being dragged, where it would be. */
  const range = shortRange(short);
  const shownRange = anchorDrag
    ? { start: anchorDrag.edge === 'start' ? anchorDrag.time : range.start, end: anchorDrag.edge === 'end' ? anchorDrag.time : range.end }
    : range;

  /** Lets go of an anchor: the short now plays from / to there. Nothing is deleted: the rest is greyed out and comes back when the anchor moves out again. */
  const commitAnchor = (edge: AnchorEdge, t: number): void => {
    const next = edge === 'start' ? { start: t, end: range.end } : { start: range.start, end: t };
    updateShort(short.id, edge === 'start' ? 'Move the start of the short' : 'Move the end of the short', (s) =>
      withRange(s, next.start, next.end),
    );
    const now = timeNow(key);
    if (now < next.start || now > next.end) setPosition(key, Math.min(Math.max(now, next.start), next.end));
  };

  // ---------------------------------------------------------------- drop from Media

  /** The cut a transition dragged to `e` would land on. */
  const cutForDrop = (e: React.DragEvent): { trackIndex: number; time: number; cut: NonNullable<ReturnType<typeof nearestCut>> } | null => {
    const p = toContent(e);
    const lane = laneAt(p.y);
    if (!lane || lane.track.locked) return null;
    const cut = nearestCut(short, lane.index, timeAt(p.x), (DROP_CUT_PX / pxPerSec) * 1e6);
    return cut ? { trackIndex: lane.index, time: cut.time, cut } : null;
  };

  /** The picture clip under a dragged effect, if it can take one. */
  const clipForEffect = (e: React.DragEvent): string | null => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-item-id]');
    const ref = el?.dataset.itemId ? findItem(short, el.dataset.itemId) : undefined;
    return ref && ref.item.type !== 'audio' && !ref.track.locked ? ref.item.id : null;
  };

  /** For a sound effect: a sound clip, or a picture clip that has its sound beside it. */
  const clipForSound = (e: React.DragEvent): string | null => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-item-id]');
    const ref = el?.dataset.itemId ? findItem(short, el.dataset.itemId) : undefined;
    if (!ref || ref.track.locked) return null;
    if (ref.item.type === 'audio') return ref.item.id;
    const group = ref.item.linkGroupId;
    return group && short.tracks.some((t) => t.items.some((i) => i.type === 'audio' && i.linkGroupId === group)) ? ref.item.id : null;
  };

  const onDragOver = (e: React.DragEvent): void => {
    if ([SOUND_EFFECT_DRAG_TYPE, SOUND_FILTER_DRAG_TYPE].some((type) => e.dataTransfer.types.includes(type))) {
      const id = clipForSound(e);
      setDropClip(id);
      if (id) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
      return;
    }
    if ([EFFECT_DRAG_TYPE, EFFECT_PRESET_DRAG_TYPE, FILTER_DRAG_TYPE].some((type) => e.dataTransfer.types.includes(type))) {
      const id = clipForEffect(e);
      setDropClip(id);
      if (id) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
      return;
    }
    if (e.dataTransfer.types.includes(TRANSITION_DRAG_TYPE)) {
      const target = cutForDrop(e);
      setDropCut(target ? { trackIndex: target.trackIndex, time: target.time } : null);
      if (target) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
      return;
    }
    if (e.dataTransfer.types.includes(ADD_DRAG_TYPE)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDropX(toContent(e).x);
      return;
    }
    if (e.dataTransfer.types.includes(SHORT_DRAG_TYPE)) {
      // A short from the Shorts list: a line shows where its clips will start.
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDropX(toContent(e).x);
      return;
    }
    if (!e.dataTransfer.types.includes(MEDIA_DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const picture = e.dataTransfer.types.includes(MEDIA_HAS_PICTURE_TYPE);
    const sound = e.dataTransfer.types.includes(MEDIA_HAS_SOUND_TYPE);
    setMediaDrag(sound ? (picture ? 'both' : 'sound') : 'picture');
    setDropX(toContent(e).x);
    setOverGhost(onNewRow(e));
  };

  /** The pointer is on one of the new rows (the sound one sticks to the bottom edge, so ask the element, not the position). */
  const onNewRow = (e: React.DragEvent): boolean =>
    !!(e.target as HTMLElement).closest('[data-ghost-row]') || !!laneAt(toContent(e).y)?.ghost;

  /** Dropped on one of several picked clips, it goes on all of them; otherwise only on the clip under the pointer. */
  const onlyThis = (id: string): string | undefined => {
    const picked = useEditor.getState().selection;
    return picked.length > 1 && picked.includes(id) ? undefined : id;
  };

  const onDrop = (e: React.DragEvent): void => {
    const toNewRows = onNewRow(e);
    setMediaDrag(null);
    setOverGhost(false);
    setDropX(null);
    setDropCut(null);
    setDropClip(null);
    const soundFx = e.dataTransfer.getData(SOUND_EFFECT_DRAG_TYPE);
    const soundFilter = e.dataTransfer.getData(SOUND_FILTER_DRAG_TYPE);
    if (soundFx || soundFilter) {
      const id = clipForSound(e);
      if (!id) return;
      e.preventDefault();
      setMode('timeline');
      const on = onlyThis(id);
      if (soundFx) addSoundEffect(soundFx, 0, on);
      else applySoundFilter(soundFilter, 0, on);
      if (on) select([id]);
      return;
    }
    const fx = e.dataTransfer.getData(EFFECT_DRAG_TYPE);
    const fxPreset = e.dataTransfer.getData(EFFECT_PRESET_DRAG_TYPE);
    const look = e.dataTransfer.getData(FILTER_DRAG_TYPE);
    if (fx || fxPreset || look) {
      const id = clipForEffect(e);
      if (!id) return;
      e.preventDefault();
      setMode('timeline');
      const on = onlyThis(id);
      if (look) applyLook(look, 0, on);
      else if (fx) addEffectTo(fx, 0, on);
      else {
        const preset =
          usePresets.getState().effects.find((p) => p.id === fxPreset) ??
          useContent.getState().library.effectPresets.find((p) => p.id === fxPreset);
        if (preset) applyEffectPresetTo(preset, 0, on);
      }
      if (on) select([id]);
      return;
    }
    if (e.dataTransfer.types.includes(TRANSITION_DRAG_TYPE)) {
      const def = transitionDef(e.dataTransfer.getData(TRANSITION_DRAG_TYPE));
      const target = cutForDrop(e);
      if (!def || !target) return;
      e.preventDefault();
      if (def.kind !== short.tracks[target.trackIndex]?.kind) {
        notify(
          def.kind === 'audio'
            ? 'Drop audio transitions on a cut between sound clips, or on the start or end of a sound clip.'
            : 'Drop video transitions on a cut between picture clips, or on the start or end of a picture clip.',
        );
        return;
      }
      setMode('timeline');
      let id: string | null = null;
      commitShort('Add transition', (s) => {
        const r = addTransition(s, target.cut, def.type, def.defaultDuration, { params: defaultParams(def.params) });
        id = r.id;
        return r.short;
      });
      if (id) select([id], { linked: false });
      return;
    }
    if (e.dataTransfer.types.includes(ADD_DRAG_TYPE)) {
      // Text or a graphic dropped on the timeline starts where it is let go.
      e.preventDefault();
      takeAddDrop()?.({ time: snapFrame(timeAt(toContent(e).x)) });
      return;
    }
    const shortId = e.dataTransfer.getData(SHORT_DRAG_TYPE);
    if (shortId) {
      e.preventDefault();
      setMode('timeline');
      addShortToTimeline(shortId, snapFrame(timeAt(toContent(e).x)));
      return;
    }
    const mediaId = e.dataTransfer.getData(MEDIA_DRAG_TYPE);
    const asset = mediaById.get(mediaId);
    const range = mediaId ? sourceSelection(mediaId) : null;
    if (!asset || !range) return;
    e.preventDefault();
    const p = toContent(e);
    // Media dropped on the timeline always starts at the beginning of the short; which track it lands on follows the pointer.
    const at = 0;
    const lane = laneAt(p.y);
    const video = tracksOfKind(short, 'video');
    const audio = tracksOfKind(short, 'audio');
    const laneN = lane?.laneOfKind ?? 0;
    let videoTrackIndex: TrackTarget | undefined = (lane?.track.kind === 'video' ? lane.index : video[laneN]?.index) ?? video[0]?.index;
    // Sound goes to the sound row beside the layer it was dropped on; with no such row it takes the first free one, or a new one.
    let audioTrackIndex: TrackTarget | undefined = lane?.track.kind === 'audio' ? lane.index : (audio[laneN]?.index ?? 'free');
    if (toNewRows) {
      // The picture gets a new layer on top and the sound a new audio row; media without one of them makes only the other.
      videoTrackIndex = 'new';
      audioTrackIndex = 'new';
    }
    setMode('timeline');
    commitShort('Add clip', (s) => {
      const r = insertClip(s, { media: asset, ...range, at, videoTrackIndex, audioTrackIndex, mode: insertMode ? 'insert' : 'overwrite' });
      return { short: r.short, select: r.ids };
    });
  };

  /** Right-click: a clip, the label at the start of a lane, or empty space on a lane or the ruler. */
  const onContextMenu = (e: React.MouseEvent): void => {
    const target = e.target as HTMLElement;
    const id = target.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
    const header = target.closest<HTMLElement>('[data-track-id]')?.dataset.trackId;
    if (!id && !header) {
      // Empty space: the time under the pointer is where Paste and Add marker act.
      if (target.closest('[data-marker-id], button, input')) return;
      e.preventDefault();
      setMode('timeline');
      const p = toContent(e);
      openContextMenu(e.clientX, e.clientY, laneMenu(short, snapFrame(timeAt(p.x)), zoomToFit));
      return;
    }
    e.preventDefault();
    setMode('timeline');
    if (header) {
      const track = short.tracks.find((t) => t.id === header);
      if (track) openContextMenu(e.clientX, e.clientY, trackMenu(short, track));
      return;
    }
    if (!id) return;
    if (!selection.includes(id)) select([id]);
    const ref = findItem(short, id);
    const clip = ref?.item.type === 'video' ? ref.item : null;
    const masks = clip?.masks ?? [];
    // The mask being edited, else the last one drawn.
    const maskId = useMaskUi.getState().maskId;
    const popId = masks.find((m) => m.id === maskId)?.id ?? masks[masks.length - 1]?.id;
    openContextMenu(
      e.clientX,
      e.clientY,
      clipMenu(short, id, [
        ...(clip && popId ? [{ label: 'Copy masked area to new layer', onSelect: () => popOutMaskArea(clip.id, popId) }] : []),
      ]),
    );
  };

  // ---------------------------------------------------------------- render

  const ticks = rulerTicks(pxPerSec);
  const firstTick = Math.floor(view.left / pxPerSec / ticks.minor) * ticks.minor;
  // Never past the end of the content: ruler marks out there would let the timeline scroll on for ever, past its row labels.
  const lastTick = Math.min((view.left + view.width) / pxPerSec, contentWidth / pxPerSec);
  const tickEls: React.ReactNode[] = [];
  for (let t = firstTick, n = 0; t <= lastTick && n < 2000; t += ticks.minor, n++) {
    const isMajor = Math.abs(t / ticks.major - Math.round(t / ticks.major)) < 1e-6;
    const x = t * pxPerSec;
    tickEls.push(
      <div key={t.toFixed(4)} className="absolute bottom-0" style={{ left: x }}>
        <div className={cn('w-px bg-border-strong', isMajor ? 'h-2' : 'h-1')} />
        {isMajor && (
          <span className="tabular absolute bottom-2.5 left-1 text-[10px] whitespace-nowrap text-subtle">{rulerLabel(t, ticks.major)}</span>
        )}
      </div>,
    );
  }
  const releaseScrub = (): void => {
    if (drag.current?.kind === 'scrub') drag.current = null;
    setScrubbing(false);
  };
  const viewLeft = view.left;
  const viewRight = view.left + view.width - HEADER_W;

  return (
    <Panel title={<TimelineToolbar short={short} />} className="flex-1">
      <div
        ref={scrollerRef}
        data-timeline-scroller
        className="relative min-h-0 flex-1 overflow-auto"
        onDragOver={onDragOver}
        onDragLeave={(e) => {
          // Moving between the parts of the timeline also fires this; only leaving it counts.
          if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
          setDropX(null);
          setDropCut(null);
          setDropClip(null);
          setMediaDrag(null);
          setOverGhost(false);
        }}
        onDrop={onDrop}
        onContextMenu={onContextMenu}
      >
        <div
          className="relative overflow-x-clip"
          style={{ width: HEADER_W + contentWidth, height: RULER_H + lanesHeight + ADD_ROW_H + 24 }}
        >
          {/* Ruler */}
          <div className="sticky top-0 z-20 flex" style={{ height: RULER_H }}>
            <div
              className="sticky left-0 z-30 flex shrink-0 items-center border-r border-b border-border bg-surface px-2"
              style={{ width: HEADER_W }}
            >
              <LiveTimecode shortKey={key} fps={fps} />
            </div>
            <div
              className="relative flex-1 cursor-pointer border-b border-border bg-surface"
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                drag.current = { kind: 'scrub', offset: 0 };
                setScrubbing(true);
                setMode('timeline');
                scrubTo(e, e.shiftKey);
              }}
              onPointerMove={(e) => drag.current?.kind === 'scrub' && scrubTo(e, e.shiftKey)}
              onPointerUp={releaseScrub}
              onPointerCancel={releaseScrub}
            >
              {tickEls}
              {short.markers.map((m) => (
                <div
                  key={m.id}
                  className="group absolute top-0 flex h-full -translate-x-[5px] cursor-grab items-start"
                  style={{ left: (m.time / 1e6) * pxPerSec }}
                  title={`${m.name || 'Marker'} · double-click to edit`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (e.button !== 0) return;
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    setMode('timeline');
                    selectMarker(m.id);
                    setPosition(key, m.time);
                    beginGesture();
                    drag.current = { kind: 'marker', id: m.id, x0: toContent(e).x, time0: m.time, moved: false };
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current;
                    if (d?.kind !== 'marker') return;
                    const x = toContent(e).x;
                    if (!d.moved && Math.abs(x - d.x0) < 3) return;
                    d.moved = true;
                    let t = snapFrame(Math.max(0, d.time0 + dtime(d.x0, x)));
                    if (snapping !== e.shiftKey) {
                      const hitSnap = snapDelta([t], snapTargets(short, { playhead: timeNow(key) }), snapThreshold);
                      if (hitSnap) t = hitSnap.target.time;
                    }
                    previewShortGesture((base) => updateMarker(base, d.id, { time: t }));
                  }}
                  onPointerUp={(e) => {
                    e.stopPropagation();
                    const d = drag.current;
                    drag.current = null;
                    if (d?.kind !== 'marker') return;
                    if (d.moved) endGesture('Move marker');
                    else cancelGesture();
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingMarker(m.id);
                  }}
                >
                  <div
                    className={cn('mt-0.5 h-2.5 w-2.5 rounded-[2px] rounded-bl-none', selectedMarkerId === m.id && 'ring-2 ring-white')}
                    style={{ background: m.color }}
                  />
                  {m.name && (
                    <span className="relative z-[1] ml-0.5 max-w-28 truncate rounded-sm bg-surface-2 px-0.5 text-[10px] leading-3 text-text">
                      {m.name}
                    </span>
                  )}
                </div>
              ))}
              <ShortAnchors
                duration={duration}
                range={range}
                pxPerSec={pxPerSec}
                frame={frame}
                drag={anchorDrag}
                contentX={(e) => toContent(e).x}
                snap={snapAnchor}
                onDrag={setAnchorDrag}
                onCommit={commitAnchor}
              />
              <LivePlayheadFlag
                shortKey={key}
                fps={fps}
                pxPerSec={pxPerSec}
                scrubbing={scrubbing}
                rulerHeight={RULER_H}
                onGrab={(e, offset) => {
                  drag.current = { kind: 'scrub', offset };
                  setScrubbing(true);
                  setMode('timeline');
                  scrubTo(e, e.shiftKey);
                }}
                onMove={(e) => drag.current?.kind === 'scrub' && scrubTo(e, e.shiftKey)}
                onRelease={releaseScrub}
              />
              {editingMarker && short.markers.some((m) => m.id === editingMarker) && (
                <MarkerEditor
                  marker={short.markers.find((m) => m.id === editingMarker)!}
                  left={(short.markers.find((m) => m.id === editingMarker)!.time / 1e6) * pxPerSec}
                  onClose={() => setEditingMarker(null)}
                />
              )}
            </div>
          </div>

          {/* Lanes */}
          {lanes.map((lane) =>
            lane.ghost ? (
              <GhostRow key={lane.track.id} lane={lane} active={overGhost} />
            ) : (
              <div key={lane.track.id} className="flex" style={{ height: lane.height }}>
                <TrackHeader short={short} lane={lane} />
                <div
                  className={cn(
                    'relative flex-1 border-b border-border transition-[background-color,box-shadow] duration-150',
                    (dropCut?.trackIndex === lane.index || lane.track.items.some((i) => i.id === dropClip)) &&
                      'bg-highlight-soft shadow-[inset_0_0_0_1px_var(--highlight),inset_0_0_18px_var(--highlight-soft)]',
                  )}
                  data-lane
                  data-lane-drop={dropCut?.trackIndex === lane.index || lane.track.items.some((i) => i.id === dropClip) || undefined}
                  onPointerDown={onLanesPointerDown}
                  onPointerMove={onLanesPointerMove}
                  onPointerUp={onLanesPointerUp}
                  onPointerCancel={onLanesPointerUp}
                  onPointerLeave={() => tool === 'razor' && setRazorX(null)}
                >
                  {spans
                    .filter((sp) => sp.trackIndex === lane.index)
                    .map((sp) => {
                      const left = (sp.start / 1e6) * pxPerSec;
                      const width = Math.max(6, ((sp.end - sp.start) / 1e6) * pxPerSec);
                      const isSel = selected.has(sp.transition.id);
                      return (
                        <div
                          key={sp.transition.id}
                          data-transition-id={sp.transition.id}
                          className={cn(
                            'absolute top-1/2 z-[5] flex h-5 -translate-y-1/2 items-center justify-center overflow-hidden rounded-md border px-1.5 text-[9px] font-semibold whitespace-nowrap shadow',
                            isSel ? 'border-surface bg-highlight text-white' : 'border-white/70 bg-black/80 text-white',
                          )}
                          style={{ left, width }}
                          title={`${transitionDef(sp.transition.type)?.name ?? sp.transition.type} · ${(sp.transition.duration / 1e6).toFixed(2)} s (drag an edge to change the length)`}
                        >
                          {width > 46 ? (transitionDef(sp.transition.type)?.name ?? sp.transition.type) : ''}
                        </div>
                      );
                    })}
                  {dropCut?.trackIndex === lane.index && (
                    <div
                      className="pointer-events-none absolute inset-y-1 z-[6] w-1 -translate-x-1/2 animate-glow rounded-full bg-highlight"
                      style={{ left: (dropCut.time / 1e6) * pxPerSec }}
                    />
                  )}
                  {lane.track.items.map((item) => {
                    const left = (item.start / 1e6) * pxPerSec;
                    const right = (itemEnd(item) / 1e6) * pxPerSec;
                    if (right < viewLeft - 50 || left > viewRight + 50) return null;
                    return (
                      <TimelineItemView
                        key={item.id}
                        item={item}
                        media={item.type === 'text' ? undefined : mediaById.get(item.mediaId)}
                        runtime={item.type === 'text' ? undefined : runtime[item.mediaId]}
                        pxPerSec={pxPerSec}
                        height={lane.height}
                        selected={selected.has(item.id)}
                        target={dropClip === item.id}
                        locked={lane.track.locked}
                        viewLeft={viewLeft}
                        viewRight={viewRight}
                      />
                    );
                  })}
                </div>
              </div>
            ),
          )}
          {!mediaDrag && <AddRow short={short} />}

          {/* Overlays (in content coordinates, offset by the header) */}
          <div className="pointer-events-none absolute top-0 bottom-0 z-10" style={{ left: HEADER_W, right: 0 }}>
            {snapLine !== null && <div className="absolute top-0 bottom-0 w-px bg-warning" style={{ left: (snapLine / 1e6) * pxPerSec }} />}
            {razorX !== null && <div className="absolute bottom-0 w-px bg-danger" style={{ left: razorX, top: RULER_H }} />}
            {dropX !== null && <div className="absolute bottom-0 w-0.5 bg-highlight" style={{ left: dropX, top: RULER_H }} />}
            {box && (
              <div
                className="absolute border border-accent bg-accent-soft"
                style={{
                  left: Math.min(box.x0, box.x1),
                  top: RULER_H + Math.min(box.y0, box.y1),
                  width: Math.abs(box.x1 - box.x0),
                  height: Math.abs(box.y1 - box.y0),
                }}
              />
            )}
            {duration > 0 && (
              <>
                {/* What lies outside the anchors stays on the timeline, greyed out; only the part inside is in colour. */}
                {shownRange.start > 0 && (
                  <div
                    data-outside="start"
                    className="absolute bottom-0 bg-surface/70 backdrop-grayscale"
                    style={{ top: RULER_H, left: 0, width: (shownRange.start / 1e6) * pxPerSec }}
                  />
                )}
                <div
                  data-outside="end"
                  className="absolute right-0 bottom-0 bg-surface/70 backdrop-grayscale"
                  style={{ top: RULER_H, left: (shownRange.end / 1e6) * pxPerSec }}
                />
                <div className="absolute bottom-0 w-px bg-text/40" style={{ left: (shownRange.start / 1e6) * pxPerSec, top: RULER_H }} />
                <div className="absolute bottom-0 w-px bg-text/40" style={{ left: (shownRange.end / 1e6) * pxPerSec, top: RULER_H }} />
              </>
            )}
            <LivePlayheadLine shortKey={key} pxPerSec={pxPerSec} top={RULER_H} />
          </div>
        </div>
      </div>
      <TimelineScrollbar
        // The bar covers the short and a little room after it, not the empty seconds the timeline keeps for dropping clips.
        contentWidth={Math.min(contentWidth, Math.max(view.width - HEADER_W, (duration / 1e6) * pxPerSec + (view.width - HEADER_W) * 0.2))}
        viewLeft={view.left}
        viewWidth={Math.max(1, view.width - HEADER_W)}
        inset={HEADER_W}
        onScroll={(left) => {
          if (scrollerRef.current) scrollerRef.current.scrollLeft = left;
        }}
        onZoom={(visible, left) => {
          const px = useEditor.getState().pxPerSec;
          const next = clampZoom((px * Math.max(1, view.width - HEADER_W)) / Math.max(1, visible));
          pendingScroll.current = Math.max(0, left * (next / px));
          useEditor.setState({ pxPerSec: next });
        }}
      />
    </Panel>
  );
}

/** The empty row that shows while media is dragged: let go on it to put the media on a row of its own. */
function GhostRow({ lane, active }: { lane: Lane; active: boolean }) {
  const layer = lane.ghost === 'layer';
  return (
    <div className={cn('flex bg-surface', !layer && 'sticky bottom-0 z-10')} style={{ height: lane.height }} data-ghost-row={lane.ghost}>
      <div
        className="sticky left-0 z-10 flex shrink-0 items-center gap-1 border-r border-b border-border bg-surface px-2 text-[10px] font-semibold text-accent-text"
        style={{ width: HEADER_W }}
      >
        <Plus size={12} />
        New row
      </div>
      <div
        className={cn(
          'pointer-events-none flex flex-1 items-center border-b border-dashed px-3 text-[11px]',
          active ? 'border-accent bg-accent-soft text-text' : 'border-accent/50 bg-accent/5 text-muted',
        )}
      >
        {active ? 'Let go to add it here' : 'Drop here to add it on a new row'}
      </div>
    </div>
  );
}

function TrackHeader({ short, lane }: { short: Short; lane: Lane }) {
  const t = lane.track;
  const toggle = (label: string, patch: Partial<Track>): void =>
    updateShort(short.id, label, (s) => ({ ...s, tracks: s.tracks.map((x) => (x.id === t.id ? { ...x, ...patch } : x)) }));
  return (
    <div
      data-track-id={t.id}
      className="group/head sticky left-0 z-10 flex shrink-0 items-center gap-0.5 border-r border-b border-border bg-surface px-2"
      style={{ width: HEADER_W }}
    >
      <RowResizer trackId={t.id} height={lane.height} />
      <span
        className="mr-0.5 inline-flex h-5 min-w-7 items-center justify-center rounded-md px-1.5 text-[10px] font-bold"
        style={
          t.kind === 'video'
            ? { background: CLIP_COLORS.video, color: CLIP_INKS.video }
            : { background: CLIP_COLORS.audio, color: CLIP_INKS.audio }
        }
      >
        {t.name}
      </span>
      <div className="flex-1" />
      <IconButton
        label={t.locked ? 'Unlock track' : 'Lock track'}
        size="sm"
        active={t.locked}
        onClick={() => toggle(t.locked ? 'Unlock track' : 'Lock track', { locked: !t.locked })}
      >
        {t.locked ? <Lock size={12} /> : <Unlock size={12} />}
      </IconButton>
      {t.kind === 'video' ? (
        <IconButton
          label={t.hidden ? 'Show track' : 'Hide track'}
          size="sm"
          active={t.hidden}
          onClick={() => toggle(t.hidden ? 'Show track' : 'Hide track', { hidden: !t.hidden })}
        >
          {t.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
        </IconButton>
      ) : (
        <IconButton
          label={t.muted ? 'Unmute track' : 'Mute track'}
          size="sm"
          active={t.muted}
          onClick={() => toggle(t.muted ? 'Unmute track' : 'Mute track', { muted: !t.muted })}
        >
          {t.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
        </IconButton>
      )}
    </div>
  );
}

/** The empty row at the very bottom: its "+" adds a new video layer or audio row. */
function AddRow({ short }: { short: Short }) {
  return (
    <div className="flex" style={{ height: ADD_ROW_H }} data-add-row>
      <div
        className="sticky left-0 z-10 flex shrink-0 items-center border-r border-b border-border bg-surface px-2"
        style={{ width: HEADER_W }}
      >
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label="Add a row"
              title="Add a row"
              className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-accent-soft hover:text-accent-text"
            >
              <Plus size={14} aria-hidden />
            </button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem onSelect={() => addTrack(short.id, 'video')}>New video layer</MenuItem>
            <MenuItem onSelect={() => addTrack(short.id, 'audio')}>New audio row</MenuItem>
          </MenuContent>
        </Menu>
      </div>
      <div className="flex-1 border-b border-border" />
    </div>
  );
}

/** How much of the toolbar fits: 0 everything, 1 the less used buttons go under "More", 2 only the essentials stay. */
function useToolbarLevel(bar: React.RefObject<HTMLDivElement | null>): 0 | 1 | 2 {
  const [level, setLevel] = useState<0 | 1 | 2>(0);
  useLayoutEffect(() => {
    // The panel around the toolbar is measured (not the toolbar), so what is shown cannot change the measure.
    const panel = bar.current?.closest('section');
    if (!panel) return;
    const measure = (): void => {
      const w = panel.clientWidth;
      setLevel(w >= 940 ? 0 : w >= 680 ? 1 : 2);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [bar]);
  return level;
}

function TimelineToolbar({ short }: { short: Short }) {
  const tool = useEditor((s) => s.tool);
  const snapping = useEditor((s) => s.snapping);
  const insertMode = useEditor((s) => s.insertMode);
  const pxPerSec = useEditor((s) => s.pxPerSec);
  const hasSelection = useEditor((s) => s.selection.length > 0);
  const bar = useRef<HTMLDivElement>(null);
  const level = useToolbarLevel(bar);
  // Log-scale zoom slider.
  const zoomPos = Math.log(pxPerSec / MIN_PX_PER_SEC) / Math.log(MAX_PX_PER_SEC / MIN_PX_PER_SEC);
  const divider = <div className="mx-0.5 h-4 w-px shrink-0 bg-border" />;
  const tools: Array<[string, 'razor' | 'ripple' | 'roll', typeof Scissors]> = [
    ['Razor tool (C): click a clip to cut it', 'razor', Scissors],
    ['Ripple edit tool (B): trimming an edge moves everything after it, so no gap opens', 'ripple', UnfoldHorizontal],
    ['Rolling edit tool (N): drag a cut to move it between two clips', 'roll', Columns2],
  ];

  return (
    <div
      ref={bar}
      data-timeline-toolbar
      className="flex items-center gap-0.5 overflow-x-auto py-1 [scrollbar-width:none] normal-case [&>button]:shrink-0"
    >
      <span className="mr-1 max-w-40 min-w-14 truncate text-xs font-semibold tracking-normal text-text">{short.name}</span>
      <DrawTools short={short} />
      {divider}
      <IconButton label="Select tool (V)" size="sm" active={tool === 'select'} onClick={() => useEditor.setState({ tool: 'select' })}>
        <MousePointer2 size={14} />
      </IconButton>
      {level < 2 &&
        tools.map(([label, id, Icon]) => (
          <IconButton key={id} label={label} size="sm" active={tool === id} onClick={() => useEditor.setState({ tool: id })}>
            <Icon size={14} />
          </IconButton>
        ))}
      {level === 0 && (
        <>
          {divider}
          <IconButton
            label={`Snapping ${snapping ? 'on' : 'off'} (S; hold Shift to invert)`}
            size="sm"
            active={snapping}
            onClick={() => useEditor.setState({ snapping: !snapping })}
          >
            <Magnet size={14} />
          </IconButton>
          <Tooltip
            content={insertMode ? 'Insert: adding a clip pushes later clips right' : 'Overwrite: adding a clip replaces what is underneath'}
          >
            <button
              type="button"
              onClick={() => useEditor.setState({ insertMode: !insertMode })}
              className="h-6 rounded-full bg-surface-3 px-2.5 text-[11px] font-semibold text-muted hover:text-text"
            >
              {insertMode ? 'Insert' : 'Overwrite'}
            </button>
          </Tooltip>
        </>
      )}
      {level < 2 && (
        <>
          {divider}
          <IconButton label="Split at playhead (Ctrl+K)" size="sm" onClick={() => splitAtTime(shortTime(short.id))}>
            <SquareSplitHorizontal size={14} />
          </IconButton>
          <IconButton
            label="Delete (Del) · Ripple delete (Shift+Del)"
            size="sm"
            disabled={!hasSelection}
            onClick={() => deleteSelection(false)}
          >
            <Trash2 size={14} />
          </IconButton>
        </>
      )}
      {level === 0 && (
        <>
          <IconButton label="Link / unlink (Ctrl+L)" size="sm" disabled={!hasSelection} onClick={toggleLinkSelection}>
            <Link2 size={14} />
          </IconButton>
          <IconButton label="Close gaps" size="sm" onClick={closeAllGaps}>
            <ArrowLeftToLine size={14} />
          </IconButton>
        </>
      )}
      {divider}
      {level < 2 && (
        <IconButton label="Zoom out (-)" size="sm" onClick={() => zoomBy(1 / 1.5)}>
          <ZoomOut size={14} />
        </IconButton>
      )}
      {level === 0 && (
        <input
          type="range"
          min={0}
          max={1}
          step={0.001}
          value={zoomPos}
          aria-label="Timeline zoom"
          className="w-24 min-w-10 shrink accent-[var(--accent)]"
          onChange={(e) =>
            useEditor.setState({ pxPerSec: clampZoom(MIN_PX_PER_SEC * Math.pow(MAX_PX_PER_SEC / MIN_PX_PER_SEC, Number(e.target.value))) })
          }
        />
      )}
      {level < 2 && (
        <IconButton label="Zoom in (=)" size="sm" onClick={() => zoomBy(1.5)}>
          <ZoomIn size={14} />
        </IconButton>
      )}
      <button
        type="button"
        className="h-6 rounded-full px-2.5 text-[11px] font-semibold text-muted hover:bg-surface-3 hover:text-text"
        onClick={zoomToFit}
      >
        Fit
      </button>
      {level > 0 && (
        <Menu>
          <MenuTrigger asChild>
            <IconButton label="More timeline tools" size="sm" data-timeline-more>
              <Ellipsis size={14} />
            </IconButton>
          </MenuTrigger>
          <MenuContent align="end">
            {level === 2 && (
              <>
                {tools.map(([label, id]) => (
                  <MenuItem key={id} onSelect={() => useEditor.setState({ tool: id })}>
                    {label.split(':')[0]!.replace(/ \(.\)$/, '')}
                    {tool === id ? ' ✓' : ''}
                  </MenuItem>
                ))}
                <MenuItem shortcut="Ctrl+K" onSelect={() => splitAtTime(shortTime(short.id))}>
                  Split at the playhead
                </MenuItem>
                <MenuItem disabled={!hasSelection} onSelect={() => deleteSelection(false)}>
                  Delete
                </MenuItem>
                <MenuItem onSelect={() => zoomBy(1 / 1.5)}>Zoom out</MenuItem>
                <MenuItem onSelect={() => zoomBy(1.5)}>Zoom in</MenuItem>
              </>
            )}
            <MenuItem onSelect={() => useEditor.setState({ snapping: !snapping })}>
              {snapping ? 'Turn snapping off' : 'Turn snapping on'}
            </MenuItem>
            <MenuItem onSelect={() => useEditor.setState({ insertMode: !insertMode })}>
              {insertMode ? 'Switch to Overwrite' : 'Switch to Insert'}
            </MenuItem>
            <MenuItem shortcut="Ctrl+L" disabled={!hasSelection} onSelect={toggleLinkSelection}>
              Link or unlink the selected clips
            </MenuItem>
            <MenuItem onSelect={closeAllGaps}>Close gaps</MenuItem>
          </MenuContent>
        </Menu>
      )}
    </div>
  );
}

/** The edge at the bottom of a row's label: drag it up or down to make the row shorter or taller. */
function RowResizer({ trackId, height }: { trackId: string; height: number }) {
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Drag to change the height of this row"
      title="Drag to change the height of this row"
      data-row-resizer
      className="absolute inset-x-0 -bottom-0.5 z-20 h-1.5 cursor-row-resize hover:bg-highlight/60 active:bg-highlight"
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const y0 = e.clientY;
        const move = (ev: PointerEvent): void => useRowHeights.getState().set(trackId, height + ev.clientY - y0);
        const up = (): void => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      }}
    />
  );
}

import {
  expandLinked,
  findItem,
  frameDurationMicros,
  insertClip,
  itemEnd,
  itemsInBox,
  moveItems,
  shortDuration,
  snapDelta,
  snapTargets,
  splitAt,
  formatTimecode,
  tracksOfKind,
  trimItem,
  type Short,
  type SnapTarget,
  type Track,
} from '@clipper/core';
import { cn, IconButton, Panel, Tooltip } from '@clipper/ui';
import {
  ArrowLeftToLine,
  Eye,
  EyeOff,
  Link2,
  Lock,
  Magnet,
  MousePointer2,
  Scissors,
  SquareSplitHorizontal,
  Trash2,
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
  closeAllGaps,
  commitShort,
  deleteSelection,
  endGesture,
  mediaDurationLookup,
  previewShortGesture,
  select,
  setMode,
  sourceSelection,
  splitAtTime,
  toggleLinkSelection,
  updateShort,
  useEditor,
} from '../../state/editor';
import { setPosition, shortTime, usePlayback } from '../../state/playback';
import { MEDIA_DRAG_TYPE } from '../MediaPanel';
import { rulerLabel, rulerTicks } from './ruler';
import { TimelineItemView } from './TimelineItem';

const HEADER_W = 112;
const RULER_H = 26;
const VIDEO_LANE_H = 56;
const AUDIO_LANE_H = 44;
/** Distance from a clip edge (px) that grabs the edge for trimming. */
const EDGE_PX = 6;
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
}

type Drag =
  | { kind: 'move'; ids: string[]; x0: number; grabKind: Track['kind']; lane0: number; edges: number[]; targets: SnapTarget[] }
  | { kind: 'trim'; id: string; edge: 'start' | 'end'; x0: number; edgeTime: number; targets: SnapTarget[]; solo: boolean }
  | { kind: 'box'; x0: number; y0: number; x1: number; y1: number; additive: boolean; base: string[] }
  | { kind: 'scrub' };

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
function snapFrameDelta(delta: number, frame: number): number {
  return Math.round(delta / frame) * frame;
}

function clampZoom(px: number): number {
  return Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, px));
}

export function Timeline() {
  const short = useEditor((s) => activeShort(s));
  if (!short) {
    return (
      <Panel title="Timeline" className="col-span-3">
        <div className="flex flex-1 items-center justify-center text-xs text-muted">No short selected.</div>
      </Panel>
    );
  }
  return <TimelineBody short={short} />;
}

function TimelineBody({ short }: { short: Short }) {
  const pxPerSec = useEditor((s) => s.pxPerSec);
  const selection = useEditor((s) => s.selection);
  const tool = useEditor((s) => s.tool);
  const snapping = useEditor((s) => s.snapping);
  const insertMode = useEditor((s) => s.insertMode);
  const media = useEditor((s) => s.doc?.project.media);
  const runtime = useEditor((s) => s.media);
  const key = `short:${short.id}`;
  const time = usePlayback((s) => (s.contextKey === key ? s.time : (s.positions[key] ?? 0)));
  const playing = usePlayback((s) => s.playing && s.contextKey === key);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const pendingScroll = useRef<number | null>(null);
  const [view, setView] = useState({ left: 0, width: 800 });
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [razorX, setRazorX] = useState<number | null>(null);
  const [dropX, setDropX] = useState<number | null>(null);

  const fps = short.canvas.fps;
  const frame = frameDurationMicros(fps);
  const duration = shortDuration(short);
  const contentWidth = Math.max(view.width - HEADER_W, ((duration / 1e6 + 30) * pxPerSec) | 0);
  const selected = useMemo(() => new Set(selection), [selection]);
  const mediaById = useMemo(() => new Map((media ?? []).map((m) => [m.id, m])), [media]);

  const lanes = useMemo<Lane[]>(() => {
    const out: Lane[] = [];
    let top = 0;
    const video = tracksOfKind(short, 'video');
    for (let i = video.length - 1; i >= 0; i--) {
      out.push({ track: video[i]!.track, index: video[i]!.index, laneOfKind: i, top, height: VIDEO_LANE_H });
      top += VIDEO_LANE_H;
    }
    tracksOfKind(short, 'audio').forEach(({ track, index }, i) => {
      out.push({ track, index, laneOfKind: i, top, height: AUDIO_LANE_H });
      top += AUDIO_LANE_H;
    });
    return out;
  }, [short]);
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

  // Keep the playhead in view while playing.
  useEffect(() => {
    if (!playing) return;
    const el = scrollerRef.current!;
    const x = (time / 1e6) * pxPerSec;
    const visible = el.clientWidth - HEADER_W;
    if (x < el.scrollLeft || x > el.scrollLeft + visible - 30) el.scrollLeft = Math.max(0, x - 30);
  }, [time, playing, pxPerSec]);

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
  const snapFrame = (t: number): number => Math.round(t / frame) * frame;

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

  // ---------------------------------------------------------------- pointer handling

  const onLanesPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return;
    setMode('timeline');
    const p = toContent(e);
    const hit = hitItem(e.target, p.x);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    if (hit && tool === 'razor') {
      const ref = findItem(short, hit.id)!;
      let t = snapFrame(timeAt(p.x));
      if (snapping && Math.abs(t - time) < snapThreshold) t = time;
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
        drag.current = {
          kind: 'trim',
          id: hit.id,
          edge: hit.edge,
          x0: p.x,
          edgeTime,
          targets: snapTargets(short, { playhead: time, exclude: expandLinked(short, [hit.id]) }),
          solo: e.altKey,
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
        targets: snapTargets(short, { playhead: time, exclude: new Set(ids) }),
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
      // Hover feedback: trim cursor near edges, cut line for the razor.
      const hit = hitItem(e.target, p.x);
      (e.currentTarget as HTMLElement).style.cursor =
        tool === 'razor' ? (hit ? 'crosshair' : 'default') : hit?.edge ? 'ew-resize' : 'default';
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
      const lane = laneAt(p.y);
      const laneDelta = lane && lane.track.kind === d.grabKind ? lane.laneOfKind - d.lane0 : 0;
      setSnapLine(line);
      const ids = d.ids;
      previewShortGesture((base) =>
        moveItems(base, ids, delta, d.grabKind === 'video' ? { video: laneDelta, audio: 0 } : { video: 0, audio: laneDelta }),
      );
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
      previewShortGesture((base) => trimItem(base, d.id, d.edge, delta, lookup, { minDuration: frame, solo: d.solo }).short);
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
    else if (d.kind === 'trim') endGesture('Trim');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && drag.current && drag.current.kind !== 'box') {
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
    let t = snapFrame(timeAt(p.x));
    if (snapping !== shift) {
      const hitSnap = snapDelta([t], snapTargets(short), snapThreshold);
      if (hitSnap) t = hitSnap.target.time;
    }
    setPosition(key, Math.min(t, Math.max(0, duration)));
  };

  // ---------------------------------------------------------------- drop from Media

  const onDragOver = (e: React.DragEvent): void => {
    if (!e.dataTransfer.types.includes(MEDIA_DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDropX(toContent(e).x);
  };

  const onDrop = (e: React.DragEvent): void => {
    setDropX(null);
    const mediaId = e.dataTransfer.getData(MEDIA_DRAG_TYPE);
    const asset = mediaById.get(mediaId);
    const range = mediaId ? sourceSelection(mediaId) : null;
    if (!asset || !range) return;
    e.preventDefault();
    const p = toContent(e);
    let at = snapFrame(timeAt(p.x));
    if (snapping) {
      const hitSnap = snapDelta([at], snapTargets(short, { playhead: time }), snapThreshold);
      if (hitSnap) at = hitSnap.target.time;
    }
    const lane = laneAt(p.y);
    const video = tracksOfKind(short, 'video');
    const audio = tracksOfKind(short, 'audio');
    const laneN = lane?.laneOfKind ?? 0;
    const videoTrackIndex = (lane?.track.kind === 'video' ? lane.index : video[laneN]?.index) ?? video[0]?.index;
    const audioTrackIndex = (lane?.track.kind === 'audio' ? lane.index : audio[laneN]?.index) ?? audio[0]?.index;
    setMode('timeline');
    commitShort('Add clip', (s) => {
      const r = insertClip(s, { media: asset, ...range, at, videoTrackIndex, audioTrackIndex, mode: insertMode ? 'insert' : 'overwrite' });
      return { short: r.short, select: r.ids };
    });
  };

  // ---------------------------------------------------------------- render

  const ticks = rulerTicks(pxPerSec);
  const firstTick = Math.floor(view.left / pxPerSec / ticks.minor) * ticks.minor;
  const lastTick = (view.left + view.width) / pxPerSec;
  const tickEls: React.ReactNode[] = [];
  for (let t = firstTick, n = 0; t <= lastTick && n < 2000; t += ticks.minor, n++) {
    const isMajor = Math.abs(t / ticks.major - Math.round(t / ticks.major)) < 1e-6;
    const x = t * pxPerSec;
    tickEls.push(
      <div key={t.toFixed(4)} className="absolute bottom-0" style={{ left: x }}>
        <div className={cn('w-px bg-border-strong', isMajor ? 'h-2.5' : 'h-1.5')} />
        {isMajor && (
          <span className="tabular absolute bottom-3 left-1 text-[10px] whitespace-nowrap text-subtle">{rulerLabel(t, ticks.major)}</span>
        )}
      </div>,
    );
  }
  const playheadX = (time / 1e6) * pxPerSec;
  const viewLeft = view.left;
  const viewRight = view.left + view.width - HEADER_W;

  return (
    <Panel title={<TimelineToolbar short={short} />} className="col-span-3">
      <div
        ref={scrollerRef}
        className="relative min-h-0 flex-1 overflow-auto"
        onDragOver={onDragOver}
        onDragLeave={() => setDropX(null)}
        onDrop={onDrop}
      >
        <div className="relative" style={{ width: HEADER_W + contentWidth, height: RULER_H + lanesHeight + 24 }}>
          {/* Ruler */}
          <div className="sticky top-0 z-20 flex" style={{ height: RULER_H }}>
            <div
              className="sticky left-0 z-30 flex shrink-0 items-center border-r border-b border-border bg-surface px-2"
              style={{ width: HEADER_W }}
            >
              <span className="tabular font-mono text-[11px] text-accent-text">{formatTimecode(time, fps)}</span>
            </div>
            <div
              className="relative flex-1 cursor-pointer border-b border-border bg-surface-2"
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                drag.current = { kind: 'scrub' };
                setMode('timeline');
                scrubTo(e, e.shiftKey);
              }}
              onPointerMove={(e) => drag.current?.kind === 'scrub' && scrubTo(e, e.shiftKey)}
              onPointerUp={() => (drag.current = null)}
            >
              {tickEls}
              {short.markers.map((m) => (
                <div
                  key={m.id}
                  className="absolute top-0 size-2 -translate-x-1/2 rotate-45"
                  style={{ left: (m.time / 1e6) * pxPerSec, background: m.color }}
                  title={m.name}
                />
              ))}
            </div>
          </div>

          {/* Lanes */}
          {lanes.map((lane) => (
            <div key={lane.track.id} className="flex" style={{ height: lane.height }}>
              <TrackHeader short={short} lane={lane} />
              <div
                className={cn('relative flex-1 border-b border-border/60', lane.track.kind === 'video' ? 'bg-bg/40' : 'bg-bg/20')}
                onPointerDown={onLanesPointerDown}
                onPointerMove={onLanesPointerMove}
                onPointerUp={onLanesPointerUp}
                onPointerCancel={onLanesPointerUp}
                onPointerLeave={() => tool === 'razor' && setRazorX(null)}
              >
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
                      locked={lane.track.locked}
                      viewLeft={viewLeft}
                      viewRight={viewRight}
                    />
                  );
                })}
              </div>
            </div>
          ))}

          {/* Overlays (in content coordinates, offset by the header) */}
          <div className="pointer-events-none absolute top-0 bottom-0 z-10" style={{ left: HEADER_W, right: 0 }}>
            {snapLine !== null && <div className="absolute top-0 bottom-0 w-px bg-warning" style={{ left: (snapLine / 1e6) * pxPerSec }} />}
            {razorX !== null && <div className="absolute bottom-0 w-px bg-danger" style={{ left: razorX, top: RULER_H }} />}
            {dropX !== null && <div className="absolute bottom-0 w-0.5 bg-accent" style={{ left: dropX, top: RULER_H }} />}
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
            <div className="absolute top-0 bottom-0 w-px bg-accent" style={{ left: playheadX }}>
              <div className="absolute -top-0 left-1/2 h-3 w-2.5 -translate-x-1/2 rounded-b-sm bg-accent" />
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function TrackHeader({ short, lane }: { short: Short; lane: Lane }) {
  const t = lane.track;
  const toggle = (label: string, patch: Partial<Track>): void =>
    updateShort(short.id, label, (s) => ({ ...s, tracks: s.tracks.map((x) => (x.id === t.id ? { ...x, ...patch } : x)) }));
  return (
    <div
      className="sticky left-0 z-10 flex shrink-0 items-center gap-0.5 border-r border-b border-border bg-surface px-2"
      style={{ width: HEADER_W }}
    >
      <span className={cn('w-7 text-[11px] font-semibold', t.kind === 'video' ? 'text-accent-text' : 'text-success')}>{t.name}</span>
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

function TimelineToolbar({ short }: { short: Short }) {
  const tool = useEditor((s) => s.tool);
  const snapping = useEditor((s) => s.snapping);
  const insertMode = useEditor((s) => s.insertMode);
  const pxPerSec = useEditor((s) => s.pxPerSec);
  const hasSelection = useEditor((s) => s.selection.length > 0);
  // Log-scale zoom slider.
  const zoomPos = Math.log(pxPerSec / MIN_PX_PER_SEC) / Math.log(MAX_PX_PER_SEC / MIN_PX_PER_SEC);

  return (
    <div className="flex items-center gap-1 normal-case">
      <span className="mr-2 max-w-40 truncate text-xs font-semibold tracking-normal text-text">{short.name}</span>
      <IconButton label="Select tool (V)" size="sm" active={tool === 'select'} onClick={() => useEditor.setState({ tool: 'select' })}>
        <MousePointer2 size={14} />
      </IconButton>
      <IconButton
        label="Razor tool (C): click a clip to cut it"
        size="sm"
        active={tool === 'razor'}
        onClick={() => useEditor.setState({ tool: 'razor' })}
      >
        <Scissors size={14} />
      </IconButton>
      <div className="mx-1 h-4 w-px bg-border" />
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
          className="h-6 rounded-md bg-surface-2 px-2 text-[11px] font-medium text-muted hover:text-text"
        >
          {insertMode ? 'Insert' : 'Overwrite'}
        </button>
      </Tooltip>
      <div className="mx-1 h-4 w-px bg-border" />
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
      <IconButton label="Link / unlink (Ctrl+L)" size="sm" disabled={!hasSelection} onClick={toggleLinkSelection}>
        <Link2 size={14} />
      </IconButton>
      <IconButton label="Close gaps" size="sm" onClick={closeAllGaps}>
        <ArrowLeftToLine size={14} />
      </IconButton>
      <div className="mx-1 h-4 w-px bg-border" />
      <IconButton label="Zoom out (-)" size="sm" onClick={() => zoomBy(1 / 1.5)}>
        <ZoomOut size={14} />
      </IconButton>
      <input
        type="range"
        min={0}
        max={1}
        step={0.001}
        value={zoomPos}
        aria-label="Timeline zoom"
        className="w-24 accent-[var(--accent)]"
        onChange={(e) =>
          useEditor.setState({ pxPerSec: clampZoom(MIN_PX_PER_SEC * Math.pow(MAX_PX_PER_SEC / MIN_PX_PER_SEC, Number(e.target.value))) })
        }
      />
      <IconButton label="Zoom in (=)" size="sm" onClick={() => zoomBy(1.5)}>
        <ZoomIn size={14} />
      </IconButton>
      <button
        type="button"
        className="h-6 rounded-md px-2 text-[11px] font-medium text-muted hover:bg-surface-3 hover:text-text"
        onClick={zoomToFit}
      >
        Fit
      </button>
    </div>
  );
}

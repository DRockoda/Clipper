import { cn } from '@clipper/ui';
import { useRef, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * A scroll bar under the timeline: an overview of the whole short (the clips as thin bars, the part between the anchors,
 * the playhead) with a window on top that is the part you see. Drag the window to scroll, click the overview to jump
 * there, drag the window's ends to zoom in and out. It is as wide as the clips area, so it lines up with the ruler.
 */

export interface OverviewBar {
  /** Content pixels (at the current zoom). */
  left: number;
  right: number;
  /** 0 for the top track, and so on. */
  row: number;
  kind: 'video' | 'audio' | 'text';
}

interface Props {
  /** Width of the whole content, and of the part that shows, in pixels. */
  contentWidth: number;
  viewLeft: number;
  viewWidth: number;
  /** Left edge in pixels: the width of the track headers, so the bar lines up with the clips. */
  inset: number;
  bars: OverviewBar[];
  rows: number;
  /** Anchors and playhead, content pixels. */
  rangeLeft: number;
  rangeRight: number;
  playhead: number;
  onScroll: (left: number) => void;
  /** Zooms so that `visible` pixels of the *current* zoom are shown from `left`. */
  onZoom: (visible: number, left: number) => void;
}

const MIN_THUMB = 18;

export function TimelineScrollbar({
  contentWidth,
  viewLeft,
  viewWidth,
  inset,
  bars,
  rows,
  rangeLeft,
  rangeRight,
  playhead,
  onScroll,
  onZoom,
}: Props) {
  const track = useRef<HTMLDivElement>(null);
  const grab = useRef<{ mode: 'move' | 'start' | 'end'; x: number; left: number; width: number } | null>(null);
  const total = Math.max(1, contentWidth);
  const trackW = () => track.current?.clientWidth ?? 1;
  const k = () => total / trackW(); // content pixels per track pixel
  const thumbW = Math.min(100, (Math.max(viewWidth, 1) / total) * 100);
  const thumbL = Math.min(100 - thumbW, (viewLeft / total) * 100);
  const canScroll = viewWidth < total - 1;
  const clampLeft = (l: number, w = viewWidth): number => Math.max(0, Math.min(l, total - w));

  const down = (mode: 'move' | 'start' | 'end') => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { mode, x: e.clientX, left: viewLeft, width: viewWidth };
  };
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const g = grab.current;
    if (!g || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const dx = (e.clientX - g.x) * k();
    if (g.mode === 'move') onScroll(clampLeft(g.left + dx, g.width));
    else if (g.mode === 'end') {
      const w = Math.max(MIN_THUMB * k(), Math.min(total - g.left, g.width + dx));
      onZoom(w, g.left);
    } else {
      const right = g.left + g.width;
      const left = Math.max(0, Math.min(right - MIN_THUMB * k(), g.left + dx));
      onZoom(right - left, left);
    }
  };
  const up = () => {
    grab.current = null;
  };
  const jump = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.overview) return;
    const r = track.current!.getBoundingClientRect();
    onScroll(clampLeft(((e.clientX - r.left) / r.width) * total - viewWidth / 2));
  };

  const rowH = 100 / Math.max(rows, 1);
  return (
    <div
      data-timeline-scrollbar
      className="flex h-5 shrink-0 border-t border-border bg-surface select-none"
      aria-label="Timeline scroll bar"
    >
      <div className="shrink-0 border-r border-border" style={{ width: inset }} />
      <div ref={track} data-overview className="relative min-w-0 flex-1 overflow-hidden bg-surface-2" onPointerDown={jump}>
        {bars.map((b, i) => (
          <div
            key={i}
            data-overview
            className={cn(
              'pointer-events-none absolute rounded-[1px]',
              b.kind === 'audio' ? 'bg-(--clip-audio-ink)/45' : b.kind === 'text' ? 'bg-(--clip-text-ink)/45' : 'bg-(--clip-video-ink)/45',
            )}
            style={{
              left: `${(b.left / total) * 100}%`,
              width: `${Math.max(0.2, ((b.right - b.left) / total) * 100)}%`,
              top: `${b.row * rowH + rowH * 0.2}%`,
              height: `${rowH * 0.6}%`,
            }}
          />
        ))}
        <div
          className="pointer-events-none absolute inset-y-0 border-x border-text/40"
          style={{ left: `${(rangeLeft / total) * 100}%`, width: `${Math.max(0.2, ((rangeRight - rangeLeft) / total) * 100)}%` }}
        />
        <div className="pointer-events-none absolute inset-y-0 w-px bg-highlight" style={{ left: `${(playhead / total) * 100}%` }} />
        {canScroll && (
          <div
            data-scroll-thumb
            role="scrollbar"
            aria-orientation="horizontal"
            aria-valuenow={Math.round(thumbL)}
            className="absolute inset-y-0 cursor-grab rounded-sm border border-white/50 bg-white/15 hover:bg-white/25 active:cursor-grabbing"
            style={{ left: `${thumbL}%`, width: `${thumbW}%` }}
            onPointerDown={down('move')}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
          >
            <div
              title="Drag to zoom"
              className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-white/60"
              onPointerDown={down('start')}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            />
            <div
              title="Drag to zoom"
              className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-white/60"
              onPointerDown={down('end')}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            />
          </div>
        )}
      </div>
    </div>
  );
}

import { useRef, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * The scroll bar under the timeline: a plain cyan bar with rounded ends. Drag it to scroll, click the track to jump there,
 * drag its ends to zoom in and out. It is as wide as the clips area, so it lines up with the ruler.
 */

interface Props {
  /** Width of the whole content, and of the part that shows, in pixels. */
  contentWidth: number;
  viewLeft: number;
  viewWidth: number;
  /** Left edge in pixels: the width of the track headers, so the bar lines up with the clips. */
  inset: number;
  onScroll: (left: number) => void;
  /** Zooms so that `visible` pixels of the *current* zoom are shown from `left`. */
  onZoom: (visible: number, left: number) => void;
}

const MIN_THUMB = 18;

export function TimelineScrollbar({ contentWidth, viewLeft, viewWidth, inset, onScroll, onZoom }: Props) {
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

  return (
    <div
      data-timeline-scrollbar
      className="flex h-4 shrink-0 items-center border-t border-border bg-surface select-none"
      aria-label="Timeline scroll bar"
    >
      <div className="shrink-0" style={{ width: inset }} />
      <div ref={track} data-overview className="relative mr-3 h-2 min-w-0 flex-1 rounded-full bg-surface-3" onPointerDown={jump}>
        {canScroll && (
          <div
            data-scroll-thumb
            role="scrollbar"
            aria-orientation="horizontal"
            aria-valuenow={Math.round(thumbL)}
            className="absolute inset-y-0 min-w-6 cursor-grab rounded-full bg-accent hover:brightness-95 active:cursor-grabbing"
            style={{ left: `${thumbL}%`, width: `${thumbW}%` }}
            onPointerDown={down('move')}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
          >
            <div
              title="Drag to zoom"
              className="absolute inset-y-0 left-0 w-2 cursor-ew-resize rounded-l-full"
              onPointerDown={down('start')}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            />
            <div
              title="Drag to zoom"
              className="absolute inset-y-0 right-0 w-2 cursor-ew-resize rounded-r-full"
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

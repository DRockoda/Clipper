import { formatTimecode } from '@clipper/core';
import { cn } from '@clipper/ui';
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * The grab-able parts of the timeline ruler: the short's start and end anchors (drag them to cut the short shorter, with
 * their time on top) and the playhead's flag (click, hold and drag to scrub). Positions are in ruler pixels.
 */

export type AnchorEdge = 'start' | 'end';

export interface AnchorDrag {
  edge: AnchorEdge;
  time: number;
}

/** Height of the strip at the top of the ruler where the anchors and their times sit; the ticks are below it. */
export const RULER_TOP_H = 18;

interface AnchorsProps {
  duration: number;
  /** Where the anchors are now (the whole short unless they were moved). */
  range: { start: number; end: number };
  pxPerSec: number;
  frame: number;
  drag: AnchorDrag | null;
  /** Pointer x in ruler (content) pixels. */
  contentX: (e: { clientX: number; clientY: number }) => number;
  /** Rounds a time to the frame grid and, when snapping is on, to clip edges and the playhead. */
  snap: (time: number, shift: boolean) => number;
  onDrag: (drag: AnchorDrag | null) => void;
  onCommit: (edge: AnchorEdge, time: number) => void;
}

/** The two anchors of the short. Dragging one shows where the cut would land; letting go makes the cut. */
export function ShortAnchors({ duration, range, pxPerSec, frame, drag, contentX, snap, onDrag, onCommit }: AnchorsProps) {
  const grab = useRef<{ edge: AnchorEdge; offset: number; start: number; cancelled: boolean } | null>(null);

  useEffect(() => {
    if (!drag) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      if (grab.current) grab.current.cancelled = true;
      onDrag(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drag, onDrag]);

  if (duration <= 0) return null;

  const timeFor = (edge: AnchorEdge, g: { offset: number }, e: ReactPointerEvent): number => {
    const raw = Math.round(((contentX(e) - g.offset) / pxPerSec) * 1e6);
    const t = snap(Math.max(0, raw), e.shiftKey);
    return edge === 'start' ? Math.min(Math.max(0, t), range.end - frame) : Math.min(Math.max(range.start + frame, t), duration);
  };

  const down = (edge: AnchorEdge) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = edge === 'start' ? range.start : range.end;
    grab.current = { edge, offset: contentX(e) - (at / 1e6) * pxPerSec, start: at, cancelled: false };
    onDrag({ edge, time: at });
  };
  const move = (edge: AnchorEdge) => (e: ReactPointerEvent<HTMLElement>) => {
    if (!grab.current || grab.current.cancelled || grab.current.edge !== edge || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    onDrag({ edge, time: timeFor(edge, grab.current, e) });
  };
  const up = (edge: AnchorEdge) => (e: ReactPointerEvent<HTMLElement>) => {
    const g = grab.current;
    grab.current = null;
    if (!g || g.edge !== edge) return;
    e.stopPropagation();
    if (g.cancelled) return;
    const t = timeFor(edge, g, e);
    onDrag(null);
    if (t !== g.start) onCommit(edge, t);
  };

  const cancel = (): void => {
    grab.current = null;
    onDrag(null);
  };

  const items: Array<{ edge: AnchorEdge; time: number }> = [
    { edge: 'start', time: drag?.edge === 'start' ? drag.time : range.start },
    { edge: 'end', time: drag?.edge === 'end' ? drag.time : range.end },
  ];

  return (
    <>
      {items.map(({ edge, time }) => {
        const x = (time / 1e6) * pxPerSec;
        const active = drag?.edge === edge;
        const label = formatTimecode(time);
        return (
          <div
            key={edge}
            data-anchor={edge}
            role="slider"
            aria-label={edge === 'start' ? 'Short start' : 'Short end'}
            aria-valuetext={label}
            title={
              edge === 'start'
                ? 'Drag to set where the short starts (the rest is kept, greyed out)'
                : 'Drag to set where the short ends (the rest is kept, greyed out)'
            }
            className={cn('absolute top-0 z-30 flex cursor-ew-resize touch-none items-start', edge === 'end' && '-translate-x-full')}
            style={{ left: x, height: RULER_TOP_H + 2, width: 18 }}
            onPointerDown={down(edge)}
            onPointerMove={move(edge)}
            onPointerUp={up(edge)}
            onPointerCancel={cancel}
          >
            <div
              className={cn(
                'h-[18px] w-2 shrink-0 bg-amber-400 shadow',
                edge === 'start' ? 'order-1 rounded-l-none rounded-r-sm' : 'order-2 ml-auto rounded-l-sm',
                active && 'bg-amber-300',
              )}
            />
            <span
              className={cn(
                'tabular absolute top-0 rounded-sm bg-amber-400 px-1 font-mono text-[10px] leading-[14px] font-medium whitespace-nowrap text-black',
                edge === 'start' ? 'left-2.5' : 'right-2.5',
              )}
            >
              {label}
            </span>
          </div>
        );
      })}
    </>
  );
}

interface PlayheadProps {
  x: number;
  scrubbing: boolean;
  label: string;
  rulerHeight: number;
  onGrab: (e: ReactPointerEvent<HTMLElement>, offset: number) => void;
  onMove: (e: ReactPointerEvent<HTMLElement>) => void;
  onRelease: () => void;
}

/**
 * The playhead's flag in the ruler. Its grab area is wide and as tall as the tick strip, so it is easy to catch; the
 * point where you grab it is kept under the pointer (it does not jump to the pointer's centre).
 */
export function PlayheadFlag({ x, scrubbing, label, rulerHeight, onGrab, onMove, onRelease }: PlayheadProps) {
  return (
    <>
      <div
        data-playhead-handle
        role="slider"
        aria-label="Playhead"
        aria-valuetext={label}
        className={cn('group absolute z-20 flex -translate-x-1/2 touch-none justify-center', scrubbing ? 'cursor-grabbing' : 'cursor-grab')}
        style={{ left: x, top: RULER_TOP_H, height: rulerHeight - RULER_TOP_H, width: 28 }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          onGrab(e, e.clientX - (rect.left + rect.width / 2));
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && onMove(e)}
        onPointerUp={onRelease}
        onPointerCancel={onRelease}
      >
        <div className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-highlight" />
        <div
          className={cn(
            'pointer-events-none absolute top-0 h-[18px] w-[14px] bg-highlight transition-transform group-hover:scale-110',
            scrubbing && 'scale-110',
          )}
          style={{ clipPath: 'polygon(0 0, 100% 0, 100% 58%, 50% 100%, 0 58%)' }}
        />
      </div>
      {scrubbing && (
        <span
          className="tabular pointer-events-none absolute z-30 -translate-x-1/2 rounded-sm bg-highlight px-1 font-mono text-[10px] leading-[14px] whitespace-nowrap text-white"
          style={{ left: x, top: 0 }}
        >
          {label}
        </span>
      )}
    </>
  );
}

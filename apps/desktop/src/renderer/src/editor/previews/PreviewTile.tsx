import { cn, Tooltip } from '@clipper/ui';
import { useEffect, useRef, useState } from 'react';
import { TILE } from './engine';
import { movingFootage, pauseFootage, stillFootage, type Footage } from './footage';
import { dragHint } from '../drag-hint';

/** Draws the tile's picture `seconds` into its hover loop; null is the picture it rests on. */
export type TilePainter = (target: CanvasRenderingContext2D, footage: Footage, seconds: number | null) => void;

/** A tile of the Effects and Transitions lists: a picture that plays while the pointer is on it. */
export function PreviewTile({
  name,
  description,
  label,
  paint,
  active,
  dragType,
  dragValue,
}: {
  name: string;
  description: string;
  /** The tile's name for screen readers. */
  label: string;
  paint: TilePainter;
  active?: boolean;
  dragType?: string;
  dragValue?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState(false);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    let off = false;
    let raf = 0;
    if (!hover) {
      void stillFootage().then((f) => {
        if (off) return;
        paint(ctx, f, null);
        ctx.canvas.dataset.drawn = 'still';
      });
    } else {
      void movingFootage().then((f) => {
        const begin = performance.now();
        const tick = (): void => {
          if (off) return;
          paint(ctx, f, (performance.now() - begin) / 1000);
          ctx.canvas.dataset.drawn = 'moving';
          raf = requestAnimationFrame(tick);
        };
        tick();
      });
    }
    return () => {
      off = true;
      cancelAnimationFrame(raf);
      if (hover) pauseFootage();
    };
  }, [hover, paint]);

  return (
    <Tooltip content={description}>
      <button
        type="button"
        draggable={!!dragType}
        onDragStart={(e) => {
          if (!dragType) return;
          e.dataTransfer.setData(dragType, dragValue ?? '');
          e.dataTransfer.effectAllowed = 'copy';
        }}
        onClick={() => dragHint(dragType)}
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        aria-label={label}
        aria-pressed={active}
        className="block w-full cursor-grab text-left"
      >
        <canvas
          ref={canvas}
          width={TILE.width}
          height={TILE.height}
          className={cn('w-full rounded-md bg-surface-3', active ? 'ring-2 ring-accent' : 'ring-1 ring-border hover:ring-border-strong')}
          style={{ aspectRatio: `${TILE.width} / ${TILE.height}` }}
        />
        <span className="mt-1 block truncate px-0.5 text-xs font-medium text-text">{name}</span>
      </button>
    </Tooltip>
  );
}

import { cn, Tooltip } from '@clipper/ui';
import { useEffect, useRef } from 'react';
import { TILE } from './engine';
import type { SoundPicture } from './sound';
import { dragHint } from '../drag-hint';

/** Heights of `buffer`'s sound in `count` slices, 0…1 against full scale. */
function peaks(buffer: AudioBuffer, count: number): number[] {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const step = Math.floor(buffer.length / count);
  return Array.from({ length: count }, (_, i) => {
    let top = 0;
    for (const data of channels) for (let j = i * step; j < (i + 1) * step; j += 4) top = Math.max(top, Math.abs(data[j] ?? 0));
    return Math.min(1, top);
  });
}

/** The waveform, one colour per side of a transition. */
function draw(ctx: CanvasRenderingContext2D, sound: SoundPicture): void {
  const { width, height } = ctx.canvas;
  const colours = [getComputedStyle(ctx.canvas).getPropertyValue('--accent-text').trim() || '#a995ff', '#4fd1b5'];
  ctx.clearRect(0, 0, width, height);
  // Whole pixels and solid colours, so the bars stay sharp.
  const bars = 64;
  const slot = Math.floor(width / bars);
  const wide = sound.length > 1 ? Math.floor(slot / 2) : slot - 1;
  sound.forEach((part, side) => {
    ctx.fillStyle = colours[side % colours.length]!;
    peaks(part, bars).forEach((p, i) => {
      const half = Math.max(1, Math.round((Math.pow(p, 0.7) * height * 0.86) / 2));
      ctx.fillRect(i * slot + side * wide, height / 2 - half, wide, half * 2);
    });
  });
}

/** A tile of the sound lists: the waveform of what the effect does to a voice. It is a picture only; nothing plays. */
export function SoundTile({
  name,
  description,
  label,
  sound,
  active,
  dragType,
  dragValue,
}: {
  name: string;
  description: string;
  /** The tile's name for screen readers. */
  label: string;
  sound: () => Promise<SoundPicture>;
  active?: boolean;
  dragType?: string;
  dragValue?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    let off = false;
    void sound().then((s) => {
      if (off) return;
      draw(ctx, s);
      ctx.canvas.dataset.drawn = 'still';
    });
    return () => {
      off = true;
    };
  }, [sound]);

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
        aria-label={label}
        aria-pressed={active}
        className="block w-full cursor-grab text-left"
      >
        <canvas
          ref={canvas}
          width={TILE.width}
          height={TILE.height / 2}
          className={cn('w-full rounded-md bg-surface-2', active ? 'ring-2 ring-accent' : 'ring-1 ring-border hover:ring-border-strong')}
          style={{ aspectRatio: `${TILE.width} / ${TILE.height / 2}` }}
        />
        <span className="mt-1 block truncate px-0.5 text-xs font-medium text-text">{name}</span>
      </button>
    </Tooltip>
  );
}

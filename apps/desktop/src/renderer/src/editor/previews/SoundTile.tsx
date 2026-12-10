import { cn, Tooltip } from '@clipper/ui';
import { useEffect, useRef, useState } from 'react';
import { TILE } from './engine';
import type { SoundPicture } from './sound';

let speaker: AudioContext | null = null;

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

/** The waveform (one colour per side of a transition), and a line where the sound has got to. */
function draw(ctx: CanvasRenderingContext2D, sound: SoundPicture, at: number | null): void {
  const { width, height } = ctx.canvas;
  const css = getComputedStyle(ctx.canvas);
  const colours = [css.getPropertyValue('--accent-text').trim() || '#a995ff', '#4fd1b5'];
  ctx.clearRect(0, 0, width, height);
  // Whole pixels and solid colours, so a tile looks exactly the same every time it comes to rest.
  const bars = 64;
  const slot = Math.floor(width / bars);
  const wide = sound.parts.length > 1 ? Math.floor(slot / 2) : slot - 1;
  sound.parts.forEach((part, side) => {
    ctx.fillStyle = colours[side % colours.length]!;
    peaks(part, bars).forEach((p, i) => {
      const half = Math.max(1, Math.round((Math.pow(p, 0.7) * height * 0.86) / 2));
      ctx.fillRect(i * slot + side * wide, height / 2 - half, wide, half * 2);
    });
  });
  if (at !== null) {
    ctx.fillStyle = css.color;
    ctx.fillRect(Math.round(at * width), 4, 2, height - 8);
  }
}

/** A tile of the sound lists: the waveform of what the effect does to a voice, played while the pointer is on it. */
export function SoundTile({
  name,
  description,
  label,
  sound,
  active,
  dragType,
  dragValue,
  onAdd,
}: {
  name: string;
  description: string;
  /** What a click does, for screen readers. */
  label: string;
  sound: () => Promise<SoundPicture>;
  active?: boolean;
  dragType?: string;
  dragValue?: string;
  onAdd: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState(false);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    let off = false;
    let raf = 0;
    let timer = 0;
    let source: AudioBufferSourceNode | null = null;
    void sound().then((s) => {
      if (off) return;
      draw(ctx, s, null);
      ctx.canvas.dataset.drawn = 'still';
      if (!hover) return;
      // A short pause, so sweeping the pointer across the list stays quiet.
      timer = window.setTimeout(() => {
        speaker ??= new AudioContext();
        void speaker.resume();
        const out = speaker.createGain();
        out.gain.value = 0.5;
        out.connect(speaker.destination);
        source = speaker.createBufferSource();
        source.buffer = s.mix;
        source.loop = true;
        source.connect(out);
        const begin = speaker.currentTime;
        source.start();
        const tick = (): void => {
          if (off) return;
          draw(ctx, s, ((speaker!.currentTime - begin) % s.mix.duration) / s.mix.duration);
          ctx.canvas.dataset.drawn = 'moving';
          raf = requestAnimationFrame(tick);
        };
        tick();
      }, 200);
    });
    return () => {
      off = true;
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
      source?.stop();
      source?.disconnect();
    };
  }, [hover, sound]);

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
        onClick={onAdd}
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        aria-label={label}
        aria-pressed={active}
        className="block w-full cursor-pointer text-left"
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

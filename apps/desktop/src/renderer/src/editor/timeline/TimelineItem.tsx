import { dbToGain } from '@clipper/playback';
import type { Item, MediaAsset } from '@clipper/core';
import { cn } from '@clipper/ui';
import { Link2, Music } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';
import type { FilmstripSummary } from '../../../../shared/ipc';
import type { MediaRuntime } from '../../state/editor';
import { tilePosition } from '../MediaPanel';
import { drawWaveform, loadPeaks } from './peaks';

export interface ItemViewProps {
  item: Item;
  media: MediaAsset | undefined;
  runtime: MediaRuntime | undefined;
  pxPerSec: number;
  height: number;
  selected: boolean;
  locked: boolean;
  /** Visible horizontal range of the timeline, in timeline pixels. */
  viewLeft: number;
  viewRight: number;
}

/** One clip on the timeline: filmstrip for video, waveform for audio. Only the visible part is drawn. */
export const TimelineItemView = memo(function TimelineItemView({
  item,
  media,
  runtime,
  pxPerSec,
  height,
  selected,
  locked,
  viewLeft,
  viewRight,
}: ItemViewProps) {
  const left = (item.start / 1e6) * pxPerSec;
  const width = Math.max(2, (item.duration / 1e6) * pxPerSec);
  // Part of the clip that is on screen, relative to the clip.
  const visFrom = Math.max(0, viewLeft - left);
  const visTo = Math.min(width, viewRight - left);
  const offline = runtime?.status === 'offline' || !media;
  const name = media?.name ?? 'Missing media';
  const isVideo = item.type === 'video';

  return (
    <div
      data-item-id={item.id}
      className={cn(
        'absolute top-0.5 overflow-hidden rounded-[5px] border text-[10px] leading-none text-white select-none',
        isVideo ? 'bg-[#3b2f80]' : 'bg-[#155e4a]',
        selected ? 'border-white ring-1 ring-white/80' : isVideo ? 'border-[#6e4fff]/70' : 'border-[#31c48d]/60',
        offline && 'bg-[repeating-linear-gradient(45deg,#5b1d1d,#5b1d1d_6px,#401414_6px,#401414_12px)]',
        locked && 'opacity-60',
      )}
      style={{ left, width, height: height - 4 }}
    >
      {visTo > visFrom && item.type === 'video' && runtime?.summary?.filmstrip && media && (
        <Filmstrip
          film={runtime.summary.filmstrip}
          sourceIn={item.sourceIn / 1e6}
          duration={item.duration / 1e6}
          width={width}
          height={height - 6}
          visFrom={visFrom}
          visTo={visTo}
          still={media.kind === 'image'}
        />
      )}
      {visTo > visFrom && item.type === 'video' && media?.kind === 'image' && runtime?.summary && (
        <div
          className="absolute inset-y-0 bg-repeat-x opacity-80"
          style={{ left: 0, right: 0, backgroundImage: `url("${runtime.summary.playable.url}")`, backgroundSize: 'auto 100%' }}
        />
      )}
      {visTo > visFrom && item.type === 'audio' && runtime?.summary?.peaks && (
        <Waveform
          url={runtime.summary.peaks.url}
          peaksPerSecond={runtime.summary.peaksPerSecond}
          sourceIn={item.sourceIn / 1e6}
          pxPerSec={pxPerSec}
          height={height - 6}
          visFrom={visFrom}
          visTo={visTo}
          gain={dbToGain(item.volumeDb)}
        />
      )}
      <div
        className="pointer-events-none absolute top-0 flex max-w-full items-center gap-1 rounded-br bg-black/45 px-1 py-0.5"
        style={{ left: Math.min(Math.max(0, visFrom), Math.max(0, width - 40)) }}
      >
        {item.linkGroupId && <Link2 size={9} className="shrink-0 opacity-80" />}
        {item.type === 'audio' && <Music size={9} className="shrink-0 opacity-80" />}
        <span className="truncate">{offline ? `${name} (offline)` : name}</span>
        {item.type === 'audio' && item.volumeDb !== 0 && (
          <span className="opacity-70">
            {item.volumeDb > 0 ? '+' : ''}
            {item.volumeDb.toFixed(1)} dB
          </span>
        )}
      </div>
      {/* Trim handles: hit areas are handled by the timeline, these just show where they are. */}
      <div className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-white/0 group-hover:bg-white/20" />
    </div>
  );
});

function Filmstrip({
  film,
  sourceIn,
  duration,
  width,
  height,
  visFrom,
  visTo,
  still,
}: {
  film: FilmstripSummary;
  sourceIn: number;
  duration: number;
  width: number;
  height: number;
  visFrom: number;
  visTo: number;
  still: boolean;
}) {
  if (still) return null;
  const thumbW = Math.max(8, (height * film.thumbWidth) / film.thumbHeight);
  const first = Math.floor(visFrom / thumbW);
  const last = Math.ceil(visTo / thumbW);
  const tiles: React.ReactNode[] = [];
  for (let i = first; i < last && i - first < 200; i++) {
    const x = i * thumbW;
    // Source time at the middle of this thumbnail slot.
    const t = sourceIn + ((x + thumbW / 2) / width) * duration;
    const index = Math.min(film.count - 1, Math.max(0, Math.floor(t / film.intervalSec)));
    tiles.push(
      <div
        key={i}
        className="absolute top-0 bg-no-repeat"
        style={{
          left: x,
          width: thumbW,
          height,
          backgroundImage: `url("${film.image.url}")`,
          backgroundSize: `${film.cols * 100}% ${film.rows * 100}%`,
          backgroundPosition: tilePosition(film, index),
        }}
      />,
    );
  }
  return <div className="absolute inset-y-0 left-0 opacity-90">{tiles}</div>;
}

function Waveform({
  url,
  peaksPerSecond,
  sourceIn,
  pxPerSec,
  height,
  visFrom,
  visTo,
  gain,
}: {
  url: string;
  peaksPerSecond: number;
  sourceIn: number;
  pxPerSec: number;
  height: number;
  visFrom: number;
  visTo: number;
  gain: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Draw a little beyond the visible part, in 512 px steps, so scrolling rarely needs a redraw.
  const step = 512;
  const from = Math.max(0, Math.floor((visFrom - step / 2) / step) * step);
  const to = Math.ceil((visTo + step / 2) / step) * step;
  const w = Math.max(1, Math.min(8192, to - from));

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(height * dpr);
    void loadPeaks(url).then((peaks) => {
      if (cancelled) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawWaveform(
        ctx,
        peaks,
        peaksPerSecond,
        sourceIn + from / pxPerSec,
        sourceIn + (from + w) / pxPerSec,
        w,
        height,
        'rgba(180, 255, 220, 0.75)',
        gain,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [url, peaksPerSecond, sourceIn, pxPerSec, height, from, w, gain]);

  return <canvas ref={canvasRef} className="pointer-events-none absolute top-0.5" style={{ left: from, width: w, height }} />;
}

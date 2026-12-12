import { dbToGain } from '@clipper/playback';
import { keyframeTimes, layoutLabel, type Item, type MediaAsset, effectDef, isColourTool } from '@clipper/core';
import { cn } from '@clipper/ui';
import { Link2, Music, Shapes, Snowflake, Type } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';
import type { FilmstripSummary } from '../../../../shared/ipc';
import type { MediaRuntime } from '../../state/editor';
import { tilePosition } from '../MediaPanel';
import { drawWaveform, loadPeaks } from './peaks';

/** What a clip is, so each kind has a colour of its own on the timeline. */
export type ClipKind = 'video' | 'image' | 'audio' | 'music' | 'text' | 'card' | 'shape' | 'preset';

export const CLIP_COLORS: Record<ClipKind, string> = {
  video: 'var(--clip-video)',
  image: 'var(--clip-image)',
  audio: 'var(--clip-audio)',
  music: 'var(--clip-music)',
  text: 'var(--clip-text)',
  card: 'var(--clip-card)',
  shape: 'var(--clip-shape)',
  preset: 'var(--clip-preset)',
};

/** The dark shade of each kind's colour, for its name and waveform. */
export const CLIP_INKS: Record<ClipKind, string> = {
  video: 'var(--clip-video-ink)',
  image: 'var(--clip-image-ink)',
  audio: 'var(--clip-audio-ink)',
  music: 'var(--clip-music-ink)',
  text: 'var(--clip-text-ink)',
  card: 'var(--clip-card-ink)',
  shape: 'var(--clip-shape-ink)',
  preset: 'var(--clip-preset-ink)',
};

export function clipKind(item: Item, media: MediaAsset | undefined): ClipKind {
  // Words and cards a preset or template brought in are marked as its own.
  if (item.type === 'text') return item.slotId ? 'preset' : !item.card ? 'text' : item.card.kind === 'shape' ? 'shape' : 'card';
  if (item.mediaId.startsWith('slot:')) return 'preset';
  if (item.type === 'audio') return media?.kind === 'audio' ? 'music' : 'audio';
  return media?.kind === 'image' ? 'image' : 'video';
}

/** Sound clips keep their bars below the name; pictures run under it. */
const STRIP_H = 18;

export interface ItemViewProps {
  item: Item;
  media: MediaAsset | undefined;
  runtime: MediaRuntime | undefined;
  pxPerSec: number;
  height: number;
  selected: boolean;
  /** An effect, filter or sound is being dragged over it: it lights up. */
  target?: boolean;
  locked: boolean;
  /** Visible horizontal range of the timeline, in timeline pixels. */
  viewLeft: number;
  viewRight: number;
}

/** One clip on the timeline: filmstrip for video, waveform for audio, the words for text. Only the visible part is drawn. */
export const TimelineItemView = memo(function TimelineItemView({
  item,
  media,
  runtime,
  pxPerSec,
  height,
  selected,
  target = false,
  locked,
  viewLeft,
  viewRight,
}: ItemViewProps) {
  const left = (item.start / 1e6) * pxPerSec;
  const width = Math.max(2, (item.duration / 1e6) * pxPerSec);
  // Part of the clip that is on screen, relative to the clip.
  const visFrom = Math.max(0, viewLeft - left);
  const visTo = Math.min(width, viewRight - left);
  const isText = item.type === 'text';
  const offline = !isText && (runtime?.status === 'offline' || !media);
  const credit = media?.credit;
  // Music from the library reads as "Title · Artist".
  const name = isText
    ? item.content.replace(/\s+/g, ' ').trim() || 'Text'
    : credit?.title
      ? [credit.title, credit.creator].filter(Boolean).join(' · ')
      : (media?.name ?? 'Missing media');
  const badges = clipBadges(item);
  const keyframes = selected ? keyframeTimes(item).filter((t) => t >= 0 && t <= item.duration) : [];
  const kind = clipKind(item, media);
  const fullH = Math.max(0, height - 6);
  const bodyH = Math.max(0, fullH - STRIP_H);

  return (
    <div
      data-item-id={item.id}
      data-clip-kind={kind}
      data-drop-target={target || undefined}
      className={cn(
        'absolute top-[3px] overflow-hidden rounded-[4px] text-[10px] leading-none text-(--ink) select-none',
        offline && 'bg-[repeating-linear-gradient(45deg,#f3b4b4,#f3b4b4_6px,#e99a9a_6px,#e99a9a_12px)]',
        locked && 'opacity-60',
        selected && 'z-[3] shadow-[0_6px_18px_rgba(0,0,0,0.35)]',
        target && 'z-[4] animate-glow',
      )}
      style={
        {
          left,
          width,
          height: height - 6,
          backgroundColor: offline ? undefined : CLIP_COLORS[kind],
          '--fill': CLIP_COLORS[kind],
          '--ink': CLIP_INKS[kind],
        } as React.CSSProperties
      }
    >
      {visTo > visFrom && item.type === 'video' && (
        <div className="absolute inset-x-0 top-0 overflow-hidden" style={{ height: fullH }}>
          {runtime?.summary?.filmstrip && media && (
            <Filmstrip
              film={runtime.summary.filmstrip}
              sourceIn={item.sourceIn / 1e6}
              duration={item.duration / 1e6}
              width={width}
              height={fullH}
              visFrom={visFrom}
              visTo={visTo}
              still={media.kind === 'image'}
            />
          )}
          {media?.kind === 'image' && runtime?.summary && (
            <div
              className="absolute inset-0 bg-repeat-x"
              style={{ backgroundImage: `url("${runtime.summary.playable.url}")`, backgroundSize: 'auto 100%' }}
            />
          )}
        </div>
      )}
      {visTo > visFrom && item.type === 'audio' && runtime?.summary?.peaks && (
        <div className="absolute inset-x-0" style={{ top: STRIP_H, height: bodyH }}>
          <Waveform
            url={runtime.summary.peaks.url}
            peaksPerSecond={runtime.summary.peaksPerSecond}
            sourceIn={item.sourceIn / 1e6}
            pxPerSec={pxPerSec}
            height={bodyH}
            visFrom={visFrom}
            visTo={visTo}
            gain={dbToGain(item.volumeDb)}
          />
        </div>
      )}
      {item.type === 'audio' && (item.fadeIn > 0 || item.fadeOut > 0) && (
        <Fades width={width} height={height - 6} fadeIn={(item.fadeIn / 1e6) * pxPerSec} fadeOut={(item.fadeOut / 1e6) * pxPerSec} />
      )}
      {/* The name is a small capsule at the top left of the clip; its words stay in view as you scroll. */}
      <div
        data-clip-name
        className={cn(
          'pointer-events-none absolute top-1 flex h-4 items-center gap-1 rounded-full px-2 font-semibold shadow-sm',
          selected ? 'bg-primary text-on-primary' : 'bg-white/90 text-(--ink)',
        )}
        style={{
          left: Math.min(Math.max(0, visFrom), Math.max(0, width - 40)) + 4,
          maxWidth: Math.max(0, width - 8),
        }}
      >
        {item.linkGroupId && <Link2 size={9} className="shrink-0" />}
        {item.type === 'audio' && <Music size={10} className="shrink-0" />}
        {isText && (item.card ? <Shapes size={9} className="shrink-0" /> : <Type size={9} className="shrink-0" />)}
        <span className="truncate">{offline ? `${name} (offline)` : name}</span>
        {item.type === 'audio' && item.volumeDb !== 0 && (
          <span className="opacity-70">
            {item.volumeDb > 0 ? '+' : ''}
            {item.volumeDb.toFixed(1)} dB
          </span>
        )}
        {badges.map((b) => (
          <span key={b} className="flex shrink-0 items-center gap-0.5 rounded-full bg-black/10 px-1 text-[9px]">
            {b === 'Freeze' && <Snowflake size={8} />}
            {b}
          </span>
        ))}
      </div>
      {/* The outline is drawn over the pictures, so the selected clip is plain to see. */}
      <div
        className={cn(
          'pointer-events-none absolute inset-0 rounded-[4px]',
          selected
            ? 'border-[3px] border-highlight shadow-[inset_0_0_0_1px_#fff,0_0_0_2px_color-mix(in_srgb,var(--highlight)_35%,transparent)]'
            : 'border border-[color-mix(in_srgb,var(--ink)_28%,transparent)]',
        )}
      />
      {keyframes.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0.5 h-2">
          {keyframes.map((t) => (
            <div
              key={t}
              className="absolute top-0 size-1.5 -translate-x-1/2 rotate-45 border border-black/60 bg-white"
              style={{ left: (t / 1e6) * pxPerSec }}
            />
          ))}
        </div>
      )}
    </div>
  );
});

/** Short labels for what's been done to a clip: layout, speed, freeze frame, effects. */
function clipBadges(item: Item): string[] {
  const out: string[] = [];
  if (item.type !== 'text') {
    if (item.type === 'video' && item.layout) out.push(layoutLabel(item.layout));
    if (item.type === 'video' && item.masks.some((m) => m.enabled)) out.push('Mask');
    if (item.type === 'video' && item.freeze) out.push('Freeze');
    else if (item.speed !== 1) out.push(`${Math.round(item.speed * 100) / 100}×`);
  }
  if (item.type !== 'audio') {
    const active = item.effects.filter((e) => e.enabled && !effectDef(e.type)?.hidden && !isColourTool(e.type)).length;
    if (item.effects.some((e) => e.enabled && isColourTool(e.type))) out.push('Colour');
    if (active) out.push(`fx${active > 1 ? ` ${active}` : ''}`);
  }
  return out;
}

/** Volume ramps drawn over an audio clip's start and end. */
function Fades({ width, height, fadeIn, fadeOut }: { width: number; height: number; fadeIn: number; fadeOut: number }) {
  return (
    <svg className="pointer-events-none absolute inset-0" width={width} height={height}>
      {fadeIn > 0 && (
        <>
          <polygon points={`0,0 ${fadeIn},0 0,${height}`} fill="rgba(0,0,0,0.35)" />
          <line x1={0} y1={height} x2={fadeIn} y2={0} stroke="rgba(255,255,255,0.7)" strokeWidth={1} />
        </>
      )}
      {fadeOut > 0 && (
        <>
          <polygon points={`${width - fadeOut},0 ${width},0 ${width},${height}`} fill="rgba(0,0,0,0.35)" />
          <line x1={width - fadeOut} y1={0} x2={width} y2={height} stroke="rgba(255,255,255,0.7)" strokeWidth={1} />
        </>
      )}
    </svg>
  );
}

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
  return <div className="absolute inset-y-0 left-0">{tiles}</div>;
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
        getComputedStyle(canvas).color,
        gain,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [url, peaksPerSecond, sourceIn, pxPerSec, height, from, w, gain]);

  // The canvas's own text colour is the clip's ink, which is what the bars are drawn in.
  return <canvas ref={canvasRef} className="pointer-events-none absolute top-0 text-(--ink)" style={{ left: from, width: w, height }} />;
}

import { isFacecam, isFramed, layoutModeInfo, LAYOUT_CHOICES, type LayoutMode } from '@clipper/core';
import { cn, InfoTip } from '@clipper/ui';
import { activeShort, useEditor } from '../state/editor';
import { applyShortLayout, layoutModeOf, layoutTargets } from '../state/layout-edit';
import { previewPhoto } from './templates/preview-photos';

/** Little pictures of the arrangements: the windows as boxes on a vertical frame. */
const PICTURES: Record<string, Array<[number, number, number, number]>> = {
  normal: [[0, 0, 1, 1]],
  stack: [
    [0, 0, 1, 0.49],
    [0, 0.51, 1, 0.49],
  ],
  side: [
    [0, 0, 0.49, 1],
    [0.51, 0, 0.49, 1],
  ],
  custom: [
    [0.08, 0.1, 0.5, 0.45],
    [0.42, 0.45, 0.5, 0.45],
  ],
  stack3: [
    [0, 0, 1, 0.32],
    [0, 0.34, 1, 0.32],
    [0, 0.68, 1, 0.32],
  ],
  facecam: [
    [0, 0, 1, 0.35],
    [0, 0.37, 1, 0.63],
  ],
  grid3: [
    [0, 0, 1, 0.49],
    [0, 0.51, 0.49, 0.49],
    [0.51, 0.51, 0.49, 0.49],
  ],
  grid4: [
    [0, 0, 0.49, 0.49],
    [0.51, 0, 0.49, 0.49],
    [0, 0.51, 0.49, 0.49],
    [0.51, 0.51, 0.49, 0.49],
  ],
  pip: [
    [0, 0, 1, 1],
    [0.52, 0.56, 0.4, 0.3],
  ],
};

/** Where a window's number sits: its top left corner, kept clear of the frame's own. */
function Badge({ n, x, y }: { n: number; x: number; y: number }) {
  return (
    <span
      className="absolute grid size-4 place-items-center rounded-full bg-white text-[9px] leading-none font-bold text-neutral-900 shadow"
      style={{ left: `calc(${x * 100}% + 3px)`, top: `calc(${y * 100}% + 3px)` }}
    >
      {n}
    </span>
  );
}

/**
 * The layout as the short will show it: the windows apart from each other by a dark seam, each numbered in the order
 * they are listed in Properties. The pictures stand in for the video.
 */
function Picture({ name }: { name: keyof typeof PICTURES }) {
  const boxes = PICTURES[name]!;
  const photos = boxes.map((_, i) => previewPhoto(`layout-${name}-${i + 1}`));
  const real = photos.every((p) => p !== null);
  // A window lying over another one gets a white edge, so it reads as being on top.
  const floating = (i: number): boolean => i > 0 && (name === 'pip' || name === 'custom');
  return (
    <div className="aspect-[3/4] w-full rounded-lg bg-(--layout-frame) p-[3px]" aria-hidden data-layout-photos={real || undefined}>
      <div className="relative size-full overflow-hidden rounded-[5px]">
        {boxes.map(([x, y, w, h], i) => {
          const style = { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` };
          const edge = floating(i) ? 'rounded-md border-2 border-white shadow-md' : 'rounded-[3px]';
          return real ? (
            <img key={i} src={photos[i]!} alt="" draggable={false} className={cn('absolute object-cover', edge)} style={style} />
          ) : (
            <span key={i} className={cn('absolute', edge, i === 0 ? 'bg-(--clip-video)' : 'bg-(--clip-image)')} style={style} />
          );
        })}
        {boxes.length > 1 && boxes.map(([x, y], i) => <Badge key={i} n={i + 1} x={x} y={y} />)}
      </div>
    </div>
  );
}

/**
 * The arrangements of the video's windows: Normal (one picture) and the layouts that split it. One click puts the layout on the
 * clips (the selected ones, or all of them) and shows it in the preview; a canvas preset is taken off first, so the two never clash.
 * What each frame shows and how it looks is set in Properties.
 */
export function LayoutsGallery() {
  const short = useEditor((s) => activeShort(s));
  const selection = useEditor((s) => s.selection);
  const targets = layoutTargets(short, selection);
  const enabled = targets.length > 0;
  const framed = isFramed(short);
  const current = framed ? null : layoutModeOf(targets);
  // "Face cam + screen" is a stacked layout of its own: it is on only when the clips have it, and "2 stacked" only when they don't.
  const facecam = current === 'stack' && targets.every((x) => isFacecam(x.layout));
  const tiles: Array<{ id: string; mode: LayoutMode | 'normal' | 'facecam'; label: string; hint: string }> = [
    { id: 'normal', mode: 'normal', label: 'Normal', hint: 'One picture, no layout' },
    ...LAYOUT_CHOICES.map((mode) => ({ id: mode, mode, label: layoutModeInfo(mode).label, hint: layoutModeInfo(mode).hint })),
  ];
  tiles.splice(2, 0, { id: 'facecam', mode: 'facecam', label: 'Face cam + screen', hint: 'Your camera on top, the game or screen below' });
  return (
    <div className="space-y-2 p-2" data-layouts-gallery>
      <div className="flex items-center justify-between px-0.5">
        <span className="text-xs font-semibold text-text">Split the video</span>
        <InfoTip
          label="layouts"
          points={[
            'Click a layout to put it on the video.',
            'Numbers are the windows, as listed in Properties.',
            'Draw frames there to choose what each one shows.',
          ]}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        {tiles.map((t) => {
          const on =
            t.mode === 'normal'
              ? !framed && current === null && targets.every((x) => !x.layout)
              : t.mode === 'facecam'
                ? facecam
                : current === t.mode && !(t.mode === 'stack' && facecam);
          const active = enabled && on;
          return (
            <button
              key={t.id}
              type="button"
              data-layout-tile={t.id}
              aria-label={`Layout ${t.label}`}
              aria-pressed={active}
              title={t.hint}
              disabled={!enabled}
              onClick={() => applyShortLayout(t.mode)}
              className={cn(
                'flex flex-col gap-1.5 rounded-xl border-2 bg-surface-2 p-1.5 text-left transition-[border-color,transform] enabled:hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60',
                active ? 'border-accent' : 'border-transparent enabled:hover:border-border-strong',
              )}
            >
              <Picture name={t.id} />
              <span className="px-0.5 pb-0.5 text-center text-xs font-semibold text-text">{t.label}</span>
            </button>
          );
        })}
      </div>
      {!enabled && <p className="text-[11px] text-subtle">Add a video to the timeline to give it a layout.</p>}
    </div>
  );
}

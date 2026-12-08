import { isFramed, layoutModeInfo, LAYOUT_CHOICES, type LayoutMode } from '@clipper/core';
import { cn } from '@clipper/ui';
import { activeShort, useEditor } from '../state/editor';
import { applyShortLayout, layoutModeOf, layoutTargets } from '../state/layout-edit';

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
  pip: [
    [0, 0, 1, 1],
    [0.52, 0.56, 0.4, 0.3],
  ],
};

function Picture({ name }: { name: keyof typeof PICTURES }) {
  const boxes = PICTURES[name]!;
  return (
    <svg viewBox="0 0 60 80" className="aspect-[3/4] w-full rounded-md bg-surface" aria-hidden>
      {boxes.map(([x, y, w, h], i) => (
        <rect
          key={i}
          x={x * 60}
          y={y * 80}
          width={w * 60}
          height={h * 80}
          rx={name === 'pip' && i === 1 ? 5 : name === 'custom' ? 3 : 1}
          className={i === 0 ? 'fill-accent/40' : 'fill-accent/80'}
          stroke="var(--color-surface)"
          strokeWidth={name === 'pip' && i === 1 ? 1.5 : 0}
        />
      ))}
    </svg>
  );
}

/**
 * The arrangements of the video's windows: Normal (one picture) and the layouts that split it. One click puts the layout on the
 * clips (the selected ones, or all of them) and shows it in the preview; a canvas preset is taken off first, so the two never clash.
 * What each frame shows and how it looks is set in the Inspector.
 */
export function LayoutsGallery() {
  const short = useEditor((s) => activeShort(s));
  const selection = useEditor((s) => s.selection);
  const targets = layoutTargets(short, selection);
  const enabled = targets.length > 0;
  const framed = isFramed(short);
  const current = framed ? null : layoutModeOf(targets);
  const tiles: Array<{ id: string; mode: LayoutMode | 'normal'; label: string; hint: string }> = [
    { id: 'normal', mode: 'normal', label: 'Normal', hint: 'One picture, no layout' },
    ...LAYOUT_CHOICES.map((mode) => ({ id: mode, mode, label: layoutModeInfo(mode).label, hint: layoutModeInfo(mode).hint })),
  ];
  return (
    <div className="space-y-2 p-2" data-layouts-gallery>
      <p className="text-[11px] leading-snug text-subtle">
        Split the video into windows. Pick one here, then redraw or reset the frames in the Inspector.
      </p>
      <div className="grid grid-cols-2 gap-2">
        {tiles.map((t) => {
          const active =
            enabled && (t.mode === 'normal' ? !framed && current === null && targets.every((x) => !x.layout) : current === t.mode);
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
                'flex flex-col gap-1 rounded-lg border bg-surface-2 p-1.5 text-left hover:border-border-strong disabled:cursor-not-allowed disabled:opacity-60',
                active ? 'border-accent' : 'border-border',
              )}
            >
              <Picture name={t.id} />
              <span className="px-0.5 text-xs font-medium text-text">{t.label}</span>
            </button>
          );
        })}
      </div>
      {!enabled && <p className="text-[11px] text-subtle">Add a video to the timeline to give it a layout.</p>}
    </div>
  );
}

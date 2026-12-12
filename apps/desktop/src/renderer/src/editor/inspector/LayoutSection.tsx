import {
  addRegion,
  layoutLabel,
  makeCustom,
  moveRegion,
  regionPath,
  removeRegion,
  setLayoutBackground,
  setLayoutParams,
  updateRegion,
  type LayoutBackground,
  type LayoutParams,
  type PipCorner,
  type VideoItem,
} from '@clipper/core';
import { Button, cn, IconButton } from '@clipper/ui';
import { Check, Crop, LayoutPanelTop, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { activeShort, mediaAsset, useEditor } from '../../state/editor';
import {
  doneEditingSource,
  editSourceRects,
  endContentEdit,
  resetAllFrames,
  resetFrame,
  selectRegion,
  showLibraryHalf,
  useLayoutEdit,
} from '../../state/layout-edit';
import { openSideTab } from '../SidePanel';
import { ColorField, SlotNumber, Section, SliderRow, SelectRow, SwitchRow } from '../controls';
import { EaseControl, KeyedNumber, useItemEdit, BlurFillControls } from './fields';

/** Colours that tell the speakers' rectangles apart (the same on the source frame, the canvas and here). */
export const REGION_COLORS = ['#6e4fff', '#31c48d', '#f5a524', '#f05252', '#3f83f8', '#e74694', '#14b8a6', '#a3a3a3'];

const CORNERS: Array<{ value: PipCorner; label: string }> = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' },
];

/** The "Layout" row in Properties of a clip with no layout yet: a way to the library's layouts. */
export function LayoutSection({ item }: { item: VideoItem }) {
  // Once a clip has a layout, all its settings live in the Layout tab beside Properties.
  if (item.layout) return null;
  return (
    <Section
      id="layout"
      data-layout-section
      defaultOpen={false}
      title="Layout"
      infoLabel="layouts"
      info={['Shows one video as several windows, like two speakers stacked.', 'Pick a layout in the library.']}
    >
      <Button
        size="sm"
        variant="secondary"
        icon={<LayoutPanelTop size={13} />}
        onClick={() => {
          showLibraryHalf('layouts');
          openSideTab('templates');
        }}
      >
        Choose a layout
      </Button>
    </Section>
  );
}

/** The window currently chosen on a clip's layout (the first when none is, or the chosen one has gone). */
function useActiveRegion(item: VideoItem): { region: NonNullable<VideoItem['layout']>['regions'][number]; index: number } | null {
  const activeRegion = useLayoutEdit((s) => s.regionId);
  const layout = item.layout;
  if (!layout) return null;
  const region = layout.regions.find((r) => r.id === activeRegion) ?? layout.regions[0]!;
  return { region, index: layout.regions.indexOf(region) };
}

/**
 * The windows of a layout as round capsules, one per window, in the window's own colour: press one to work on that window.
 * Like layers, a window can be dragged along the row to change which one is on top (the main one stays first). The same row is
 * on the preview while frames are being drawn, so switching between speakers never needs the side panel.
 */
export function WindowCapsules({ item, stage = false }: { item: VideoItem; stage?: boolean }) {
  const edit = useItemEdit<VideoItem>(item.id);
  const short = useEditor((s) => activeShort(s));
  const media = useEditor((s) => mediaAsset(item.mediaId, s));
  const active = useActiveRegion(item);
  // The window being dragged along the row, and the one it is over.
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const layout = item.layout;
  if (!layout || !short || !active) return null;
  const canvas = short.canvas;
  const source = { width: media?.width || 1920, height: media?.height || 1080 };
  const { region } = active;
  const reorder = layout.regions.length > 2;
  const round = stage ? 'bg-black/55 text-white/80 hover:text-white' : 'bg-surface-3 text-muted hover:text-text';
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-window-capsules>
      {layout.regions.map((r, i) => {
        const on = r.id === region.id;
        return (
          <button
            key={r.id}
            type="button"
            data-region={r.id}
            aria-pressed={on}
            onClick={() => selectRegion(r.id)}
            draggable={i > 0 && reorder}
            title={
              i === 0
                ? 'The main window always stays at the bottom'
                : reorder
                  ? 'Drag to change which window is on top (the later in the list, the higher)'
                  : undefined
            }
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', r.id);
              setDragId(r.id);
            }}
            onDragOver={(e) => {
              if (!dragId || i === 0 || dragId === r.id) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setOverId(r.id);
            }}
            onDragLeave={() => setOverId((id) => (id === r.id ? null : id))}
            onDrop={(e) => {
              e.preventDefault();
              const moving = dragId;
              setDragId(null);
              setOverId(null);
              if (!moving || i === 0 || moving === r.id) return;
              edit.change('Reorder windows', (it) => (it.layout ? { ...it, layout: moveRegion(it.layout, moving, i) } : it), true);
            }}
            onDragEnd={() => {
              setDragId(null);
              setOverId(null);
            }}
            style={on ? { boxShadow: `inset 0 0 0 2px ${REGION_COLORS[i % REGION_COLORS.length]}` } : undefined}
            className={cn(
              'flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium whitespace-nowrap transition-colors',
              on ? (stage ? 'bg-black/75 text-white' : 'bg-surface text-text') : round,
              i > 0 && reorder && 'cursor-grab',
              dragId === r.id && 'opacity-50',
              overId === r.id && 'ring-2 ring-accent',
            )}
          >
            <span className="size-2.5 rounded-full" style={{ background: REGION_COLORS[i % REGION_COLORS.length] }} />
            {windowLabel(r.name, i)}
          </button>
        );
      })}
      <button
        type="button"
        aria-label="Add a window"
        title="Add a window"
        disabled={layout.regions.length >= 8}
        onClick={() => {
          const next = addRegion(layout, canvas, source);
          edit.change(
            'Add window',
            (it) => {
              const custom = makeCustom(it);
              return custom.layout ? { ...custom, layout: addRegion(custom.layout, canvas, source) } : it;
            },
            true,
          );
          selectRegion(next.regions[next.regions.length - 1]!.id);
        }}
        className={cn('grid size-7 place-items-center rounded-full disabled:opacity-40', round)}
      >
        <Plus size={13} />
      </button>
      {!stage && (
        <button
          type="button"
          aria-label="Remove this window"
          title="Remove this window"
          disabled={layout.regions.length <= 1}
          onClick={() =>
            edit.change('Remove window', (it) => (it.layout ? { ...it, layout: removeRegion(it.layout, region.id) } : it), true)
          }
          className={cn('grid size-7 place-items-center rounded-full disabled:opacity-40', round)}
        >
          <Trash2 size={13} />
        </button>
      )}
    </div>
  );
}

/**
 * The Layout tab of Properties: everything about the clip's layout, once it has one. Pick a window with its capsule,
 * "Draw frames" to choose what each window shows, then arrange and style the windows and the background.
 */
export function LayoutTab({ item }: { item: VideoItem }) {
  const short = useEditor((s) => activeShort(s));
  const media = useEditor((s) => mediaAsset(item.mediaId, s));
  const edit = useItemEdit<VideoItem>(item.id);
  const editing = useLayoutEdit((s) => s.sourceItemId === item.id);
  const framing = useLayoutEdit((s) => s.contentEditItemId === item.id);
  const active = useActiveRegion(item);
  const layout = item.layout;
  if (!short || !layout || !active) return null;
  const { region, index: regionIndex } = active;
  const canvas = short.canvas;
  const source = { width: media?.width || 1920, height: media?.height || 1080 };
  const params = (patch: Partial<LayoutParams>, label: string, final: boolean): void =>
    edit.change(label, (it) => setLayoutParams(it, patch, canvas, source), final);
  const arrange = layout.mode !== 'single' && layout.mode !== 'custom';

  const info: string[] = [
    'Drag a window on the preview to move it.',
    'Pull a corner to resize it (Alt: from the centre).',
    'Double-click a window to move and zoom the video inside.',
    'Draw frames: choose what each window shows.',
    ...(layout.regions.length > 2 ? ['Drag a capsule along the row to change which window is on top.'] : []),
    ...(layout.mode === 'pip' ? ['Pull an edge of the small window to change its shape.'] : []),
    'For a new layout part way: split the clip at the playhead, then pick one.',
    'Press ◇ to animate a frame between keyframes.',
  ];

  return (
    <>
      <Section
        id="layout"
        data-layout-section
        title={layoutLabel(layout)}
        infoLabel="layouts"
        info={info}
        action={
          <IconButton label="Reset layout" size="sm" onClick={() => resetAllFrames(item.id)}>
            <RotateCcw size={13} />
          </IconButton>
        }
      >
        <button
          type="button"
          data-keep-edit
          data-draw-frames
          aria-pressed={editing}
          onClick={() => (editing ? doneEditingSource() : editSourceRects(item.id, region.id))}
          title="Show the whole source frame and draw a box round each speaker"
          className={cn(
            'flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
            editing
              ? 'border-transparent bg-primary text-on-primary'
              : 'border-border-strong bg-surface-2 text-text hover:border-accent hover:bg-accent-soft',
          )}
        >
          <span
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-lg',
              editing ? 'bg-white/20' : 'bg-accent-soft text-accent-text',
            )}
          >
            {editing ? <Check size={16} /> : <Crop size={16} />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-semibold">{editing ? 'Done drawing' : 'Draw frames'}</span>
            <span className={cn('block text-[11px] leading-snug', editing ? 'text-on-primary/80' : 'text-subtle')}>
              {editing ? 'Drag a box over each speaker' : 'Choose what each window shows'}
            </span>
          </span>
        </button>
        {framing && (
          <Button size="sm" variant="primary" className="w-full" data-keep-edit data-position-done onClick={() => endContentEdit()}>
            Done moving the video
          </Button>
        )}

        <WindowCapsules item={item} />

        <Button
          size="sm"
          variant="secondary"
          icon={<RotateCcw size={13} />}
          data-reset-frame
          onClick={() => resetFrame(item.id, region.id)}
          title="Put this frame back where its layout has it, with the picture it shows"
        >
          Reset {windowLabel(region.name, regionIndex).toLowerCase()}
        </Button>
      </Section>

      <Section id="layout-picture" title={`${windowLabel(region.name, regionIndex)}: part of the video`}>
        <div className="pair-grid gap-y-1.5">
          {(
            [
              ['x', 'X', 0, 100],
              ['y', 'Y', 0, 100],
              ['width', 'W', 4, 100],
              ['height', 'H', 4, 100],
            ] as const
          ).map(([key, label, min, max]) => (
            <KeyedNumber
              key={key}
              item={item}
              path={regionPath(region.id, 'src', key)}
              label={label}
              suffix="%"
              scale={100}
              step={0.5}
              min={min}
              max={max}
              edit={edit}
            />
          ))}
        </div>
        <EaseControl item={item} paths={(['x', 'y', 'width', 'height'] as const).map((k) => regionPath(region.id, 'src', k))} edit={edit} />
      </Section>

      {layout.mode === 'custom' && (
        <Section id="layout-window" title="Window on the canvas">
          <CustomWindow item={item} regionId={region.id} edit={edit} />
        </Section>
      )}

      {arrange && (
        <Section id="layout-arrange" title="Arrange">
          <ArrangeControls item={item} edit={edit} params={params} />
        </Section>
      )}

      <Section id="layout-background" title="Background">
        <BackgroundControls item={item} edit={edit} />
      </Section>
    </>
  );
}

type Edit = ReturnType<typeof useItemEdit<VideoItem>>;

/** Split, gap, divider and picture-in-picture settings of the preset layouts. */
function ArrangeControls({
  item,
  edit,
  params,
}: {
  item: VideoItem;
  edit: Edit;
  params: (patch: Partial<LayoutParams>, label: string, final: boolean) => void;
}) {
  const layout = item.layout!;
  const p = layout.params;
  const mode = layout.mode;
  if (mode === 'single' || mode === 'custom') return null;
  const twoWay = mode === 'stack' || mode === 'side';
  return (
    <div className="space-y-1.5">
      {twoWay && (
        <SliderRow
          label="Split"
          value={Math.round(p.split * 100)}
          min={20}
          max={80}
          suffix="%"
          def={50}
          onStart={edit.start}
          onChange={(v, final) => params({ split: v / 100 }, 'Split', final)}
        />
      )}
      {mode !== 'pip' && (
        <>
          <SliderRow
            label="Gap"
            value={p.gap}
            min={0}
            max={200}
            step={2}
            suffix="px"
            def={0}
            onStart={edit.start}
            onChange={(v, final) => params({ gap: v }, 'Gap', final)}
          />
          <SliderRow
            label="Line"
            value={p.divider?.width ?? 0}
            min={0}
            max={40}
            suffix="px"
            def={0}
            onStart={edit.start}
            onChange={(v, final) =>
              params({ divider: v > 0 ? { width: v, color: p.divider?.color ?? '#ffffff' } : null }, 'Divider', final)
            }
          />
          {p.divider && (
            <ColorRow
              label="Line colour"
              value={p.divider.color}
              onChange={(c) => params({ divider: { width: p.divider!.width, color: c } }, 'Divider colour', true)}
            />
          )}
        </>
      )}
      {mode === 'pip' && (
        <>
          <SelectRow
            label="Corner"
            value={p.pipCorner}
            onChange={(c) => params({ pipCorner: c as PipCorner, pipX: null, pipY: null }, 'Corner', true)}
          >
            {CORNERS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </SelectRow>
          <SliderRow
            label="Size"
            name="Window size"
            value={Math.round(p.pipSize * 100)}
            min={10}
            max={90}
            suffix="%"
            onStart={edit.start}
            onChange={(v, final) => params({ pipSize: v / 100 }, 'Window size', final)}
          />
          <SliderRow
            label="Height"
            name="Window height"
            value={Math.round(p.pipAspect * 100)}
            min={20}
            max={300}
            suffix="%"
            onStart={edit.start}
            onChange={(v, final) => params({ pipAspect: v / 100 }, 'Window height', final)}
          />
          {p.pipX !== null && (
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => params({ pipX: null, pipY: null }, 'Snap to corner', true)}
              title="Put the window back in its corner, the margin away from the edges"
            >
              Snap to corner
            </Button>
          )}
          <div className="pair-grid gap-y-1.5">
            <SlotNumber
              label="Margin"
              suffix="px"
              value={p.pipMargin}
              min={0}
              max={300}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => params({ pipMargin: v }, 'Margin', f)}
            />
            <SlotNumber
              label="Corners"
              suffix="px"
              value={p.pipRadius}
              min={0}
              max={600}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => params({ pipRadius: v }, 'Corners', f)}
            />
            <SlotNumber
              label="Border"
              suffix="px"
              value={p.pipBorder}
              min={0}
              max={40}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => params({ pipBorder: v }, 'Border', f)}
            />
          </div>
          <SwitchRow label="Shadow" checked={p.pipShadow} onChange={(v) => params({ pipShadow: v }, 'Shadow', true)} />
        </>
      )}
    </div>
  );
}

/** Position, size and look of one window of a custom layout. */
function CustomWindow({ item, regionId, edit }: { item: VideoItem; regionId: string; edit: Edit }) {
  const region = item.layout!.regions.find((r) => r.id === regionId);
  if (!region) return null;
  const patch = (p: Parameters<typeof updateRegion>[2], label: string): void =>
    edit.change(label, (it) => updateRegion(it, regionId, p), true);
  return (
    <div className="space-y-1.5">
      <div className="pair-grid gap-y-1.5">
        <KeyedNumber
          item={item}
          path={regionPath(regionId, 'dst', 'x')}
          label="X"
          suffix="%"
          scale={100}
          step={0.5}
          min={-100}
          max={200}
          edit={edit}
        />
        <KeyedNumber
          item={item}
          path={regionPath(regionId, 'dst', 'y')}
          label="Y"
          suffix="%"
          scale={100}
          step={0.5}
          min={-100}
          max={200}
          edit={edit}
        />
        <KeyedNumber
          item={item}
          path={regionPath(regionId, 'dst', 'width')}
          label="W"
          suffix="%"
          scale={100}
          step={0.5}
          min={2}
          max={200}
          edit={edit}
        />
        <KeyedNumber
          item={item}
          path={regionPath(regionId, 'dst', 'height')}
          label="H"
          suffix="%"
          scale={100}
          step={0.5}
          min={2}
          max={200}
          edit={edit}
        />
        <SlotNumber
          label="Corners"
          suffix="px"
          value={region.radius}
          min={0}
          max={600}
          digits={0}
          onScrubStart={edit.start}
          onChange={(v, final) => edit.change('Corners', (it) => updateRegion(it, regionId, { radius: v }), final)}
        />
        <SlotNumber
          label="Border"
          suffix="px"
          value={region.border?.width ?? 0}
          min={0}
          max={60}
          digits={0}
          onScrubStart={edit.start}
          onChange={(v, final) =>
            edit.change(
              'Border',
              (it) => updateRegion(it, regionId, { border: v > 0 ? { width: v, color: region.border?.color ?? '#ffffff' } : null }),
              final,
            )
          }
        />
      </div>
      {region.border && (
        <ColorRow
          label="Border colour"
          value={region.border.color}
          onChange={(c) => patch({ border: { width: region.border!.width, color: c } }, 'Border colour')}
        />
      )}
      <SwitchRow label="Shadow" checked={region.shadow} onChange={(v) => patch({ shadow: v }, 'Shadow')} />
    </div>
  );
}

const BACKGROUNDS: Array<{ value: LayoutBackground['type']; label: string; title: string }> = [
  { value: 'blur', label: 'Blur', title: 'The video, enlarged and blurred' },
  { value: 'color', label: 'Colour', title: 'A solid colour' },
  { value: 'gradient', label: 'Gradient', title: 'Two colours' },
  { value: 'none', label: 'None', title: 'Clips on the tracks below show through' },
];

function BackgroundControls({ item, edit }: { item: VideoItem; edit: Edit }) {
  const bg = item.layout!.background;
  const set = (b: LayoutBackground, label: string, final = true): void => edit.change(label, (it) => setLayoutBackground(it, b), final);
  return (
    <div className="space-y-1.5">
      <SelectRow
        label="Background"
        tip={
          bg.type === 'none'
            ? { label: 'no background', points: ['Clips on the tracks below show through.', 'Put a picture or video there to use it.'] }
            : undefined
        }
        value={bg.type}
        onChange={(value) => {
          const type = value as LayoutBackground['type'];
          set(
            type === 'blur'
              ? { type, dim: 0.25, amount: 0.5, zoom: 1 }
              : type === 'color'
                ? { type, color: '#000000' }
                : type === 'gradient'
                  ? { type, from: '#1b1b2f', to: '#6e4fff', angle: 90 }
                  : { type },
            'Background',
          );
        }}
      >
        {BACKGROUNDS.map((b) => (
          <option key={b.value} value={b.value}>
            {b.label}
          </option>
        ))}
      </SelectRow>
      {bg.type === 'blur' && (
        <BlurFillControls
          amount={bg.amount}
          zoom={bg.zoom}
          onStart={edit.start}
          onChange={(patch, final) => set({ ...bg, ...patch }, 'Background blur', final)}
        />
      )}
      {bg.type === 'blur' && (
        <SliderRow
          label="Darken"
          value={Math.round(bg.dim * 100)}
          min={0}
          max={100}
          suffix="%"
          def={25}
          onStart={edit.start}
          onChange={(v, final) => set({ ...bg, dim: v / 100 }, 'Darken', final)}
        />
      )}
      {bg.type === 'color' && <ColorRow label="Colour" value={bg.color} onChange={(color) => set({ ...bg, color }, 'Background colour')} />}
      {bg.type === 'gradient' && (
        <>
          <ColorRow label="From" value={bg.from} onChange={(from) => set({ ...bg, from }, 'Gradient colour')} />
          <ColorRow label="To" value={bg.to} onChange={(to) => set({ ...bg, to }, 'Gradient colour')} />
          <SliderRow
            label="Angle"
            value={bg.angle}
            min={0}
            max={360}
            suffix="°"
            onStart={edit.start}
            onChange={(angle, final) => set({ ...bg, angle }, 'Gradient angle', final)}
          />
        </>
      )}
    </div>
  );
}

function ColorRow({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  return <ColorField label={label} value={value} onChange={(c) => onChange(c)} />;
}

export function windowLabel(name: string, index: number): string {
  if (index === 0) return name === 'Face cam' ? name : 'Main window';
  if (!name || name === 'Window') return index === 1 ? 'Small window' : `Section ${index + 1}`;
  return name;
}

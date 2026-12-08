import {
  addRegion,
  frameDurationMicros,
  layoutModeInfo,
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
import { Button, cn, IconButton, Toggle } from '@clipper/ui';
import { Crop, LayoutPanelTop, Plus, RefreshCw, RotateCcw, Scissors, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { activeShort, mediaAsset, splitAtTime, useEditor } from '../../state/editor';
import {
  doneEditingSource,
  editSourceRects,
  endContentEdit,
  redrawLayoutFrames,
  resetAllFrames,
  resetFrame,
  selectRegion,
  showLibraryHalf,
  startContentEdit,
  useLayoutEdit,
} from '../../state/layout-edit';
import { openSideTab } from '../SidePanel';
import { NumberField, SectionTitle, Segmented } from '../common';
import { EaseControl, KeyedNumber, SliderGesture, useItemEdit, useLocalTime, BlurFillControls } from './fields';

/** Colours that tell the speakers' rectangles apart (the same on the source frame, the canvas and here). */
export const REGION_COLORS = ['#6e4fff', '#31c48d', '#f5a524', '#f05252', '#3f83f8', '#e74694', '#14b8a6', '#a3a3a3'];

const CORNERS: Array<{ value: PipCorner; label: string }> = [
  { value: 'top-left', label: '↖' },
  { value: 'top-right', label: '↗' },
  { value: 'bottom-left', label: '↙' },
  { value: 'bottom-right', label: '↘' },
];

/**
 * Speaker layout of a video clip (SPEC §6.5, §6.6): the layout itself is picked in the library (Layouts tab); here the frames are
 * drawn again, reset and adjusted, and the background chosen. Splitting a clip and
 * giving each part its own mode switches the layout at that moment.
 */
export function LayoutSection({ item }: { item: VideoItem }) {
  const short = useEditor((s) => activeShort(s));
  const media = useEditor((s) => mediaAsset(item.mediaId, s));
  const edit = useItemEdit<VideoItem>(item.id);
  const { local, inside } = useLocalTime(item);
  const editing = useLayoutEdit((s) => s.sourceItemId === item.id);
  const framing = useLayoutEdit((s) => s.contentEditItemId === item.id);
  const activeRegion = useLayoutEdit((s) => s.regionId);
  // The window being dragged in the list of windows, and the one it is over.
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  if (!short) return null;

  const canvas = short.canvas;
  const source = { width: media?.width || 1920, height: media?.height || 1080 };
  const layout = item.layout;
  const region = layout ? (layout.regions.find((r) => r.id === activeRegion) ?? layout.regions[0]!) : null;
  const regionIndex = layout && region ? layout.regions.indexOf(region) : 0;
  const frame = frameDurationMicros(canvas.fps);
  const canSplit = inside && local > frame && item.duration - local > frame;

  const params = (patch: Partial<LayoutParams>, label: string, final: boolean): void =>
    edit.change(label, (it) => setLayoutParams(it, patch, canvas, source), final);

  return (
    <section className="space-y-2" data-layout-section>
      <SectionTitle
        action={
          layout && (
            <IconButton label="Reset layout" size="sm" onClick={() => resetAllFrames(item.id)}>
              <RotateCcw size={13} />
            </IconButton>
          )
        }
      >
        {layout ? `Layout: ${layoutName(layout)}` : 'Layout'}
      </SectionTitle>

      {!layout && (
        <>
          <p className="text-[11px] leading-snug text-subtle">
            Show one video as several windows, like two people from a podcast stacked in a vertical short. Pick a layout in the library.
          </p>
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
        </>
      )}

      {layout && region && (
        <>
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="secondary"
              icon={<RefreshCw size={13} />}
              onClick={() => redrawLayoutFrames(item.id)}
              title="Draw the windows again for the current picture and frame"
            >
              Redraw frames
            </Button>
            <Button
              size="sm"
              variant={editing ? 'primary' : 'secondary'}
              className="flex-1"
              data-keep-edit
              icon={<Crop size={13} />}
              onClick={() => (editing ? doneEditingSource() : editSourceRects(item.id, region.id))}
              title="Show the whole source frame and draw a rectangle round each speaker"
            >
              {editing ? 'Done drawing' : 'Draw speakers'}
            </Button>
            <Button
              size="sm"
              variant={framing ? 'primary' : 'secondary'}
              data-position-video
              data-keep-edit
              onClick={() => (framing ? endContentEdit() : startContentEdit(item.id, region.id))}
              title="Move and zoom the video inside the window (the same as double-clicking it); click outside the window or press Enter to set it"
            >
              {framing ? 'Done' : 'Position video'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={<Scissors size={13} />}
              disabled={!canSplit}
              onClick={() => splitAtTime(item.start + local)}
              title="Cut the clip at the playhead; each part can then have its own layout"
            >
              Split here
            </Button>
          </div>
          <p className="text-[11px] leading-snug text-subtle">
            {editing
              ? 'Drag each coloured rectangle over its speaker. Scrub the timeline to check other moments.'
              : 'Drag a window on the preview to move it and pull a corner to resize it (its shape stays; Alt resizes from the centre, and Draw speakers changes the shape); double-click it to move and zoom the video inside it. With three or more windows, drag one along the list below to change which is on top. To change layout part way through, put the playhead there, press Split here, then pick a layout for the new part.'}
          </p>

          <div className="flex flex-wrap gap-1">
            {layout.regions.map((r, i) => (
              <button
                key={r.id}
                type="button"
                data-region={r.id}
                aria-pressed={r.id === region.id}
                onClick={() => selectRegion(r.id)}
                // Like layers: drag a window along the list to change which one is on top. The main window stays first.
                draggable={i > 0 && layout.regions.length > 2}
                title={
                  i === 0
                    ? 'The main window always stays at the bottom'
                    : layout.regions.length > 2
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
                className={cn(
                  'flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11px]',
                  r.id === region.id ? 'border-accent bg-accent-soft text-text' : 'border-border bg-surface-2 text-muted hover:text-text',
                  i > 0 && layout.regions.length > 2 && 'cursor-grab',
                  dragId === r.id && 'opacity-50',
                  overId === r.id && 'ring-2 ring-accent',
                )}
              >
                <span className="size-2 rounded-sm" style={{ background: REGION_COLORS[i % REGION_COLORS.length] }} />
                {windowLabel(r.name, i)}
              </button>
            ))}
            <IconButton
              label="Add a window"
              size="sm"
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
            >
              <Plus size={13} />
            </IconButton>
            <IconButton
              label="Remove this window"
              size="sm"
              disabled={layout.regions.length <= 1}
              onClick={() =>
                edit.change('Remove window', (it) => (it.layout ? { ...it, layout: removeRegion(it.layout, region.id) } : it), true)
              }
            >
              <Trash2 size={13} />
            </IconButton>
          </div>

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

          <ArrangeControls item={item} edit={edit} params={params} />

          <div className="space-y-1.5">
            <div className="text-[11px] text-subtle">{windowLabel(region.name, regionIndex)}: part of the video shown</div>
            <div className="grid grid-cols-2 gap-1.5">
              <KeyedNumber
                item={item}
                path={regionPath(region.id, 'src', 'x')}
                label="X"
                suffix="%"
                scale={100}
                step={0.5}
                min={0}
                max={100}
                edit={edit}
              />
              <KeyedNumber
                item={item}
                path={regionPath(region.id, 'src', 'y')}
                label="Y"
                suffix="%"
                scale={100}
                step={0.5}
                min={0}
                max={100}
                edit={edit}
              />
              <KeyedNumber
                item={item}
                path={regionPath(region.id, 'src', 'width')}
                label="W"
                suffix="%"
                scale={100}
                step={0.5}
                min={4}
                max={100}
                edit={edit}
              />
              <KeyedNumber
                item={item}
                path={regionPath(region.id, 'src', 'height')}
                label="H"
                suffix="%"
                scale={100}
                step={0.5}
                min={4}
                max={100}
                edit={edit}
              />
            </div>
            <EaseControl
              item={item}
              paths={(['x', 'y', 'width', 'height'] as const).map((k) => regionPath(region.id, 'src', k))}
              edit={edit}
            />
            <p className="text-[11px] leading-snug text-subtle">
              Press ◇ to animate a rectangle: add keyframes at different moments and the picture glides between them.
            </p>
          </div>

          {layout.mode === 'custom' && <CustomWindow item={item} regionId={region.id} edit={edit} />}

          <BackgroundControls item={item} edit={edit} />
        </>
      )}
    </section>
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
        <div className="flex items-center gap-2">
          <span className="w-14 shrink-0 text-xs text-subtle">Split</span>
          <SliderGesture
            label="Split"
            value={Math.round(p.split * 100)}
            min={20}
            max={80}
            onStart={edit.start}
            onChange={(v, final) => params({ split: v / 100 }, 'Split', final)}
          />
          <span className="tabular w-10 shrink-0 text-right text-xs text-muted">{Math.round(p.split * 100)}%</span>
        </div>
      )}
      {mode !== 'pip' && (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField
              label="Gap"
              suffix="px"
              value={p.gap}
              min={0}
              max={200}
              step={2}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, final) => params({ gap: v }, 'Gap', final)}
            />
            <NumberField
              label="Line"
              suffix="px"
              value={p.divider?.width ?? 0}
              min={0}
              max={40}
              step={1}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, final) =>
                params({ divider: v > 0 ? { width: v, color: p.divider?.color ?? '#ffffff' } : null }, 'Divider', final)
              }
            />
          </div>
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
          <div className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-xs text-subtle">Corner</span>
            <Segmented<PipCorner>
              className="flex-1"
              value={p.pipCorner}
              onChange={(c) => params({ pipCorner: c, pipX: null, pipY: null }, 'Corner', true)}
              options={CORNERS.map((c) => ({ value: c.value, label: c.label, title: c.value.replace('-', ' ') }))}
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-xs text-subtle">Size</span>
            <SliderGesture
              label="Window size"
              value={Math.round(p.pipSize * 100)}
              min={10}
              max={90}
              onStart={edit.start}
              onChange={(v, final) => params({ pipSize: v / 100 }, 'Window size', final)}
            />
            <span className="tabular w-10 shrink-0 text-right text-xs text-muted">{Math.round(p.pipSize * 100)}%</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-xs text-subtle">Height</span>
            <SliderGesture
              label="Window height"
              value={Math.round(p.pipAspect * 100)}
              min={20}
              max={300}
              onStart={edit.start}
              onChange={(v, final) => params({ pipAspect: v / 100 }, 'Window height', final)}
            />
            <span className="tabular w-10 shrink-0 text-right text-xs text-muted">{Math.round(p.pipAspect * 100)}%</span>
          </div>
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
          <p className="text-[11px] leading-snug text-subtle">
            Drag the window anywhere on the preview and pull its corners or edges to make it any shape. To round the corners, use Draw
            speakers.
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField
              label="Margin"
              suffix="px"
              value={p.pipMargin}
              min={0}
              max={300}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => params({ pipMargin: v }, 'Margin', f)}
            />
            <NumberField
              label="Corners"
              suffix="px"
              value={p.pipRadius}
              min={0}
              max={600}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => params({ pipRadius: v }, 'Corners', f)}
            />
            <NumberField
              label="Border"
              suffix="px"
              value={p.pipBorder}
              min={0}
              max={40}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => params({ pipBorder: v }, 'Border', f)}
            />
            <Toggle checked={p.pipShadow} onChange={(v) => params({ pipShadow: v }, 'Shadow', true)} label="Shadow" className="h-7">
              Shadow
            </Toggle>
          </div>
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
      <div className="text-[11px] text-subtle">Window on the canvas</div>
      <div className="grid grid-cols-2 gap-1.5">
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
        <NumberField
          label="Corners"
          suffix="px"
          value={region.radius}
          min={0}
          max={600}
          digits={0}
          onScrubStart={edit.start}
          onChange={(v, final) => edit.change('Corners', (it) => updateRegion(it, regionId, { radius: v }), final)}
        />
        <NumberField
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
      <Toggle checked={region.shadow} onChange={(v) => patch({ shadow: v }, 'Shadow')} label="Shadow" className="h-7">
        Shadow
      </Toggle>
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
      <div className="text-[11px] text-subtle">Background</div>
      <Segmented<LayoutBackground['type']>
        value={bg.type}
        onChange={(type) =>
          set(
            type === 'blur'
              ? { type, dim: 0.25, amount: 0.5, zoom: 1 }
              : type === 'color'
                ? { type, color: '#000000' }
                : type === 'gradient'
                  ? { type, from: '#1b1b2f', to: '#6e4fff', angle: 90 }
                  : { type },
            'Background',
          )
        }
        options={BACKGROUNDS}
      />
      {bg.type === 'none' && (
        <p className="text-[11px] leading-snug text-subtle">
          Put a picture or video on a track below this clip to use it as the background.
        </p>
      )}
      {bg.type === 'blur' && (
        <BlurFillControls
          amount={bg.amount}
          zoom={bg.zoom}
          onStart={edit.start}
          onChange={(patch, final) => set({ ...bg, ...patch }, 'Background blur', final)}
        />
      )}
      {bg.type === 'blur' && (
        <div className="flex items-center gap-2">
          <span className="w-14 shrink-0 text-xs text-subtle">Darken</span>
          <SliderGesture
            label="Darken"
            value={Math.round(bg.dim * 100)}
            min={0}
            max={100}
            onStart={edit.start}
            onChange={(v, final) => set({ ...bg, dim: v / 100 }, 'Darken', final)}
          />
        </div>
      )}
      {bg.type === 'color' && <ColorRow label="Colour" value={bg.color} onChange={(color) => set({ ...bg, color }, 'Background colour')} />}
      {bg.type === 'gradient' && (
        <>
          <ColorRow label="From" value={bg.from} onChange={(from) => set({ ...bg, from }, 'Gradient colour')} />
          <ColorRow label="To" value={bg.to} onChange={(to) => set({ ...bg, to }, 'Gradient colour')} />
          <NumberField
            label="Angle"
            suffix="°"
            value={bg.angle}
            min={0}
            max={360}
            digits={0}
            onScrubStart={edit.start}
            onChange={(angle, final) => set({ ...bg, angle }, 'Gradient angle', final)}
          />
        </>
      )}
    </div>
  );
}

function ColorRow({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  return (
    <label className="flex h-7 items-center gap-2 rounded-md border border-border bg-surface-2 px-2 text-xs">
      <span className="flex-1 text-subtle">{label}</span>
      <input
        type="color"
        value={value}
        aria-label={label}
        className="h-5 w-8 cursor-pointer bg-transparent"
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** What a window is called in the list: the first is the main window, the others speakers or sections. */
export function windowLabel(name: string, index: number): string {
  if (index === 0) return 'Main window';
  if (!name || name === 'Window') return index === 1 ? 'Small window' : `Section ${index + 1}`;
  return name;
}

/** The name of a layout for the title: a preset, or the preset a hand-edited layout came from. */
function layoutName(layout: NonNullable<VideoItem['layout']>): string {
  if (layout.mode === 'custom' && layout.base) return `${layoutModeInfo(layout.base).label} (edited)`;
  return layoutModeInfo(layout.mode).label;
}

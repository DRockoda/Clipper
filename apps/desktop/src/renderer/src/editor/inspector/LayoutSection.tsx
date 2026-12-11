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
import { Button, cn, IconButton, Toggle, InfoTip } from '@clipper/ui';
import { Crop, LayoutPanelTop, Plus, RotateCcw, Trash2 } from 'lucide-react';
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
import { NumberField } from '../common';
import { ColorField, Section, SliderRow, SelectRow } from '../controls';
import { EaseControl, KeyedNumber, useItemEdit, BlurFillControls } from './fields';

/** Colours that tell the speakers' rectangles apart (the same on the source frame, the canvas and here). */
export const REGION_COLORS = ['#6e4fff', '#31c48d', '#f5a524', '#f05252', '#3f83f8', '#e74694', '#14b8a6', '#a3a3a3'];

const CORNERS: Array<{ value: PipCorner; label: string }> = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' },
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

  const params = (patch: Partial<LayoutParams>, label: string, final: boolean): void =>
    edit.change(label, (it) => setLayoutParams(it, patch, canvas, source), final);

  const info: string[] = !layout
    ? ['Shows one video as several windows, like two speakers stacked.', 'Pick a layout in the library.']
    : [
        'Drag a window on the preview to move it.',
        'Pull a corner to resize it (Alt: from the centre).',
        'Double-click a window to move and zoom the video inside.',
        'Draw frames: choose what each window shows.',
        ...(layout.regions.length > 2 ? ['Drag a window in the list to change which one is on top.'] : []),
        ...(layout.mode === 'pip' ? ['Pull an edge of the small window to change its shape.'] : []),
        'For a new layout part way: split the clip at the playhead, then pick one.',
        'Press ◇ to animate a frame between keyframes.',
      ];

  return (
    <Section
      id="layout"
      data-layout-section
      defaultOpen={!!layout}
      title={layout ? `Layout: ${layoutLabel(layout)}` : 'Layout'}
      infoLabel="layouts"
      info={info}
      action={
        layout && (
          <IconButton label="Reset layout" size="sm" onClick={() => resetAllFrames(item.id)}>
            <RotateCcw size={13} />
          </IconButton>
        )
      }
    >
      {!layout && (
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
      )}

      {layout && region && (
        <>
          <Button
            size="sm"
            variant={editing ? 'primary' : 'secondary'}
            className="w-full"
            data-keep-edit
            data-draw-frames
            icon={<Crop size={13} />}
            onClick={() => (editing ? doneEditingSource() : editSourceRects(item.id, region.id))}
            title="Show the whole source frame and draw a box round each speaker"
          >
            {editing ? 'Done drawing' : 'Draw frames'}
          </Button>
          {editing && <p className="text-center text-[11px] text-subtle">Drag each box over its speaker.</p>}
          {framing && (
            <Button size="sm" variant="primary" className="w-full" data-keep-edit data-position-done onClick={() => endContentEdit()}>
              Done moving the video
            </Button>
          )}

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
          </div>

          {layout.mode === 'custom' && <CustomWindow item={item} regionId={region.id} edit={edit} />}

          <BackgroundControls item={item} edit={edit} />
        </>
      )}
    </Section>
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
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <SelectRow
            label="Background"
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
        </div>
        {bg.type === 'none' && (
          <InfoTip label="no background" points={['Clips on the tracks below show through.', 'Put a picture or video there to use it.']} />
        )}
      </div>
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

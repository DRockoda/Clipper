import {
  addRegion,
  clearLayout,
  frameDurationMicros,
  LAYOUT_MODES,
  regionPath,
  removeRegion,
  setLayoutBackground,
  setLayoutMode,
  setLayoutParams,
  setWindowShape,
  updateRegion,
  windowShape,
  type LayoutBackground,
  type LayoutMode,
  type LayoutParams,
  type PipCorner,
  type VideoItem,
  type WindowShape,
} from '@clipper/core';
import { Button, cn, IconButton, Toggle } from '@clipper/ui';
import { Crop, Plus, RotateCcw, Scissors, Trash2 } from 'lucide-react';
import { activeShort, mediaAsset, splitAtTime, useEditor } from '../../state/editor';
import { doneEditingSource, editSourceRects, selectRegion, useLayoutEdit } from '../../state/layout-edit';
import { NumberField, SectionTitle, Segmented } from '../common';
import { EaseControl, KeyedNumber, SliderGesture, useItemEdit, useLocalTime } from './fields';

/** Colours that tell the speakers' rectangles apart (the same on the source frame, the canvas and here). */
export const REGION_COLORS = ['#6e4fff', '#31c48d', '#f5a524', '#f05252', '#3f83f8', '#e74694', '#14b8a6', '#a3a3a3'];

const CORNERS: Array<{ value: PipCorner; label: string }> = [
  { value: 'top-left', label: '↖' },
  { value: 'top-right', label: '↗' },
  { value: 'bottom-left', label: '↙' },
  { value: 'bottom-right', label: '↘' },
];

const MODE_ICON: Record<LayoutMode, string> = {
  single: '▮',
  stack: '☰',
  side: '◫',
  pip: '◩',
  grid3: '▦',
  grid4: '▦',
  custom: '✎',
};

/**
 * Speaker layout of a video clip (SPEC §6.5, §6.6): pick a mode, draw a rectangle round each
 * speaker on the source frame, then adjust the windows and the background. Splitting a clip and
 * giving each part its own mode switches the layout at that moment.
 */
export function LayoutSection({ item }: { item: VideoItem }) {
  const short = useEditor((s) => activeShort(s));
  const media = useEditor((s) => mediaAsset(item.mediaId, s));
  const edit = useItemEdit<VideoItem>(item.id);
  const { local, inside } = useLocalTime(item);
  const editing = useLayoutEdit((s) => s.sourceItemId === item.id);
  const activeRegion = useLayoutEdit((s) => s.regionId);
  if (!short) return null;

  const canvas = short.canvas;
  const source = { width: media?.width || 1920, height: media?.height || 1080 };
  const layout = item.layout;
  const region = layout ? (layout.regions.find((r) => r.id === activeRegion) ?? layout.regions[0]!) : null;
  const regionIndex = layout && region ? layout.regions.indexOf(region) : 0;
  const frame = frameDurationMicros(canvas.fps);
  const canSplit = inside && local > frame && item.duration - local > frame;

  const pickMode = (mode: LayoutMode | 'none'): void => {
    if (mode === 'none') {
      edit.change('Remove layout', clearLayout, true);
      doneEditingSource();
      return;
    }
    const next = setLayoutMode(item, mode, canvas, source);
    edit.change('Layout', (it) => setLayoutMode(it, mode, canvas, source), true);
    selectRegion(next.layout!.regions[0]!.id);
    // The preview switches to the source frame so a rectangle can be drawn round each speaker.
    if (mode === 'custom') doneEditingSource();
    else editSourceRects(item.id, next.layout!.regions[0]!.id);
  };

  const params = (patch: Partial<LayoutParams>, label: string, final: boolean): void =>
    edit.change(label, (it) => setLayoutParams(it, patch, canvas, source), final);

  return (
    <section className="space-y-2" data-layout-section>
      <SectionTitle
        action={
          layout && (
            <IconButton label="Remove layout" size="sm" onClick={() => pickMode('none')}>
              <RotateCcw size={13} />
            </IconButton>
          )
        }
      >
        Layout
      </SectionTitle>

      <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Layout mode">
        <ModeButton active={!layout} label="Normal" hint="One picture, no layout" icon="□" onClick={() => pickMode('none')} />
        {LAYOUT_MODES.map((m) => (
          <ModeButton
            key={m.mode}
            active={layout?.mode === m.mode}
            label={m.label}
            hint={m.hint}
            icon={MODE_ICON[m.mode]}
            onClick={() => pickMode(m.mode)}
          />
        ))}
      </div>

      {!layout && (
        <p className="text-[11px] leading-snug text-subtle">
          Show one video as several windows, like two people from a podcast stacked in a vertical short.
        </p>
      )}

      {layout && region && (
        <>
          <div className="flex gap-1">
            <Button
              size="sm"
              variant={editing ? 'primary' : 'secondary'}
              className="flex-1"
              icon={<Crop size={13} />}
              onClick={() => (editing ? doneEditingSource() : editSourceRects(item.id, region.id))}
              title="Show the whole source frame and draw a rectangle round each speaker"
            >
              {editing ? 'Done drawing' : 'Draw speakers'}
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
              : 'To change layout part way through, put the playhead there, press Split here, then pick a layout for the new part.'}
          </p>

          <div className="flex flex-wrap gap-1">
            {layout.regions.map((r, i) => (
              <button
                key={r.id}
                type="button"
                data-region={r.id}
                aria-pressed={r.id === region.id}
                onClick={() => selectRegion(r.id)}
                className={cn(
                  'flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11px]',
                  r.id === region.id ? 'border-accent bg-accent-soft text-text' : 'border-border bg-surface-2 text-muted hover:text-text',
                )}
              >
                <span className="size-2 rounded-sm" style={{ background: REGION_COLORS[i % REGION_COLORS.length] }} />
                {r.name || `Window ${i + 1}`}
              </button>
            ))}
            {layout.mode === 'custom' && (
              <>
                <IconButton
                  label="Add a window"
                  size="sm"
                  disabled={layout.regions.length >= 8}
                  onClick={() => {
                    const next = addRegion(layout, canvas, source);
                    edit.change('Add window', (it) => (it.layout ? { ...it, layout: addRegion(it.layout, canvas, source) } : it), true);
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
              </>
            )}
          </div>

          <ArrangeControls item={item} edit={edit} params={params} />

          {layout.mode !== 'single' && (
            <ShapeControls
              item={item}
              regionId={(layout.mode === 'pip' ? layout.regions[1] : region)!.id}
              edit={edit}
              local={local}
              canvas={canvas}
              source={source}
            />
          )}

          <div className="space-y-1.5">
            <div className="text-[11px] text-subtle">{region.name || `Window ${regionIndex + 1}`}: part of the video shown</div>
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

function ModeButton({
  active,
  label,
  hint,
  icon,
  onClick,
}: {
  active: boolean;
  label: string;
  hint: string;
  icon: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      title={hint}
      data-layout-mode={label}
      onClick={onClick}
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-md border px-2 text-left text-[11px] font-medium transition-colors',
        active ? 'border-accent bg-accent-soft text-text' : 'border-border bg-surface-2 text-muted hover:text-text',
      )}
    >
      <span aria-hidden className="w-3.5 text-center text-sm leading-none">
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}

type Edit = ReturnType<typeof useItemEdit<VideoItem>>;

const SHAPES: Array<{ value: WindowShape; label: string; title: string }> = [
  { value: 'rectangle', label: 'Rectangle', title: 'Square corners' },
  { value: 'rounded', label: 'Rounded', title: 'Rounded corners (drag the round dot on the preview for any amount)' },
  { value: 'circle', label: 'Circle', title: 'A circle, as wide as the window is short' },
];

/** The shape of a window: rectangle, rounded corners or circle (any other shape by dragging on the preview). */
function ShapeControls({
  item,
  regionId,
  edit,
  local,
  canvas,
  source,
}: {
  item: VideoItem;
  regionId: string;
  edit: Edit;
  local: number;
  canvas: { width: number; height: number };
  source: { width: number; height: number };
}) {
  const region = item.layout!.regions.find((r) => r.id === regionId);
  if (!region) return null;
  const custom = item.layout!.mode !== 'pip' && item.layout!.mode !== 'custom';
  return (
    <div className="space-y-1" data-window-shape>
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 text-xs text-subtle">Shape</span>
        <Segmented<WindowShape>
          className="flex-1"
          value={windowShape(region, canvas)}
          onChange={(shape) => edit.change('Window shape', (it) => setWindowShape(it, regionId, shape, local, canvas, source), true)}
          options={SHAPES}
        />
      </div>
      {custom && <p className="text-[11px] leading-snug text-subtle">Shaping a window turns this layout into a custom one.</p>}
    </div>
  );
}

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
            Drag the window anywhere on the preview, its corners or edges to make it any shape, and the round dot to round its corners.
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
              ? { type, dim: 0.25 }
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

import {
  animateShape,
  isShapeAnimated,
  keyShape,
  MASK_MODES,
  MASK_SHAPES,
  maskPath,
  maskPropPaths,
  maskShapePaths,
  stopAnimatingShape,
  updateMask,
  type Mask,
  type MaskMode,
  type MaskShape,
  type VideoItem,
} from '@clipper/core';
import { Button, cn, IconButton, Toggle } from '@clipper/ui';
import { Circle, Copy, Lasso, Pentagon, PenTool, Square, SquareRoundCorner, Trash2, type LucideIcon } from 'lucide-react';
import {
  armMaskTool,
  copyMaskShape,
  deleteMask,
  duplicateMaskShape,
  editMask,
  pasteMaskShape,
  popOutMaskArea,
  useMaskUi,
} from '../../state/masks';
import { NumberField } from '../common';
import { Section } from '../controls';
import { EaseControl, KeyedNumber, useItemEdit, useLocalTime } from './fields';

const TOOL_ICONS: Record<MaskShape, LucideIcon> = {
  rect: Square,
  roundrect: SquareRoundCorner,
  ellipse: Circle,
  polygon: Pentagon,
  pen: PenTool,
  lasso: Lasso,
};

/**
 * The clip's masks (SPEC §6.7): draw one with a tool, then shape it in the preview or here. A mask
 * cuts the clip out (or only limits effects, see "Cut out the clip"); its position, size, feather and
 * outline can be keyframed so it follows a subject.
 */
export function MaskSection({ item }: { item: VideoItem }) {
  const edit = useItemEdit<VideoItem>(item.id);
  const tool = useMaskUi((s) => s.tool);
  const maskId = useMaskUi((s) => s.maskId);
  const mask = item.masks.find((m) => m.id === maskId) ?? null;

  return (
    <Section id="masks" title="Masks" defaultOpen={item.masks.length > 0}>
      <div className="flex items-center gap-0.5" role="toolbar" aria-label="Mask tools">
        {MASK_SHAPES.map((s) => {
          const Icon = TOOL_ICONS[s.shape];
          return (
            <IconButton
              key={s.shape}
              label={`${s.label}: ${s.hint}`}
              size="sm"
              active={tool === s.shape}
              onClick={() => armMaskTool(tool === s.shape ? null : s.shape)}
            >
              <Icon size={14} />
            </IconButton>
          );
        })}
        <span className="ml-1 truncate text-[11px] text-subtle">
          {tool ? 'Draw in the preview' : item.masks.length === 0 ? 'Pick a shape, then draw it' : `${item.masks.length} of 8`}
        </span>
      </div>

      {item.masks.length > 0 && (
        <ul className="space-y-0.5">
          {item.masks.map((m) => (
            <li
              key={m.id}
              className={cn(
                'flex h-7 items-center gap-1 rounded-md border pr-0.5 pl-1.5',
                m.id === maskId ? 'border-accent bg-accent/10' : 'border-border',
                !m.enabled && 'opacity-60',
              )}
            >
              <Toggle
                checked={m.enabled}
                label={`${m.name} on`}
                onChange={(enabled) =>
                  edit.change(enabled ? 'Mask on' : 'Mask off', (it) => updateMask(it, m.id, (x) => ({ ...x, enabled })), true)
                }
              />
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left text-xs font-medium"
                title="Edit this mask in the preview"
                onClick={() => editMask(m.id === maskId ? null : m.id)}
              >
                {m.name}
              </button>
              <span className="shrink-0 text-[10px] text-subtle">{MASK_MODES.find((x) => x.mode === m.mode)?.label}</span>
              <IconButton label="Delete mask" size="sm" onClick={() => deleteMask(item.id, m.id)}>
                <Trash2 size={12} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}

      {mask && <MaskControls key={mask.id} item={item} mask={mask} />}
    </Section>
  );
}

function MaskControls({ item, mask }: { item: VideoItem; mask: Mask }) {
  const edit = useItemEdit<VideoItem>(item.id);
  const { inside } = useLocalTime(item);
  const clipboard = useMaskUi((s) => s.clipboard);
  const popZoom = useMaskUi((s) => s.popZoom);
  const id = mask.id;
  const change = (label: string, patch: Partial<Mask>): void =>
    edit.change(label, (it) => updateMask(it, id, (m) => ({ ...m, ...patch })), true);
  const shapeAnimated = isShapeAnimated(item, id);
  const allPaths = [...maskPropPaths(id), ...maskShapePaths(mask)];
  const { local } = useLocalTime(item);
  const path = (p: Parameters<typeof maskPath>[1]): string => maskPath(id, p);

  return (
    <div className="space-y-1.5 rounded-md border border-border p-2">
      <label className="flex h-7 items-center gap-2 rounded-md border border-border bg-surface-2 pl-2 text-xs">
        <span className="shrink-0 text-subtle">Mode</span>
        <select
          className="h-full min-w-0 flex-1 bg-transparent pr-1 text-right text-text outline-none"
          value={mask.mode}
          title={MASK_MODES.find((m) => m.mode === mask.mode)?.hint}
          onChange={(e) => change('Mask mode', { mode: e.target.value as MaskMode })}
        >
          {MASK_MODES.map((m) => (
            <option key={m.mode} value={m.mode}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-x-1.5 gap-y-1">
        <Toggle checked={mask.invert} onChange={(invert) => change('Invert mask', { invert })} label="Invert" className="h-7">
          Invert
        </Toggle>
        <Toggle
          checked={mask.cut}
          onChange={(cut) => change(cut ? 'Mask cuts the clip' : 'Mask only limits effects', { cut })}
          label="Cut out the clip"
          className="h-7"
        >
          Cut out the clip
        </Toggle>
      </div>
      <p className="text-[11px] leading-snug text-subtle">
        {mask.cut
          ? 'Only what is inside the masks shows. Turn this off to keep the whole clip and use the masks to limit effects.'
          : 'The whole clip shows. Set an effect to “inside masks” or “outside masks” in Effects.'}
      </p>
      <div className="grid grid-cols-2 gap-1.5">
        <KeyedNumber item={item} path={path('feather')} label="Feather" suffix="px" min={0} max={500} step={1} digits={0} edit={edit} />
        <KeyedNumber item={item} path={path('expansion')} label="Expand" suffix="px" min={-500} max={500} step={1} digits={0} edit={edit} />
        <KeyedNumber
          item={item}
          path={path('opacity')}
          label="Opacity"
          suffix="%"
          scale={100}
          min={0}
          max={100}
          step={1}
          digits={0}
          edit={edit}
          fallback={1}
        />
        <KeyedNumber
          item={item}
          path={path('scale')}
          label="Scale"
          suffix="%"
          scale={100}
          min={5}
          max={2000}
          step={1}
          digits={0}
          edit={edit}
          fallback={1}
        />
        <KeyedNumber item={item} path={path('x')} label="X" suffix="%" scale={100} min={-200} max={200} step={0.5} edit={edit} />
        <KeyedNumber item={item} path={path('y')} label="Y" suffix="%" scale={100} min={-200} max={200} step={0.5} edit={edit} />
        <KeyedNumber item={item} path={path('rotation')} label="Rotate" suffix="°" min={-720} max={720} step={1} edit={edit} />
      </div>
      <div className="flex flex-wrap gap-1">
        {shapeAnimated ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              disabled={!inside}
              onClick={() => edit.change('Key mask shape', (it) => keyShape(it, id, local), true)}
            >
              Key shape
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => edit.change('Stop animating mask shape', (it) => stopAnimatingShape(it, id, local), true)}
            >
              Stop animating shape
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            disabled={!inside}
            title="Lets you reshape the outline over time: move the playhead and drag its points"
            onClick={() => edit.change('Animate mask shape', (it) => animateShape(it, id, local), true)}
          >
            Animate shape
          </Button>
        )}
      </div>
      <EaseControl item={item} paths={allPaths} edit={edit} />
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="ghost" icon={<Copy size={13} />} onClick={() => copyMaskShape(item.id, id, false)}>
          Copy
        </Button>
        <Button size="sm" variant="ghost" onClick={() => copyMaskShape(item.id, id, true)} title="Copies the mask with its keyframes">
          Copy with keyframes
        </Button>
        <Button size="sm" variant="ghost" disabled={!clipboard} onClick={() => pasteMaskShape(item.id)}>
          Paste
        </Button>
        <Button size="sm" variant="ghost" onClick={() => duplicateMaskShape(item.id, id)}>
          Duplicate
        </Button>
      </div>
      <div className="space-y-1 border-t border-border pt-1.5">
        <div className="flex items-center gap-1.5">
          <NumberField
            className="w-28"
            label="Zoom"
            suffix="%"
            value={popZoom}
            min={100}
            max={400}
            step={5}
            digits={0}
            onChange={(v) => useMaskUi.setState({ popZoom: v })}
          />
          <Button size="sm" variant="secondary" className="flex-1" onClick={() => popOutMaskArea(item.id, id)}>
            Copy masked area to new layer
          </Button>
        </div>
        <p className="text-[11px] leading-snug text-subtle">
          Pops the area out above the clip with a zoom, outline and shadow. Change them in the new layer's Effects.
        </p>
      </div>
    </div>
  );
}

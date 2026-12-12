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
  type VideoItem,
} from '@clipper/core';
import { Button, cn, IconButton, Toggle, InfoTip, Menu, MenuContent, MenuItem, MenuTrigger, Select } from '@clipper/ui';
import { Copy, Plus, Trash2 } from 'lucide-react';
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
import { MASK_ICONS } from '../timeline/DrawTools';

/**
 * The clip's masks (SPEC §6.7): draw one with a tool, then shape it in the preview or here. A mask
 * cuts the clip out (or only limits effects, see "Cut out the clip"); its position, size, feather and
 * outline can be keyframed so it follows a subject.
 */
export function MaskSection({ item }: { item: VideoItem }) {
  const edit = useItemEdit<VideoItem>(item.id);
  const maskId = useMaskUi((s) => s.maskId);
  const mask = item.masks.find((m) => m.id === maskId) ?? null;

  return (
    <Section
      id="masks"
      title="Masks"
      empty={item.masks.length === 0}
      info={[
        'Add one with + or with the mask button above the timeline.',
        'Then draw it on the preview.',
        'Up to 8 on a clip. Click a name to edit that one.',
        'Cut out the clip: only what is inside shows.',
        'With it off, the mask only limits effects.',
      ]}
      action={
        <Menu>
          <MenuTrigger asChild>
            <IconButton label="Add mask" size="sm">
              <Plus size={14} />
            </IconButton>
          </MenuTrigger>
          <MenuContent align="end">
            {MASK_SHAPES.map((m) => {
              const Icon = MASK_ICONS[m.shape];
              return (
                <MenuItem key={m.shape} title={m.hint} onSelect={() => armMaskTool(m.shape)}>
                  <span className="flex items-center gap-2">
                    <Icon size={15} aria-hidden /> {m.label}
                  </span>
                </MenuItem>
              );
            })}
          </MenuContent>
        </Menu>
      }
    >
      {item.masks.length > 0 && (
        <ul className="space-y-0.5">
          {item.masks.map((m) => (
            <li
              key={m.id}
              className={cn(
                'flex h-8 animate-rise items-center gap-1.5 rounded-lg pr-0.5 pl-2',
                m.id === maskId ? 'bg-surface-3 ring-1 ring-accent ring-inset' : 'bg-surface-2',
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
    <div className="space-y-2 pt-1">
      <label className="flex h-7 items-center gap-2 rounded-lg bg-surface-3 pl-2 text-xs">
        <span className="shrink-0 text-subtle">Mode</span>
        <Select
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
        </Select>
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
          <Button size="sm" variant="secondary" className="min-w-0 flex-1" onClick={() => popOutMaskArea(item.id, id)}>
            Copy to new layer
          </Button>
          <InfoTip
            label="copying the masked area"
            points={[
              'Puts the masked area on a new layer above.',
              'It gets a zoom, outline and shadow.',
              "Change them in the new layer's Effects.",
            ]}
          />
        </div>
      </div>
    </div>
  );
}

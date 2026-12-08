import {
  adjacentKeyframe,
  clearKeyframes,
  isAnimated,
  isKeyframeable,
  keyframeIndexAt,
  removeKeyframe,
  setKeyframe,
  setPropertyValue,
  setStaticValue,
  toggleAnimation,
  updateItem,
  valueAt,
  type Ease,
  type Item,
  type ParamDef,
  type ParamValue,
  type Short,
} from '@clipper/core';
import { cn, Slider, Toggle } from '@clipper/ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { activeShort, beginGesture, commitShort, endGesture, previewShortGesture } from '../../state/editor';
import { setPosition, usePlayback } from '../../state/playback';
import { NumberField } from '../common';

/**
 * Edits one item with grouped undo: typing commits immediately; scrubbing a field or dragging a
 * slider previews and becomes one undo step when released.
 */
export function useItemEdit<T extends Item>(itemId: string) {
  const scrubbing = useRef(false);
  return {
    start(): void {
      scrubbing.current = true;
      beginGesture();
    },
    change(label: string, fn: (item: T) => T, final: boolean): void {
      if (scrubbing.current) {
        previewShortGesture((s) => updateItem<T>(s, itemId, fn));
        if (final) {
          scrubbing.current = false;
          endGesture(label);
        }
      } else {
        commitShort(label, (s) => updateItem<T>(s, itemId, fn));
      }
    },
  };
}
export type ItemEdit<T extends Item> = ReturnType<typeof useItemEdit<T>>;

/** Like useItemEdit, for changes to the short itself (transitions). */
export function useShortEdit() {
  const scrubbing = useRef(false);
  return {
    start(): void {
      scrubbing.current = true;
      beginGesture();
    },
    change(label: string, fn: (s: Short) => Short, final: boolean): void {
      if (scrubbing.current) {
        previewShortGesture(fn);
        if (final) {
          scrubbing.current = false;
          endGesture(label);
        }
      } else commitShort(label, fn);
    },
  };
}

/** The playhead as item-local time, clamped to the item (keyframes are set there). */
export function useLocalTime(item: Item): { local: number; inside: boolean } {
  const short = activeShort();
  const key = short ? `short:${short.id}` : '';
  const time = usePlayback((s) => (s.contextKey === key ? s.time : (s.positions[key] ?? 0)));
  const raw = time - item.start;
  return { local: Math.max(0, Math.min(item.duration, raw)), inside: raw >= 0 && raw <= item.duration };
}

function seekLocal(item: Item, local: number): void {
  const short = activeShort();
  if (short) setPosition(`short:${short.id}`, item.start + local);
}

const EASES: Array<{ value: Ease; label: string }> = [
  { value: 'linear', label: 'Linear' },
  { value: 'ease-in-out', label: 'Ease in-out' },
  { value: 'ease-out', label: 'Ease out' },
  { value: 'ease-in', label: 'Ease in' },
  { value: 'hold', label: 'Hold' },
];

/**
 * ◇ keyframe toggle with previous/next arrows. Filled: a keyframe sits at the playhead. Outlined
 * accent: the property is animated. Click adds or removes the keyframe at the playhead; Alt+click
 * stops animating (keeping the current value).
 */
export function KeyframeButton<T extends Item>({ item, path, edit, label }: { item: T; path: string; edit: ItemEdit<T>; label: string }) {
  const { local, inside } = useLocalTime(item);
  const animated = isAnimated(item, path);
  const track = item.keyframes[path];
  const here = keyframeIndexAt(track, local) >= 0;

  const click = (e: React.MouseEvent): void => {
    if (e.altKey && animated) {
      edit.change(`Stop animating ${label}`, (it) => clearKeyframes(it, path, local), true);
    } else if (!animated) {
      edit.change(`Animate ${label}`, (it) => toggleAnimation(it, path, local), true);
    } else if (here) {
      edit.change(
        `Remove keyframe`,
        (it) => ((it.keyframes[path]?.length ?? 0) <= 1 ? clearKeyframes(it, path, local) : removeKeyframe(it, path, local)),
        true,
      );
    } else {
      edit.change(`Add keyframe`, (it) => setKeyframe(it, path, local, valueAt(it, path, local)), true);
    }
  };

  return (
    <span className="flex shrink-0 items-center">
      <button
        type="button"
        aria-label={animated ? (here ? `Remove ${label} keyframe` : `Add ${label} keyframe`) : `Animate ${label}`}
        aria-pressed={here}
        title={
          !inside
            ? 'Move the playhead over the clip to place keyframes'
            : animated
              ? `${here ? 'Remove the' : 'Add a'} keyframe at the playhead (Alt+click: stop animating)`
              : `Animate ${label}: adds a keyframe at the playhead`
        }
        disabled={!inside}
        onClick={click}
        className="grid size-5 place-items-center disabled:opacity-30"
      >
        <span
          className={cn(
            'block size-2 rotate-45 border',
            here
              ? 'border-warning bg-warning'
              : animated
                ? 'border-warning bg-transparent'
                : 'border-subtle bg-transparent hover:border-text',
          )}
        />
      </button>
    </span>
  );
}

/**
 * Keyframe row for a group of properties, shown once any of them is animated: jump to the
 * previous/next keyframe, and the easing of the keyframes at the playhead (into the next one).
 */
export function EaseControl<T extends Item>({ item, paths, edit }: { item: T; paths: string[]; edit: ItemEdit<T> }) {
  const { local } = useLocalTime(item);
  if (!paths.some((p) => isAnimated(item, p))) return null;
  const prev = adjacentKeyframe(item, local, -1, paths);
  const next = adjacentKeyframe(item, local, 1, paths);
  const hits = paths.flatMap((p) => {
    const track = item.keyframes[p];
    const i = keyframeIndexAt(track, local);
    return i >= 0 ? [{ path: p, key: track![i]! }] : [];
  });
  return (
    <div className="flex h-6 items-center gap-1 text-[11px] text-subtle">
      <button
        type="button"
        aria-label="Previous keyframe"
        title="Previous keyframe"
        disabled={prev === null}
        className="grid size-5 place-items-center rounded hover:bg-surface-3 hover:text-text disabled:opacity-30"
        onClick={() => prev !== null && seekLocal(item, prev)}
      >
        <ChevronLeft size={13} />
      </button>
      <span>Keyframes</span>
      <button
        type="button"
        aria-label="Next keyframe"
        title="Next keyframe"
        disabled={next === null}
        className="grid size-5 place-items-center rounded hover:bg-surface-3 hover:text-text disabled:opacity-30"
        onClick={() => next !== null && seekLocal(item, next)}
      >
        <ChevronRight size={13} />
      </button>
      {hits.length > 0 && (
        <label className="ml-1 flex flex-1 items-center gap-1.5">
          Easing
          <select
            className="h-6 flex-1 rounded border border-border bg-surface-2 px-1 text-[11px] text-text outline-none"
            value={hits[0]!.key.ease}
            onChange={(e) => {
              const ease = e.target.value as Ease;
              edit.change(
                'Keyframe easing',
                (it) => hits.reduce((acc, h) => setKeyframe(acc, h.path, h.key.t, valueAt(acc, h.path, h.key.t), ease), it),
                true,
              );
            }}
          >
            {EASES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

/**
 * A keyframe-aware number: shows the value at the playhead; editing an animated property sets a
 * keyframe there, a static one just changes. `scale` converts stored → shown (e.g. 100 for %).
 */
export function KeyedNumber<T extends Item>({
  item,
  path,
  label,
  edit,
  suffix,
  scale = 1,
  offset = 0,
  step = 1,
  min,
  max,
  digits = 1,
  fallback = 0,
  keyframes = true,
}: {
  item: T;
  path: string;
  label: string;
  edit: ItemEdit<T>;
  suffix?: string;
  scale?: number;
  offset?: number;
  step?: number;
  min?: number;
  max?: number;
  digits?: number;
  fallback?: number;
  keyframes?: boolean;
}) {
  const { local } = useLocalTime(item);
  const shown = valueAt(item, path, local, fallback) * scale + offset;
  return (
    <div className="flex items-center gap-0.5">
      <NumberField
        className="flex-1"
        label={label}
        suffix={suffix}
        value={shown}
        step={step}
        min={min}
        max={max}
        digits={digits}
        onScrubStart={edit.start}
        onChange={(v, final) => edit.change(label, (it) => setPropertyValue(it, path, local, (v - offset) / scale), final)}
      />
      {keyframes && <KeyframeButton item={item} path={path} edit={edit} label={label} />}
    </div>
  );
}

/** A slider whose drag is one undo step. */
export function SliderGesture({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  onStart,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onStart: () => void;
  onChange: (value: number, final: boolean) => void;
}) {
  const active = useRef(false);
  const last = useRef(value);
  return (
    <div
      className="flex-1"
      onPointerDownCapture={() => {
        active.current = true;
        onStart();
      }}
      onPointerUpCapture={() => {
        if (!active.current) return;
        active.current = false;
        onChange(last.current, true);
      }}
    >
      <Slider
        label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(v) => {
          last.current = v;
          onChange(v, false);
        }}
      />
    </div>
  );
}

/** The two settings of a blurred background: how strongly it is blurred and how far the copy is enlarged. */
export function BlurFillControls({
  amount,
  zoom,
  onStart,
  onChange,
}: {
  amount: number;
  zoom: number;
  onStart: () => void;
  onChange: (patch: { amount?: number; zoom?: number }, final: boolean) => void;
}) {
  return (
    <div className="space-y-1.5" data-blur-fill>
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 text-xs text-subtle">Blur</span>
        <SliderGesture
          label="Blur intensity"
          value={Math.round(amount * 100)}
          min={0}
          max={100}
          onStart={onStart}
          onChange={(v, final) => onChange({ amount: v / 100 }, final)}
        />
        <span className="tabular w-9 shrink-0 text-right text-[11px] text-muted">{Math.round(amount * 100)}%</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 text-xs text-subtle">Zoom</span>
        <SliderGesture
          label="Background zoom"
          value={Math.round(zoom * 100)}
          min={100}
          max={300}
          onStart={onStart}
          onChange={(v, final) => onChange({ zoom: v / 100 }, final)}
        />
        <span className="tabular w-9 shrink-0 text-right text-[11px] text-muted">{Math.round(zoom * 100)}%</span>
      </div>
    </div>
  );
}

/** A keyframe-aware slider row: label, slider, readout, ◇. */
export function KeyedSlider<T extends Item>({
  item,
  path,
  label,
  edit,
  min,
  max,
  step = 1,
  scale = 1,
  fallback = 0,
  format,
}: {
  item: T;
  path: string;
  label: string;
  edit: ItemEdit<T>;
  min: number;
  max: number;
  step?: number;
  scale?: number;
  fallback?: number;
  format: (stored: number) => string;
}) {
  const { local } = useLocalTime(item);
  const v = valueAt(item, path, local, fallback);
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-xs text-subtle">{label}</span>
      <SliderGesture
        label={label}
        value={v * scale}
        min={min}
        max={max}
        step={step}
        onStart={edit.start}
        onChange={(n, final) => edit.change(label, (it) => setPropertyValue(it, path, local, n / scale), final)}
      />
      <span className="tabular w-14 shrink-0 text-right text-xs text-muted">{format(v)}</span>
      <KeyframeButton item={item} path={path} edit={edit} label={label} />
    </div>
  );
}

const UNIT: Record<string, { suffix: string; scale: number; digits: number }> = {
  px: { suffix: 'px', scale: 1, digits: 0 },
  deg: { suffix: '°', scale: 1, digits: 1 },
  s: { suffix: 's', scale: 1, digits: 2 },
  x: { suffix: '×', scale: 1, digits: 2 },
  dB: { suffix: 'dB', scale: 1, digits: 1 },
  percent: { suffix: '%', scale: 100, digits: 0 },
  Hz: { suffix: 'Hz', scale: 1, digits: 1 },
};

/**
 * One parameter from a registry schema (SPEC §9.2): numbers (keyframeable unless the schema says
 * not), selects, colours and switches. `path` is where its value lives on the item (e.g.
 * `effects.<id>.<key>`); `value` is its resolved static value.
 */
export function ParamField<T extends Item>({
  def,
  item,
  path = '',
  value,
  edit,
  write,
  onScrubStart,
}: {
  def: ParamDef;
  value: ParamValue;
  /** Parameters on an item (effects): keyframeable numbers, undo grouped through `edit`. */
  item?: T;
  path?: string;
  edit?: ItemEdit<T>;
  /** Parameters elsewhere (transitions): the write, and where a scrub starts. */
  write?: (v: ParamValue, final: boolean) => void;
  onScrubStart?: () => void;
}): ReactNode {
  const set = (v: ParamValue, final: boolean): void => {
    if (write) write(v, final);
    else edit?.change(def.label, (it) => setStaticValue(it, path, v), final);
  };
  const scrubStart = onScrubStart ?? edit?.start;
  if (def.type === 'number') {
    const unit = def.unit ? UNIT[def.unit]! : { suffix: '', scale: 1, digits: 2 };
    const step = (def.step ?? (def.max - def.min) / 100) * unit.scale;
    if (!write && item && edit && isKeyframeable(def))
      return (
        <KeyedNumber
          item={item}
          path={path}
          label={def.label}
          edit={edit}
          suffix={unit.suffix}
          scale={unit.scale}
          min={def.min * unit.scale}
          max={def.max * unit.scale}
          step={step}
          digits={unit.digits}
          fallback={typeof value === 'number' ? value : def.default}
        />
      );
    return (
      <NumberField
        label={def.label}
        suffix={unit.suffix}
        value={(typeof value === 'number' ? value : def.default) * unit.scale}
        min={def.min * unit.scale}
        max={def.max * unit.scale}
        step={step}
        digits={unit.digits}
        onScrubStart={scrubStart}
        onChange={(v, final) => set(v / unit.scale, final)}
      />
    );
  }
  if (def.type === 'select')
    return (
      <label className="flex h-7 items-center gap-2 rounded-md border border-border bg-surface-2 pl-2 text-xs">
        <span className="shrink-0 text-subtle">{def.label}</span>
        <select
          className="h-full min-w-0 flex-1 bg-transparent pr-1 text-right text-text outline-none"
          value={String(value)}
          onChange={(e) => set(e.target.value, true)}
        >
          {def.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          {def.open && !def.options.some((o) => o.value === value) && (
            <option value={String(value)}>{`${String(value)} (not installed)`}</option>
          )}
        </select>
      </label>
    );
  if (def.type === 'color')
    return (
      <label className="flex h-7 items-center gap-2 rounded-md border border-border bg-surface-2 px-2 text-xs">
        <span className="flex-1 text-subtle">{def.label}</span>
        <input
          type="color"
          value={String(value)}
          aria-label={def.label}
          className="h-5 w-8 cursor-pointer bg-transparent"
          onChange={(e) => set(e.target.value, true)}
        />
      </label>
    );
  return (
    <Toggle checked={value === true} onChange={(v) => set(v, true)} label={def.label} className="h-7">
      {def.label}
    </Toggle>
  );
}

import {
  addEffect,
  autoGrade,
  createId,
  cubeToRgba8,
  CURVE_CHANNELS,
  defaultParams,
  effectDef,
  effectValues,
  encodeLut,
  HSL_BANDS,
  newEffect,
  parseCube,
  removeEffect,
  setPropertyValue,
  setStaticValue,
  WHEELS,
  type CurveChannel,
  type HslBand,
  type NumberParam,
  type VideoItem,
} from '@clipper/core';
import { Button, cn, IconButton } from '@clipper/ui';
import { ChevronDown, ChevronRight, CopyCheck, Eye, RotateCcw, Wand2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { sampleFrame } from '../../engine/sample-frame';
import { stableResolver } from '../../engine/source-short';
import { useColourUi, type ColourTab } from '../../state/colour-ui';
import { applyGradeToAll, notify, useEditor } from '../../state/editor';
import { Segmented } from '../common';
import { ColourWheel, CurveEditor } from './ColourControls';
import { KeyframeButton, SliderGesture, useItemEdit, useLocalTime, type ItemEdit } from './fields';

const TABS: Array<{ value: ColourTab; label: string; title: string }> = [
  { value: 'basic', label: 'Basic', title: 'Light, colour and detail' },
  { value: 'curves', label: 'Curves', title: 'Tone curves: all channels, red, green, blue' },
  { value: 'wheels', label: 'Wheels', title: 'Colour wheels for shadows, midtones and highlights' },
  { value: 'hsl', label: 'HSL', title: 'Change one colour at a time' },
  { value: 'lut', label: 'LUT', title: 'Use a .cube look made in another app' },
];

const BASIC: Array<[string, string[]]> = [
  ['Light', ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks']],
  ['Colour', ['temperature', 'tint', 'saturation', 'vibrance', 'hue']],
  ['Detail', ['sharpen', 'clarity', 'vignette', 'fade']],
];

const CHANNELS: Array<{ value: CurveChannel; label: string; colour: string }> = [
  { value: 'curveRgb', label: 'All', colour: '#e5e5e5' },
  { value: 'curveR', label: 'Red', colour: '#ff5a5f' },
  { value: 'curveG', label: 'Green', colour: '#4cc366' },
  { value: 'curveB', label: 'Blue', colour: '#4a9eff' },
];

/** Largest imported table kept in a project; bigger files are resampled to it. */
const MAX_LUT = 33;

const gradeDef = () => effectDef('grade')!;
const numberDef = (key: string): NumberParam => gradeDef().params.find((p) => p.key === key) as NumberParam;

/** The advanced colour controls of one video clip. */
export function ColorSection({ item }: { item: VideoItem }) {
  const { open, tab } = useColourUi();
  const edit = useItemEdit<VideoItem>(item.id);
  const { local } = useLocalTime(item);
  const grade = item.effects.find((e) => e.type === 'grade');
  // The id the grade will have once a control is first moved, so keyframe paths exist before the effect does.
  const [nextId] = useState(() => createId('fx'));
  const id = grade?.id ?? nextId;
  const values = grade ? effectValues(grade, item, local) : defaultParams(gradeDef().params);

  /** Edits that create the grade (first in the stack, so filters and effects work on the corrected picture). */
  const gradeEdit: ItemEdit<VideoItem> = useMemo(
    () => ({
      start: edit.start,
      change: (label, fn, final) =>
        edit.change(
          label,
          (it) => fn(it.effects.some((e) => e.type === 'grade') ? it : addEffect(it, { ...newEffect('grade'), id: nextId }, 0)),
          final,
        ),
    }),
    [edit, nextId],
  );
  const path = (key: string): string => `effects.${id}.${key}`;
  const setText = (label: string, patch: Record<string, string>, final: boolean): void =>
    gradeEdit.change(label, (it) => Object.entries(patch).reduce((acc, [k, v]) => setStaticValue(acc, path(k), v), it), final);
  const setNumbers = (label: string, patch: Record<string, number>, final: boolean): void =>
    gradeEdit.change(label, (it) => Object.entries(patch).reduce((acc, [k, v]) => setPropertyValue(acc, path(k), local, v), it), final);

  const num = (key: string): number => Number(values[key] ?? numberDef(key).default);
  const text = (key: string): string => String(values[key] ?? '');
  const slider = (key: string, label = numberDef(key).label) => (
    <GradeSlider key={key} item={item} path={path(key)} def={numberDef(key)} label={label} value={num(key)} edit={gradeEdit} />
  );

  return (
    <section data-colour>
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-expanded={open}
          className="flex items-center gap-1 text-[11px] font-semibold tracking-wide text-subtle uppercase hover:text-text"
          onClick={() => useColourUi.setState({ open: !open })}
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          Colour
          {grade && <span className="size-1.5 rounded-full bg-accent" title="This clip has colour changes" />}
        </button>
        {open && (
          <span className="flex items-center">
            <AutoButton item={item} local={local} apply={(patch) => setNumbers('Auto colour', patch, true)} />
            <IconButton
              label="Hold to see the original"
              size="sm"
              disabled={!grade}
              onPointerDown={() => useColourUi.setState({ compareId: item.id })}
              onPointerUp={() => useColourUi.setState({ compareId: null })}
              onPointerLeave={() => useColourUi.setState({ compareId: null })}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && useColourUi.setState({ compareId: item.id })}
              onKeyUp={() => useColourUi.setState({ compareId: null })}
              onBlur={() => useColourUi.setState({ compareId: null })}
            >
              <Eye size={13} />
            </IconButton>
            <IconButton label="Use this colour on every clip" size="sm" onClick={() => applyGradeToAll(item.id)}>
              <CopyCheck size={13} />
            </IconButton>
            <IconButton
              label="Reset colour"
              size="sm"
              disabled={!grade}
              onClick={() => grade && edit.change('Reset colour', (it) => removeEffect(it, grade.id), true)}
            >
              <RotateCcw size={13} />
            </IconButton>
          </span>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          <Segmented<ColourTab> value={tab} onChange={(t) => useColourUi.setState({ tab: t })} options={TABS} />
          {tab === 'basic' &&
            BASIC.map(([title, keys]) => (
              <div key={title} className="space-y-1.5">
                <div className="text-[11px] text-subtle">{title}</div>
                {keys.map((k) => slider(k))}
              </div>
            ))}
          {tab === 'curves' && <Curves text={text} start={edit.start} set={setText} />}
          {tab === 'wheels' && (
            <div className="space-y-3">
              {WHEELS.map((w) => (
                <div key={w.id} className="space-y-1.5">
                  <div className="text-center text-[11px] text-subtle">{w.label}</div>
                  <ColourWheel
                    label={w.label}
                    x={num(`${w.id}X`)}
                    y={num(`${w.id}Y`)}
                    onStart={edit.start}
                    onChange={(x, y, final) => setNumbers(`${w.label} colour`, { [`${w.id}X`]: x, [`${w.id}Y`]: y }, final)}
                  />
                  {slider(`${w.id}L`, 'Level')}
                </div>
              ))}
            </div>
          )}
          {tab === 'hsl' && <Hsl slider={slider} />}
          {tab === 'lut' && (
            <Lut
              name={text('lutName')}
              loaded={!!text('lutData')}
              set={(patch) => setText('Imported LUT', patch, true)}
              strength={slider('lutAmount', 'Strength')}
            />
          )}
        </div>
      )}
    </section>
  );
}

function GradeSlider({
  item,
  path,
  def,
  label,
  value,
  edit,
}: {
  item: VideoItem;
  path: string;
  def: NumberParam;
  label: string;
  value: number;
  edit: ItemEdit<VideoItem>;
}) {
  const { local } = useLocalTime(item);
  const scale = def.unit === 'percent' ? 100 : 1;
  const set = (v: number, final: boolean): void => edit.change(def.label, (it) => setPropertyValue(it, path, local, v), final);
  const shown = def.unit === 'percent' ? `${Math.round(value * 100)}` : def.unit === 'deg' ? `${Math.round(value)}°` : value.toFixed(2);
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        className="w-[72px] shrink-0 truncate text-left text-xs text-subtle hover:text-text"
        title={`${label} (click to reset)`}
        onClick={() => value !== def.default && set(def.default, true)}
      >
        {label}
      </button>
      <SliderGesture
        label={def.label}
        value={value * scale}
        min={def.min * scale}
        max={def.max * scale}
        step={(def.step ?? 0.01) * scale}
        onStart={edit.start}
        onChange={(v, final) => set(v / scale, final)}
      />
      <span className={cn('tabular w-9 shrink-0 text-right text-[11px]', value === def.default ? 'text-subtle' : 'text-text')}>
        {shown}
      </span>
      <KeyframeButton item={item} path={path} edit={edit} label={def.label} />
    </div>
  );
}

function Curves({
  text,
  start,
  set,
}: {
  text: (key: string) => string;
  start: () => void;
  set: (label: string, patch: Record<string, string>, final: boolean) => void;
}) {
  const [channel, setChannel] = useState<CurveChannel>(CURVE_CHANNELS[0]);
  const current = CHANNELS.find((c) => c.value === channel)!;
  return (
    <div className="space-y-1.5">
      <Segmented<CurveChannel> value={channel} onChange={setChannel} options={CHANNELS} />
      <CurveEditor
        key={channel}
        value={text(channel)}
        colour={current.colour}
        label={`${current.label} curve`}
        onStart={start}
        onChange={(v, final) => set(`${current.label} curve`, { [channel]: v }, final)}
      />
      <div className="flex items-center justify-between gap-2 text-[11px] text-subtle">
        <span>Press to add a point, double-click to remove it.</span>
        <Button
          size="sm"
          variant="ghost"
          disabled={!text(channel)}
          onClick={() => {
            start();
            set(`Reset ${current.label} curve`, { [channel]: '' }, true);
          }}
        >
          Reset
        </Button>
      </div>
    </div>
  );
}

function Hsl({ slider }: { slider: (key: string, label?: string) => React.ReactNode }) {
  const [band, setBand] = useState<HslBand>('red');
  return (
    <div className="space-y-2">
      <div className="flex justify-between" role="radiogroup" aria-label="Colour to change">
        {HSL_BANDS.map((b) => (
          <button
            key={b.id}
            type="button"
            role="radio"
            aria-checked={band === b.id}
            aria-label={b.label}
            title={b.label}
            className={cn('size-6 rounded-full border-2', band === b.id ? 'border-text' : 'border-transparent')}
            style={{ background: b.swatch }}
            onClick={() => setBand(b.id)}
          />
        ))}
      </div>
      {slider(`hsl_${band}_h`, 'Hue')}
      {slider(`hsl_${band}_s`, 'Saturation')}
      {slider(`hsl_${band}_l`, 'Lightness')}
    </div>
  );
}

function Lut({
  name,
  loaded,
  set,
  strength,
}: {
  name: string;
  loaded: boolean;
  set: (patch: Record<string, string>) => void;
  strength: React.ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const load = async (file: File): Promise<void> => {
    try {
      const lut = parseCube(await file.text());
      const data = encodeLut(cubeToRgba8(lut, Math.min(MAX_LUT, lut.size)));
      set({ lutData: data, lutName: lut.title || file.name.replace(/\.cube$/i, '') });
    } catch (error) {
      notify(`Couldn't read that LUT. ${error instanceof Error ? error.message : ''}`, 'error');
    }
  };
  return (
    <div className="space-y-2">
      <input
        ref={input}
        type="file"
        accept=".cube"
        className="hidden"
        aria-label="LUT file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void load(file);
        }}
      />
      <Button size="sm" className="w-full" onClick={() => input.current?.click()}>
        {loaded ? 'Choose another .cube file' : 'Import a .cube file'}
      </Button>
      {loaded ? (
        <>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate" title={name}>
              {name || 'Imported look'}
            </span>
            <Button size="sm" variant="ghost" onClick={() => set({ lutData: '', lutName: '' })}>
              Remove
            </Button>
          </div>
          {strength}
        </>
      ) : (
        <p className="text-[11px] text-subtle">
          A LUT is a colour look exported by another editor. It is saved inside your project. Ready-made looks are under Effects, Filters.
        </p>
      )}
    </div>
  );
}

function AutoButton({ item, local, apply }: { item: VideoItem; local: number; apply: (patch: Record<string, number>) => void }) {
  const runtime = useEditor((s) => s.media);
  const [busy, setBusy] = useState(false);
  const run = async (): Promise<void> => {
    const media = stableResolver(runtime)(item.mediaId);
    if (!media) return;
    setBusy(true);
    try {
      const pixels = await sampleFrame(media, (item.sourceIn + (item.freeze ? 0 : local * item.speed)) / 1e6);
      if (!pixels) throw new Error('no frame');
      const patch = autoGrade(pixels);
      apply(patch as Record<string, number>);
    } catch {
      notify("Couldn't read the picture to correct it.", 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <IconButton label="Auto correct" size="sm" disabled={busy} onClick={() => void run()}>
      <Wand2 size={13} />
    </IconButton>
  );
}

import {
  autoGrade,
  cubeToRgba8,
  CURVE_CHANNELS,
  effectDef,
  effectValues,
  encodeLut,
  formatCurve,
  HSL_BANDS,
  parseCube,
  resolveStatic,
  setPropertyValue,
  setStaticValue,
  updateEffect,
  WHEELS,
  type ColourTool,
  type CurveChannel,
  type Effect,
  type HslBand,
  type NumberParam,
  type VideoItem,
} from '@clipper/core';
import { Button, cn, IconButton, InfoTip } from '@clipper/ui';
import { CopyCheck, Eye, RotateCcw, Wand2 } from 'lucide-react';
import { useState, useRef, type ReactNode } from 'react';
import { sampleFrame } from '../../engine/sample-frame';
import { stableResolver } from '../../engine/source-short';
import { useColourUi } from '../../state/colour-ui';
import { applyGradeToAll, notify, useEditor } from '../../state/editor';
import { Segmented } from '../common';
import { GroupLabel, SliderRow } from '../controls';
import { ColourWheel, CurveEditor } from './ColourControls';
import { KeyframeButton, SliderGesture, useItemEdit, useLocalTime, type ItemEdit } from './fields';

/**
 * The controls of the advanced colour effects (Colour correction, Curves, Colour wheels, HSL, LUT). Each is shown inside
 * its own effect in the Inspector, once the effect is on the clip.
 */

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

/** Colour ramps behind the sliders that move a colour, so which way to drag is plain. */
const TRACKS: Record<string, string> = {
  temperature: 'linear-gradient(90deg, #4a8fe7, #d8d8d8, #f2a63b)',
  tint: 'linear-gradient(90deg, #3fbf6b, #d8d8d8, #d65ab8)',
  saturation: 'linear-gradient(90deg, #9a9a9a, #e5484d, #ffd60a, #46a758, #0090ff)',
  vibrance: 'linear-gradient(90deg, #9a9a9a, #c98a8a, #46a758)',
  hue: 'linear-gradient(90deg, #00c2c2, #3b5bff, #d03bd0, #e5484d, #ffb800, #46a758, #00c2c2)',
  exposure: 'linear-gradient(90deg, #222, #888, #f4f4f4)',
};

/** One-click curves, for the curve of all channels. */
const CURVE_PRESETS: Array<{ label: string; points: Array<[number, number]> }> = [
  {
    label: 'Contrast',
    points: [
      [0, 0],
      [0.27, 0.19],
      [0.73, 0.81],
      [1, 1],
    ],
  },
  {
    label: 'Matte',
    points: [
      [0, 0.11],
      [0.3, 0.3],
      [0.75, 0.76],
      [1, 0.95],
    ],
  },
  {
    label: 'Brighter',
    points: [
      [0, 0],
      [0.5, 0.63],
      [1, 1],
    ],
  },
  {
    label: 'Darker',
    points: [
      [0, 0],
      [0.5, 0.37],
      [1, 1],
    ],
  },
];

/** Largest imported table kept in a project; bigger files are resampled to it. */
const MAX_LUT = 33;

export function ColourToolBody({ item, effect }: { item: VideoItem; effect: Effect }) {
  const tool = effect.type as ColourTool;
  const def = effectDef(tool)!;
  const edit = useItemEdit<VideoItem>(item.id);
  const { local } = useLocalTime(item);
  const values = effectValues(effect, item, local);

  const numberDef = (key: string): NumberParam => def.params.find((p) => p.key === key) as NumberParam;
  const path = (key: string): string => `effects.${effect.id}.${key}`;
  const setText = (label: string, patch: Record<string, string>, final: boolean): void =>
    edit.change(label, (it) => Object.entries(patch).reduce((acc, [k, v]) => setStaticValue(acc, path(k), v), it), final);
  const setNumbers = (label: string, patch: Record<string, number>, final: boolean): void =>
    edit.change(label, (it) => Object.entries(patch).reduce((acc, [k, v]) => setPropertyValue(acc, path(k), local, v), it), final);
  const reset = (): void =>
    edit.change(
      `Reset ${def.name}`,
      (it) => {
        const keyframes = { ...it.keyframes };
        for (const p of def.params) delete keyframes[path(p.key)];
        return updateEffect({ ...it, keyframes }, effect.id, (e) => ({ ...e, params: resolveStatic(def.params, {}) }));
      },
      true,
    );

  const num = (key: string): number => Number(values[key] ?? numberDef(key).default);
  const text = (key: string): string => String(values[key] ?? '');
  const slider = (key: string, label = numberDef(key).label, track = TRACKS[key]) => (
    <GradeSlider key={key} item={item} path={path(key)} def={numberDef(key)} label={label} value={num(key)} edit={edit} track={track} />
  );

  return (
    <div className="space-y-2" data-colour={tool}>
      <div className="flex items-center gap-0.5">
        {tool === 'colour-correction' && <AutoButton item={item} local={local} apply={(patch) => setNumbers('Auto colour', patch, true)} />}
        <span className="flex-1" />
        <IconButton
          label="Hold to see the original"
          size="sm"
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
        <IconButton label={`Reset ${def.name}`} size="sm" onClick={reset}>
          <RotateCcw size={13} />
        </IconButton>
      </div>

      {tool === 'colour-correction' &&
        BASIC.map(([title, keys]) => (
          <div key={title} className="space-y-1">
            <GroupLabel>{title}</GroupLabel>
            {keys.map((k) => slider(k))}
          </div>
        ))}
      {tool === 'colour-curves' && <Curves text={text} start={edit.start} set={setText} />}
      {tool === 'colour-wheels' && (
        <div className="grid grid-cols-3 gap-2">
          {WHEELS.map((w) => {
            const level = numberDef(`${w.id}L`);
            const value = num(`${w.id}L`);
            return (
              <div key={w.id} className="min-w-0 space-y-1">
                <div className="text-center text-[11px] font-semibold text-muted">{w.label}</div>
                <ColourWheel
                  label={w.label}
                  x={num(`${w.id}X`)}
                  y={num(`${w.id}Y`)}
                  onStart={edit.start}
                  onChange={(x, y, final) => setNumbers(`${w.label} colour`, { [`${w.id}X`]: x, [`${w.id}Y`]: y }, final)}
                />
                <div className="flex items-center gap-1">
                  <SliderGesture
                    label={level.label}
                    value={value * 100}
                    min={level.min * 100}
                    max={level.max * 100}
                    step={1}
                    onStart={edit.start}
                    onChange={(v, final) => setNumbers(level.label, { [`${w.id}L`]: v / 100 }, final)}
                  />
                  <KeyframeButton item={item} path={path(`${w.id}L`)} edit={edit} label={level.label} />
                </div>
                <button
                  type="button"
                  className="tabular block w-full text-center text-[10px] text-subtle hover:text-text"
                  title="Reset this range"
                  onClick={() => setNumbers(`Reset ${w.label}`, { [`${w.id}X`]: 0, [`${w.id}Y`]: 0, [`${w.id}L`]: 0 }, true)}
                >
                  Level {Math.round(value * 100)} · reset
                </button>
              </div>
            );
          })}
        </div>
      )}
      {tool === 'colour-hsl' && <Hsl slider={slider} />}
      {tool === 'colour-lut' && (
        <Lut
          name={text('lutName')}
          loaded={!!text('lutData')}
          set={(patch) => setText('Imported LUT', patch, true)}
          strength={slider('lutAmount', 'Strength')}
        />
      )}
    </div>
  );
}

function GradeSlider({
  item,
  path,
  def,
  label,
  value,
  edit,
  track,
}: {
  item: VideoItem;
  path: string;
  def: NumberParam;
  label: string;
  value: number;
  edit: ItemEdit<VideoItem>;
  track?: string;
}) {
  const { local } = useLocalTime(item);
  const scale = def.unit === 'percent' ? 100 : 1;
  const set = (v: number, final: boolean): void => edit.change(def.label, (it) => setPropertyValue(it, path, local, v), final);
  return (
    <SliderRow
      label={label}
      name={def.label}
      value={value * scale}
      min={def.min * scale}
      max={def.max * scale}
      step={(def.step ?? 0.01) * scale}
      suffix={def.unit === 'deg' ? '°' : undefined}
      def={def.default * scale}
      track={track}
      onStart={edit.start}
      onChange={(v, final) => set(v / scale, final)}
      after={<KeyframeButton item={item} path={path} edit={edit} label={def.label} />}
    />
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
    <div className="space-y-2">
      <Segmented<CurveChannel> value={channel} onChange={setChannel} options={CHANNELS} />
      <CurveEditor
        key={channel}
        value={text(channel)}
        colour={current.colour}
        label={`${current.label} curve`}
        onStart={start}
        onChange={(v, final) => set(`${current.label} curve`, { [channel]: v }, final)}
      />
      {channel === CURVE_CHANNELS[0] && (
        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Ready-made curves">
          {CURVE_PRESETS.map((p) => (
            <Button
              key={p.label}
              size="sm"
              className="px-0"
              onClick={() => set(`${p.label} curve`, { [channel]: formatCurve(p.points.map(([x, y]) => ({ x, y }))) }, true)}
            >
              {p.label}
            </Button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 text-[11px] text-subtle">
        <span>Drag to shape. Double-click a point to remove it.</span>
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

function Hsl({ slider }: { slider: (key: string, label?: string, track?: string) => ReactNode }) {
  const [band, setBand] = useState<HslBand>('red');
  const current = HSL_BANDS.find((b) => b.id === band)!;
  const hue = (shift: number): string => `hsl(${(current.hue + shift + 360) % 360} 70% 52%)`;
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between pb-1" role="radiogroup" aria-label="Colour to change">
        {HSL_BANDS.map((b) => (
          <button
            key={b.id}
            type="button"
            role="radio"
            aria-checked={band === b.id}
            aria-label={b.label}
            title={b.label}
            className={cn('size-6 rounded-full', band === b.id && 'ring-2 ring-accent ring-offset-2 ring-offset-surface')}
            style={{ background: b.swatch }}
            onClick={() => setBand(b.id)}
          />
        ))}
      </div>
      {slider(`hsl_${band}_h`, 'Hue', `linear-gradient(90deg, ${hue(-40)}, ${hue(0)}, ${hue(40)})`)}
      {slider(`hsl_${band}_s`, 'Saturation', `linear-gradient(90deg, #9a9a9a, ${current.swatch})`)}
      {slider(`hsl_${band}_l`, 'Lightness', `linear-gradient(90deg, #222, ${current.swatch}, #f4f4f4)`)}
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
  strength: ReactNode;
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
        <div className="flex items-center gap-1 text-[11px] text-subtle">
          No LUT chosen
          <InfoTip
            label="LUT files"
            points={[
              'A LUT is a colour look exported by another editor.',
              'It is saved inside your project.',
              'Ready-made looks are under Effects, Filters.',
            ]}
          />
        </div>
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
    <Button size="sm" variant="primary" aria-label="Auto correct" icon={<Wand2 size={13} />} disabled={busy} onClick={() => void run()}>
      Auto
    </Button>
  );
}

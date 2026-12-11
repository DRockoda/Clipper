import {
  BLEND_MODES,
  newEffect,
  cardDef,
  CANVAS_PRESETS,
  DEFAULT_CROP,
  DEFAULT_TRANSFORM,
  expandLinked,
  findItem,
  findTransition,
  isFramed,
  formatClock,
  frameDurationMicros,
  insertFreezeFrame,
  listTransitions,
  liveSlots,
  MAX_SPEED,
  maxTransitionDuration,
  MIN_SPEED,
  removeTransitions,
  setSpeed,
  SPEED_RAMPS,
  transitionDef,
  transitionValues,
  updateTransition,
  valueAt,
  withFitMode,
  type AudioItem,
  type Crop,
  type Duck,
  type FitMode,
  type Item,
  type MediaAsset,
  type Short,
  type TextItem,
  type Transition,
  type VideoItem,
  type VisualItem,
} from '@clipper/core';
import { Button, cn, EmptyState, IconButton, Panel, Toggle } from '@clipper/ui';
import type { ReactNode } from 'react';
import { FlipHorizontal2, FlipVertical2, RotateCcw, Snowflake, SlidersHorizontal, Trash2 } from 'lucide-react';
import { activeShort, applySpeedRampTo, commitShort, mediaAsset, select, updateShort, useEditor } from '../state/editor';
import { seek, shortTime } from '../state/playback';
import { applyProfile, useActiveProfile } from '../state/profiles';
import { openTemplateDialog, setShortFormat, useAllTemplates } from '../state/templates';
import { NumberField, SectionTitle, Segmented } from './common';
import { SITE_NAME } from './LinkImportDialog';
import { EffectsSection } from './inspector/EffectsSection';
import {
  BlurFillControls,
  EaseControl,
  KeyedNumber,
  KeyedSlider,
  ParamField,
  useItemEdit,
  useLocalTime,
  useShortEdit,
} from './inspector/fields';
import { CanvasSection } from './inspector/CanvasSection';
import { CardSection } from './inspector/CardSection';
import { ColorSection } from './inspector/ColorSection';
import { LayoutSection } from './inspector/LayoutSection';
import { MaskSection } from './inspector/MaskSection';
import { TextSection } from './inspector/TextSection';

export function Inspector({ title = 'Inspector' }: { title?: ReactNode }) {
  const short = useEditor((s) => activeShort(s));
  const selection = useEditor((s) => s.selection);
  const mode = useEditor((s) => s.mode);
  const refs = short ? selection.map((id) => findItem(short, id)).filter((r) => !!r) : [];
  const video = refs.find((r) => r.item.type === 'video')?.item as VideoItem | undefined;
  const audio = refs.find((r) => r.item.type === 'audio')?.item as AudioItem | undefined;
  const text = refs.find((r) => r.item.type === 'text')?.item as TextItem | undefined;
  const visual: VisualItem | undefined = text ?? video;
  // A clip a preset has framed: its window is the preset's (change it in the preset's options), so it gets no layout and no mask.
  const presetClip = !!video && (!!video.slotId || (isFramed(short) && !!video.layout));
  const transitionId = short && refs.length === 0 ? selection.find((id) => findTransition(short, id)) : undefined;

  if (mode === 'source') return <SourceInfo title={title} />;

  return (
    <Panel title={title}>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3">
        {refs.length > 0 && (
          <ClipHeader
            item={(text ?? video ?? audio ?? refs[0]!.item) as Item}
            count={new Set(refs.map((r) => r.item.linkGroupId ?? r.item.id)).size}
          />
        )}
        {text && (text.card ? <CardSection key={`x-${text.id}`} item={text} /> : <TextSection key={`x-${text.id}`} item={text} />)}
        {video && !text && !presetClip && <LayoutSection key={`l-${video.id}`} item={video} />}
        {visual && <TransformSection key={`t-${visual.id}`} item={visual} />}
        {video && !text && <ColorSection key={`g-${video.id}`} item={video} />}
        {video && !text && !video.layout && <CropSection key={`c-${video.id}`} item={video} />}
        {video && !text && !presetClip && !video.layout && <MaskSection key={`m-${video.id}`} item={video} />}
        {visual && <EffectsSection key={`e-${visual.id}`} item={visual} />}
        {(video ?? audio) && !text && <TimeSection key={`s-${(video ?? audio)!.id}`} item={(video ?? audio)!} />}
        {audio && !text && <AudioSection key={`a-${audio.id}`} item={audio} />}
        {audio && !text && <EffectsSection key={`ae-${audio.id}`} item={audio} title="Sound effects" />}
        {transitionId && short && <TransitionSection key={transitionId} short={short} id={transitionId} />}
        {refs.length === 0 && !transitionId && short && <CanvasSection key={`c-${short.id}`} short={short} />}
        {refs.length === 0 && !transitionId && short && <ShortSection short={short} />}
        {!short && (
          <EmptyState icon={<SlidersHorizontal size={26} />} title="Nothing selected">
            Select a clip to change its position, size, effects and sound.
          </EmptyState>
        )}
      </div>
    </Panel>
  );
}

function ClipHeader({ item, count }: { item: Item; count: number }) {
  const media = useEditor((s) => mediaAsset(item.type === 'text' ? null : item.mediaId, s));
  const name = item.type === 'text' ? (item.card ? (cardDef(item.card.kind)?.name ?? 'Card') : 'Text') : (media?.name ?? 'Clip');
  return (
    <div>
      <div className="truncate text-[13px] font-medium" title={name}>
        {count > 1 ? `${count} clips selected` : name}
      </div>
      <div className="tabular mt-0.5 text-[11px] text-subtle">
        {(item.duration / 1e6).toFixed(2)} s on the timeline
        {item.type !== 'text' &&
          (item.type === 'video' && item.freeze ? ' · frozen frame' : ` · from ${(item.sourceIn / 1e6).toFixed(2)} s`)}
      </div>
    </div>
  );
}

const TRANSFORM_PATHS = ['transform.x', 'transform.y', 'transform.scale', 'transform.rotation', 'transform.opacity'];

/** Position, size, rotation and opacity: keyframe-aware (◇ animates a property). */
function TransformSection({ item }: { item: VisualItem }) {
  const edit = useItemEdit<VisualItem>(item.id);
  const t = item.transform;
  const media = useEditor((s) => mediaAsset(item.type === 'video' ? item.mediaId : null, s));
  const canvas = useEditor((s) => activeShort(s)?.canvas);
  const flip = (patch: Partial<VisualItem['transform']>): void =>
    edit.change('Flip', (it) => ({ ...it, transform: { ...it.transform, ...patch } }), true);

  return (
    <section className="space-y-1.5">
      <SectionTitle
        action={
          <IconButton
            label="Reset transform"
            size="sm"
            onClick={() =>
              edit.change(
                'Reset transform',
                (it) => {
                  const keyframes = { ...it.keyframes };
                  for (const p of TRANSFORM_PATHS) delete keyframes[p];
                  return {
                    ...it,
                    keyframes,
                    transform:
                      it.type === 'text' ? { ...DEFAULT_TRANSFORM, x: it.transform.x, y: it.transform.y } : { ...DEFAULT_TRANSFORM },
                  };
                },
                true,
              )
            }
          >
            <RotateCcw size={13} />
          </IconButton>
        }
      >
        Transform
      </SectionTitle>
      {item.type === 'video' && !item.layout && (
        <Segmented<FitMode>
          value={item.fit}
          // The picture keeps the size it shows: Fill and Fit measure the scale from different sizes.
          onChange={(fit) =>
            edit.change(
              'Fit',
              (it) =>
                canvas && it.type === 'video'
                  ? withFitMode(it, fit, canvas, { width: media?.width || 1920, height: media?.height || 1080 })
                  : ({ ...it, fit } as VisualItem),
              true,
            )
          }
          options={[
            { value: 'fill', label: 'Fill', title: 'Cover the whole frame (crops the sides)' },
            { value: 'fit', label: 'Fit', title: 'Show the whole picture (bars)' },
            { value: 'blur-fill', label: 'Blur fill', title: 'Fit, with a blurred copy behind it' },
          ]}
        />
      )}
      {item.type === 'video' && !item.layout && item.fit === 'blur-fill' && (
        <BlurFillControls
          amount={item.fillBlur}
          zoom={item.fillZoom}
          onStart={edit.start}
          onChange={(patch, final) =>
            edit.change(
              'Background blur',
              (it) =>
                it.type === 'video'
                  ? {
                      ...it,
                      ...(patch.amount !== undefined ? { fillBlur: patch.amount } : {}),
                      ...(patch.zoom !== undefined ? { fillZoom: patch.zoom } : {}),
                    }
                  : it,
              final,
            )
          }
        />
      )}
      <div className="grid grid-cols-2 gap-1.5">
        <KeyedNumber item={item} path="transform.x" label="X" suffix="%" scale={100} step={0.5} edit={edit} fallback={0.5} />
        <KeyedNumber item={item} path="transform.y" label="Y" suffix="%" scale={100} step={0.5} edit={edit} fallback={0.5} />
        <KeyedNumber
          item={item}
          path="transform.scale"
          label="Scale"
          suffix="%"
          scale={100}
          min={2}
          max={2000}
          step={1}
          edit={edit}
          fallback={1}
        />
        <KeyedNumber item={item} path="transform.rotation" label="Rotate" suffix="°" min={-720} max={720} step={1} edit={edit} />
      </div>
      <KeyedSlider
        item={item}
        path="transform.opacity"
        label="Opacity"
        min={0}
        max={100}
        scale={100}
        fallback={1}
        edit={edit}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <EaseControl item={item} paths={TRANSFORM_PATHS} edit={edit} />
      <BlendControl item={item} />
      <div className="flex gap-1">
        <Button
          size="sm"
          variant={t.flipH ? 'secondary' : 'ghost'}
          icon={<FlipHorizontal2 size={13} />}
          onClick={() => flip({ flipH: !t.flipH })}
        >
          Flip H
        </Button>
        <Button
          size="sm"
          variant={t.flipV ? 'secondary' : 'ghost'}
          icon={<FlipVertical2 size={13} />}
          onClick={() => flip({ flipV: !t.flipV })}
        >
          Flip V
        </Button>
      </div>
    </section>
  );
}

/** How the clip mixes with what is under it. "Normal" keeps no effect at all. */
function BlendControl({ item }: { item: VisualItem }) {
  const edit = useItemEdit<VisualItem>(item.id);
  const blend = item.effects.find((e) => e.type === 'blend');
  const set = (mode: string): void =>
    edit.change(
      'Blend mode',
      (it) => {
        const rest = it.effects.filter((e) => e.type !== 'blend');
        return { ...it, effects: mode === 'normal' ? rest : [...rest, newEffect('blend', { mode })] };
      },
      true,
    );
  return (
    <label className="flex items-center gap-2 text-xs text-subtle">
      <span className="w-14 shrink-0">Blend</span>
      <select
        aria-label="Blend mode"
        className="h-7 flex-1 rounded-md border border-border bg-surface-2 px-1.5 text-xs text-text outline-none"
        value={blend ? String(blend.params['mode']) : 'normal'}
        onChange={(e) => set(e.target.value)}
      >
        {BLEND_MODES.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

const CROP_PATHS = ['crop.left', 'crop.right', 'crop.top', 'crop.bottom'];
const OPPOSITE: Record<keyof Crop, keyof Crop> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

/** Crop per edge, keyframe-aware; an edge can't crop into the opposite one (at least 5 % stays). */
function CropSection({ item }: { item: VideoItem }) {
  const edit = useItemEdit<VideoItem>(item.id);
  const { local } = useLocalTime(item);
  return (
    <section className="space-y-1.5">
      <SectionTitle
        action={
          <IconButton
            label="Reset crop"
            size="sm"
            onClick={() =>
              edit.change(
                'Reset crop',
                (it) => {
                  const keyframes = { ...it.keyframes };
                  for (const p of CROP_PATHS) delete keyframes[p];
                  return { ...it, keyframes, crop: { ...DEFAULT_CROP } };
                },
                true,
              )
            }
          >
            <RotateCcw size={13} />
          </IconButton>
        }
      >
        Crop
      </SectionTitle>
      <div className="grid grid-cols-2 gap-1.5">
        {(['left', 'right', 'top', 'bottom'] as const).map((edge) => {
          const other = OPPOSITE[edge];
          const max = Math.max(0, 0.95 - valueAt(item, `crop.${other}`, local, item.crop[other])) * 100;
          return (
            <KeyedNumber
              key={edge}
              item={item}
              path={`crop.${edge}`}
              label={edge[0]!.toUpperCase() + edge.slice(1)}
              suffix="%"
              scale={100}
              min={0}
              max={max}
              step={0.5}
              edit={edit}
            />
          );
        })}
      </div>
      <EaseControl item={item} paths={CROP_PATHS} edit={edit} />
    </section>
  );
}

function AudioSection({ item }: { item: AudioItem }) {
  const edit = useItemEdit<AudioItem>(item.id);
  const maxFade = item.duration / 1e6;
  const setFade = (key: 'fadeIn' | 'fadeOut', seconds: number, final: boolean): void =>
    edit.change(
      'Fade',
      (it) => {
        const other = key === 'fadeIn' ? it.fadeOut : it.fadeIn;
        return { ...it, [key]: Math.round(Math.max(0, Math.min(it.duration - other, seconds * 1e6))) };
      },
      final,
    );
  const setDuck = (patch: Partial<Duck>, final: boolean): void =>
    edit.change('Ducking', (it) => ({ ...it, duck: { ...it.duck, ...patch } }), final);

  return (
    <section className="space-y-2">
      <SectionTitle
        action={
          <IconButton
            label="Reset audio"
            size="sm"
            onClick={() =>
              edit.change(
                'Reset audio',
                (it) => {
                  const keyframes = { ...it.keyframes };
                  delete keyframes['volumeDb'];
                  delete keyframes['pan'];
                  return { ...it, keyframes, volumeDb: 0, pan: 0, fadeIn: 0, fadeOut: 0 };
                },
                true,
              )
            }
          >
            <RotateCcw size={13} />
          </IconButton>
        }
      >
        Audio
      </SectionTitle>
      <KeyedSlider
        item={item}
        path="volumeDb"
        label="Volume"
        min={-60}
        max={12}
        step={0.5}
        edit={edit}
        format={(v) => (v <= -60 ? 'Muted' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`)}
      />
      <KeyedSlider
        item={item}
        path="pan"
        label="Pan"
        min={-100}
        max={100}
        scale={100}
        edit={edit}
        format={(v) => (Math.abs(v) < 0.005 ? 'Centre' : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? 'L' : 'R'}`)}
      />
      <EaseControl item={item} paths={['volumeDb', 'pan']} edit={edit} />
      <div className="grid grid-cols-2 gap-1.5">
        <NumberField
          label="Fade in"
          suffix="s"
          value={item.fadeIn / 1e6}
          min={0}
          max={maxFade}
          step={0.05}
          digits={2}
          onScrubStart={edit.start}
          onChange={(v, f) => setFade('fadeIn', v, f)}
        />
        <NumberField
          label="Fade out"
          suffix="s"
          value={item.fadeOut / 1e6}
          min={0}
          max={maxFade}
          step={0.05}
          digits={2}
          onScrubStart={edit.start}
          onChange={(v, f) => setFade('fadeOut', v, f)}
        />
      </div>
      <DenoiseControl item={item} onChange={(denoise) => edit.change('Noise reduction', (it) => ({ ...it, denoise }), true)} />
      <div className="rounded-md border border-border p-2">
        <Toggle checked={item.duck.enabled} onChange={(enabled) => setDuck({ enabled }, true)} label="Duck under other audio">
          Duck under other audio
        </Toggle>
        <p className="mt-1 text-[11px] text-subtle">
          Dips this clip while clips on other tracks are louder than the threshold, like music under speech.
        </p>
        {item.duck.enabled && (
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <NumberField
              label="Dip by"
              suffix="dB"
              value={-item.duck.amountDb}
              min={0}
              max={40}
              step={0.5}
              onScrubStart={edit.start}
              onChange={(v, f) => setDuck({ amountDb: -v }, f)}
            />
            <NumberField
              label="Threshold"
              suffix="dB"
              value={item.duck.thresholdDb}
              min={-70}
              max={0}
              step={1}
              onScrubStart={edit.start}
              onChange={(v, f) => setDuck({ thresholdDb: v }, f)}
            />
            <NumberField
              label="Attack"
              suffix="ms"
              value={item.duck.attack / 1000}
              min={0}
              max={2000}
              step={10}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => setDuck({ attack: Math.round(v * 1000) }, f)}
            />
            <NumberField
              label="Release"
              suffix="ms"
              value={item.duck.release / 1000}
              min={0}
              max={5000}
              step={10}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => setDuck({ release: Math.round(v * 1000) }, f)}
            />
          </div>
        )}
      </div>
    </section>
  );
}

const DENOISE_OPTIONS: Array<{ value: AudioItem['denoise']; label: string; title: string }> = [
  { value: 'off', label: 'Off', title: 'Original sound' },
  { value: 'light', label: 'Light', title: 'Removes steady hiss and hum, keeps the voice natural' },
  { value: 'strong', label: 'Strong', title: 'Cuts deeper for noisy rooms (can sound a little processed)' },
];

/** Noise reduction level, and how far the cleaned copy is (it's made in the background). */
function DenoiseControl({ item, onChange }: { item: AudioItem; onChange: (level: AudioItem['denoise']) => void }) {
  const copy = useEditor((s) => (item.denoise === 'off' ? undefined : s.media[item.mediaId]?.denoised?.[item.denoise]));
  let status: string | null = null;
  if (item.denoise !== 'off') {
    if (copy?.error) status = `Failed: ${copy.error}. Playing the original.`;
    else if (copy?.url) status = 'Cleaned copy ready.';
    else status = `Cleaning in the background… ${Math.round((copy?.fraction ?? 0) * 100)}% (plays the original until done)`;
  }
  return (
    <div>
      <div className="mb-1 text-xs text-subtle">Noise reduction</div>
      <Segmented<AudioItem['denoise']> value={item.denoise} onChange={onChange} options={DENOISE_OPTIONS} />
      {status && <p className={cn('tabular mt-1 text-[11px]', copy?.error ? 'text-danger' : 'text-subtle')}>{status}</p>}
    </div>
  );
}

/** Speed (linked sound follows) and freeze frames. */
function TimeSection({ item }: { item: VideoItem | AudioItem }) {
  const short = activeShort();
  const frozen = item.type === 'video' && item.freeze;
  if (!short) return null;
  const frame = frameDurationMicros(short.canvas.fps);
  const setTo = (speed: number): void =>
    commitShort('Speed', (s) => setSpeed(s, expandLinked(s, [item.id]), Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed)), frame));
  return (
    <section className="space-y-1.5">
      <SectionTitle>Time</SectionTitle>
      {frozen ? (
        <p className="text-[11px] text-subtle">A held frame. Trim it to change how long it holds.</p>
      ) : (
        <>
          <div className="flex items-center gap-1.5">
            <NumberField
              className="flex-1"
              label="Speed"
              suffix="×"
              value={item.speed}
              min={MIN_SPEED}
              max={MAX_SPEED}
              step={0.05}
              digits={2}
              onChange={(v, f) => f && setTo(v)}
            />
            {[0.5, 1, 2].map((v) => (
              <Button key={v} size="sm" variant={item.speed === v ? 'secondary' : 'ghost'} onClick={() => setTo(v)}>
                {v}×
              </Button>
            ))}
          </div>
          <p className="text-[11px] text-subtle">The clip gets shorter or longer; its sound changes pitch with it.</p>
          <label className="flex items-center gap-2 text-xs text-subtle">
            <span className="shrink-0">Speed ramp</span>
            <select
              aria-label="Speed ramp"
              className="h-7 flex-1 rounded-md border border-border bg-surface-2 px-1.5 text-xs text-text outline-none"
              value=""
              onChange={(e) => applySpeedRampTo(item.id, e.target.value)}
            >
              <option value="" disabled>
                Choose a ramp…
              </option>
              {SPEED_RAMPS.map((r) => (
                <option key={r.id} value={r.id} title={r.description}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <p className="text-[11px] text-subtle">A ramp cuts the clip into pieces with their own speeds. Undo puts it back.</p>
          {item.type === 'video' && (
            <Button
              size="sm"
              variant="ghost"
              className="-ml-2"
              icon={<Snowflake size={13} />}
              onClick={() => {
                const time = shortTime(short.id);
                if (time <= item.start || time >= item.start + item.duration) return;
                let id: string | null = null;
                commitShort('Freeze frame', (s) => {
                  const r = insertFreezeFrame(s, item.id, time, 2_000_000);
                  id = r.id;
                  return r.short;
                });
                if (id) select([id], { linked: false });
              }}
            >
              Freeze frame at playhead (2 s)
            </Button>
          )}
        </>
      )}
    </section>
  );
}

const ALIGNMENTS: Array<{ value: Transition['alignment']; label: string; title: string }> = [
  { value: 'end', label: 'Before', title: 'Ends at the cut' },
  { value: 'center', label: 'Centre', title: 'Centred on the cut' },
  { value: 'start', label: 'After', title: 'Starts at the cut' },
];

/** The selected transition: type, length, where it sits on the cut, and its parameters. */
function TransitionSection({ short, id }: { short: Short; id: string }) {
  const edit = useShortEdit();
  const ref = findTransition(short, id);
  if (!ref) return null;
  const t = ref.transition;
  const def = transitionDef(t.type);
  const values = transitionValues(t);
  const from = ref.track.items.find((i) => i.id === t.fromId);
  const to = ref.track.items.find((i) => i.id === t.toId);
  const max = from && to ? maxTransitionDuration(from, to, t.alignment) : t.duration;
  const update = (label: string, fn: (t: Transition) => Transition, final = true): void =>
    edit.change(label, (s) => updateTransition(s, id, fn), final);
  return (
    <section className="space-y-2">
      <SectionTitle
        action={
          <IconButton
            label="Remove transition"
            size="sm"
            onClick={() => commitShort('Remove transition', (s) => removeTransitions(s, [id]))}
          >
            <Trash2 size={13} />
          </IconButton>
        }
      >
        Transition
      </SectionTitle>
      <select
        aria-label="Transition type"
        className="h-7 w-full rounded-md border border-border bg-surface-2 px-1.5 text-xs outline-none"
        value={t.type}
        onChange={(e) => {
          const next = transitionDef(e.target.value);
          if (next) update('Change transition', (x) => ({ ...x, type: next.type, params: {} }));
        }}
      >
        {listTransitions(def?.kind ?? ref.track.kind).map((d) => (
          <option key={d.type} value={d.type}>
            {d.name}
          </option>
        ))}
      </select>
      {def && <p className="text-[11px] text-subtle">{def.description}</p>}
      <NumberField
        label="Length"
        suffix="s"
        value={t.duration / 1e6}
        min={0.04}
        max={max / 1e6}
        step={0.05}
        digits={2}
        onScrubStart={edit.start}
        onChange={(v, f) => update('Transition length', (x) => ({ ...x, duration: Math.max(1000, Math.round(v * 1e6)) }), f)}
      />
      {t.edge ? (
        <p className="text-[11px] text-subtle">
          {t.edge === 'in' ? 'At the start of the clip: it comes in from nothing.' : 'At the end of the clip: it goes out to nothing.'}
        </p>
      ) : (
        <Segmented<Transition['alignment']>
          value={t.alignment}
          onChange={(alignment) => update('Transition alignment', (x) => ({ ...x, alignment }))}
          options={ALIGNMENTS}
        />
      )}
      {def?.params.map((p) => (
        <ParamField
          key={p.key}
          def={p}
          value={values[p.key]!}
          onScrubStart={edit.start}
          write={(v, final) => update(p.label, (x) => ({ ...x, params: { ...x.params, [p.key]: v } }), final)}
        />
      ))}
    </section>
  );
}

function ShortSection({ short }: { short: Short }) {
  const preset = CANVAS_PRESETS.find((p) => p.width === short.canvas.width && p.height === short.canvas.height)?.id ?? 'custom';
  const fps = short.canvas.fps.num / short.canvas.fps.den;
  return (
    <section className="space-y-4">
      <div>
        <SectionTitle>Short</SectionTitle>
        <input
          key={short.id + short.name}
          defaultValue={short.name}
          aria-label="Short name"
          className="h-7 w-full rounded-md border border-border bg-surface-2 px-2 text-xs outline-none focus:border-accent"
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name && name !== short.name) updateShort(short.id, 'Rename short', (s) => ({ ...s, name }));
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      </div>
      <TemplateBlock short={short} />
      <div>
        <SectionTitle>Frame</SectionTitle>
        <div className="grid grid-cols-2 gap-1">
          {CANVAS_PRESETS.map((p) => (
            <Button
              key={p.id}
              size="sm"
              variant={preset === p.id ? 'secondary' : 'ghost'}
              className="justify-start"
              onClick={() => setShortFormat(p.width, p.height)}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-subtle">Positions are kept relative to the frame, so layouts adapt when you switch.</p>
      </div>
      <div>
        <SectionTitle>Frame rate</SectionTitle>
        <Segmented<string>
          value={String(fps)}
          onChange={(v) =>
            updateShort(short.id, 'Change frame rate', (s) => ({ ...s, canvas: { ...s.canvas, fps: { num: Number(v), den: 1 } } }))
          }
          options={['24', '25', '30', '50', '60'].map((v) => ({ value: v, label: v }))}
        />
      </div>
    </section>
  );
}

/** Where a short came from: change the template's slots again, put the profile on it, or keep it as a template. */
function TemplateBlock({ short }: { short: Short }) {
  const templates = useAllTemplates();
  const profile = useActiveProfile();
  const template = templates.find((t) => t.id === short.templateRef?.id);
  const live = template ? liveSlots(short, template) : [];
  return (
    <div>
      <SectionTitle>Template</SectionTitle>
      {short.templateRef && (
        <p className="mb-2 text-xs text-muted">
          {template ? (
            <>
              Made from <span className="font-medium text-text">{template.name}</span>.
            </>
          ) : (
            'Made from a template that isn’t installed on this computer.'
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {template && live.length > 0 && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => openTemplateDialog({ mode: 'edit', templateId: template.id, shortId: short.id })}
          >
            Change {template.name} slots…
          </Button>
        )}
        {profile && (
          <Button size="sm" variant="secondary" onClick={() => void applyProfile(profile, short.id)}>
            Apply “{profile.name}”
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => openTemplateDialog({ mode: 'save', shortId: short.id })}>
          Save as template…
        </Button>
      </div>
    </div>
  );
}

function SourceInfo({ title }: { title: ReactNode }) {
  const media = useEditor((s) => mediaAsset(s.selectedMediaId, s));
  const rt = useEditor((s) => (s.selectedMediaId ? s.media[s.selectedMediaId] : undefined));
  const s = rt?.summary;
  return (
    <Panel title={title}>
      {!media ? (
        <EmptyState icon={<SlidersHorizontal size={26} />} title="No clip open">
          Select a clip in Media. Mark In (I) and Out (O), then create a short or add it to the current one.
        </EmptyState>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-xs">
          <div className="truncate text-[13px] font-medium" title={media.name}>
            {media.name}
          </div>
          <dl className="grid grid-cols-[88px_1fr] gap-x-2 gap-y-1.5">
            <Row k="Duration" v={media.kind === 'image' ? 'Still' : `${(media.durationMicros / 1e6).toFixed(2)} s`} />
            <Row k="Size" v={media.width ? `${media.width} × ${media.height}` : '—'} />
            <Row k="Frame rate" v={media.fps ? `${(media.fps.num / media.fps.den).toFixed(2)} fps` : '—'} />
            <Row k="Video" v={s?.videoCodec ?? '—'} />
            <Row k="Audio" v={s?.audioCodec ?? '—'} />
            <Row k="Keyframes" v={s?.keyframeIntervalSec != null ? `every ${s.keyframeIntervalSec.toFixed(1)} s` : '—'} />
          </dl>
          {media.origin.type === 'url' && <LinkOrigin origin={media.origin} />}
          {s && s.reasons.length > 0 && (
            <ul className="list-disc space-y-1 pl-4 text-muted">
              {s.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          {s && (
            <Button size="sm" variant="ghost" className="-ml-2" onClick={() => void window.clipper.app.revealPath(s.source.path)}>
              Show in folder
            </Button>
          )}
        </div>
      )}
    </Panel>
  );
}

type UrlOrigin = Extract<MediaAsset['origin'], { type: 'url' }>;

/** Where a downloaded clip came from: the link, the channel, the part of the video, its chapters. */
function LinkOrigin({ origin }: { origin: UrlOrigin }) {
  const chapters = origin.chapters ?? [];
  return (
    <section>
      <SectionTitle
        action={
          <Button
            size="sm"
            variant="ghost"
            className="-mr-2 h-6 px-2 text-[11px]"
            onClick={() => void navigator.clipboard.writeText(origin.url)}
          >
            Copy link
          </Button>
        }
      >
        From {SITE_NAME[origin.site]}
      </SectionTitle>
      <dl className="grid grid-cols-[88px_1fr] gap-x-2 gap-y-1.5">
        {origin.title && <Row k="Title" v={origin.title} />}
        {origin.uploader && <Row k="Channel" v={origin.uploader} />}
        <Row k="Part" v={origin.section ? `${formatClock(origin.section.start)} – ${formatClock(origin.section.end)}` : 'Whole video'} />
        <Row k="Link" v={origin.url} />
      </dl>
      {chapters.length > 0 && (
        <ul className="mt-2 space-y-0.5" aria-label="Chapters">
          {chapters.map((c, i) => (
            <li key={i}>
              <button
                type="button"
                className="flex w-full gap-2 rounded px-1 py-0.5 text-left hover:bg-surface-2"
                onClick={() => seek(c.start * 1e6)}
                title="Jump here"
              >
                <span className="tabular w-10 shrink-0 text-subtle">{formatClock(c.start)}</span>
                <span className="min-w-0 flex-1 truncate text-text">{c.title || 'Untitled chapter'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="text-subtle">{k}</dt>
      <dd className="truncate text-text" title={v}>
        {v}
      </dd>
    </>
  );
}

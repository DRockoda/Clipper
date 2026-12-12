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
  setPropertyValue,
  setSpeed,
  SPEED_RAMPS,
  transitionDef,
  transitionValues,
  updateItem,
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
import { Button, EmptyState, IconButton, Panel, Select } from '@clipper/ui';
import { useEffect, useRef, type ReactNode } from 'react';
import { create } from 'zustand';
import { useT } from '../state/i18n';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  Music,
  RotateCcw,
  Shapes,
  Snowflake,
  SlidersHorizontal,
  Trash2,
  Type,
} from 'lucide-react';
import { activeShort, applySpeedRampTo, commitShort, mediaAsset, select, updateShort, useEditor } from '../state/editor';
import { seek, shortTime } from '../state/playback';
import { applyProfile, useActiveProfile } from '../state/profiles';
import { setGuide, useGuides } from '../state/guides';
import { openTemplateDialog, setShortFormat, useAllTemplates } from '../state/templates';
import { Row, SlotNumber, Section, SelectRow, SliderRow, SwitchRow } from './controls';
import { alignDelta, itemGeometry, type Align } from './geometry';
import { SITE_NAME } from './AddMediaDialog';
import { EffectsSection } from './inspector/EffectsSection';
import { CLIP_COLORS, CLIP_INKS, clipKind } from './timeline/TimelineItem';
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
import { framedTemplateOf } from '../state/templates';
import { CardSection } from './inspector/CardSection';
import { LayoutSection, LayoutTab } from './inspector/LayoutSection';
import { MaskSection } from './inspector/MaskSection';
import { TextSection } from './inspector/TextSection';

type InspectorTab = 'properties' | 'layout';

/** Which tab of Properties is showing for a clip that has a layout (a layout the clip has just been given opens its tab). */
export const useInspectorTab = create<{ tab: InspectorTab; setTab: (tab: InspectorTab) => void }>((set) => ({
  tab: 'layout',
  setTab: (tab) => set({ tab }),
}));

/** The heading of Properties when the clip has a layout: two tabs, Properties and Layout. */
function InspectorTabs({ tab }: { tab: InspectorTab }) {
  const t = useT();
  const setTab = useInspectorTab((s) => s.setTab);
  return (
    <span className="flex items-center gap-1" role="tablist" aria-label="Properties">
      {(['properties', 'layout'] as const).map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={tab === id}
          data-inspector-tab={id}
          onClick={() => setTab(id)}
          className={
            'h-8 rounded-md px-2.5 text-sm font-semibold tracking-[-0.01em] transition-colors ' +
            (tab === id ? 'bg-tab-active text-tab-active-fg' : 'text-muted hover:text-text')
          }
        >
          {id === 'properties' ? t('Properties') : t('Layout')}
        </button>
      ))}
    </span>
  );
}

export function Inspector({ title = 'Properties' }: { title?: ReactNode }) {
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

  // A clip that has a layout gets a Layout tab beside Properties; giving a clip a layout opens it.
  // The same for a short with a preset on it (with nothing selected): the preset's options go to the Layout tab.
  const wholeShort = !!short && refs.length === 0 && !transitionId;
  const presetTab = wholeShort && !!framedTemplateOf(short);
  const layoutTab = (!!video && !text && !presetClip && !!video.layout) || presetTab;
  const chosenTab = useInspectorTab((s) => s.tab);
  const tab: InspectorTab = layoutTab ? chosenTab : 'properties';
  const lastLayout = useRef<{ id: string | undefined; has: boolean }>({ id: undefined, has: false });
  useEffect(() => {
    const was = lastLayout.current;
    const who = video?.id ?? (wholeShort ? short?.id : undefined);
    if (who && layoutTab && was.id === who && !was.has) useInspectorTab.getState().setTab('layout');
    lastLayout.current = { id: who, has: layoutTab };
  }, [video, layoutTab, wholeShort, short?.id]);

  if (mode === 'source') return <SourceInfo title={title} />;

  return (
    <Panel title={layoutTab ? <InspectorTabs tab={tab} /> : title} data-inspector>
      <div key={selection.join()} className="min-h-0 flex-1 animate-fade divide-y divide-border overflow-y-auto">
        {refs.length > 0 && (
          <ClipHeader
            item={(text ?? video ?? audio ?? refs[0]!.item) as Item}
            count={new Set(refs.map((r) => r.item.linkGroupId ?? r.item.id)).size}
          />
        )}
        {tab === 'layout' && video && <LayoutTab key={`lt-${video.id}`} item={video} />}
        {tab === 'layout' && presetTab && short && <CanvasSection key={`c-${short.id}`} short={short} />}
        {tab === 'properties' && visual && !(video?.layout && !text) && <AlignRow />}
        {tab === 'properties' &&
          text &&
          (text.card ? <CardSection key={`x-${text.id}`} item={text} /> : <TextSection key={`x-${text.id}`} item={text} />)}
        {tab === 'properties' && video && !text && !presetClip && <LayoutSection key={`l-${video.id}`} item={video} />}
        {tab === 'properties' && visual && <TransformSection key={`t-${visual.id}`} item={visual} />}
        {tab === 'properties' && video && !text && !video.layout && <CropSection key={`c-${video.id}`} item={video} />}
        {tab === 'properties' && video && !text && !presetClip && !video.layout && <MaskSection key={`m-${video.id}`} item={video} />}
        {tab === 'properties' && visual && <EffectsSection key={`e-${visual.id}`} item={visual} />}
        {tab === 'properties' && (video ?? audio) && !text && <TimeSection key={`s-${(video ?? audio)!.id}`} item={(video ?? audio)!} />}
        {tab === 'properties' && audio && !text && <AudioSection key={`a-${audio.id}`} item={audio} />}
        {tab === 'properties' && audio && !text && <EffectsSection key={`ae-${audio.id}`} item={audio} title="Sound effects" />}
        {transitionId && short && <TransitionSection key={transitionId} short={short} id={transitionId} />}
        {wholeShort && tab === 'properties' && <ShortName key={`n-${short.id}`} short={short} />}
        {wholeShort && !presetTab && <CanvasSection key={`c-${short.id}`} short={short} />}
        {wholeShort && tab === 'properties' && <ShortSection short={short} />}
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
  const Icon = item.type === 'text' ? (item.card ? Shapes : Type) : item.type === 'audio' ? Music : Film;
  const kind = clipKind(item, media ?? undefined);
  return (
    <div className="flex items-center gap-3 px-4 py-3.5" data-clip-header>
      <span
        className="grid size-9 shrink-0 place-items-center rounded-lg"
        style={{ background: CLIP_COLORS[kind], color: CLIP_INKS[kind] }}
      >
        <Icon size={15} aria-hidden />
      </span>
      <div className="min-w-0">
        <div className="truncate text-[13px] font-semibold" title={name}>
          {count > 1 ? `${count} clips selected` : name}
        </div>
        <div className="tabular mt-0.5 truncate text-[11px] text-subtle">
          {(item.duration / 1e6).toFixed(2)} s on the timeline
          {item.type !== 'text' &&
            (item.type === 'video' && item.freeze ? ' · frozen frame' : ` · from ${(item.sourceIn / 1e6).toFixed(2)} s`)}
        </div>
      </div>
    </div>
  );
}

const ALIGN_BUTTONS: Array<{ to: Align; label: string; icon: typeof Film }> = [
  { to: 'left', label: 'Align left', icon: AlignStartVertical },
  { to: 'centre', label: 'Align centre', icon: AlignCenterVertical },
  { to: 'right', label: 'Align right', icon: AlignEndVertical },
  { to: 'top', label: 'Align top', icon: AlignStartHorizontal },
  { to: 'middle', label: 'Align middle', icon: AlignCenterHorizontal },
  { to: 'bottom', label: 'Align bottom', icon: AlignEndHorizontal },
];

/** Puts the selected clips against a side of the canvas, or in its middle. */
function alignSelection(to: Align): void {
  const short = activeShort();
  if (!short) return;
  const { selection, doc } = useEditor.getState();
  const playhead = shortTime(short.id);
  commitShort('Align', (s) =>
    selection.reduce((acc, id) => {
      const ref = findItem(acc, id);
      const item = ref?.item;
      if (!item || item.type === 'audio' || ref.track.locked || (item.type === 'video' && item.layout)) return acc;
      const local = Math.max(0, Math.min(item.duration, playhead - item.start));
      const media = item.type === 'video' ? doc?.project.media.find((m) => m.id === item.mediaId) : undefined;
      const source = { width: media?.width || 1920, height: media?.height || 1080 };
      const delta = alignDelta(itemGeometry(item, local, acc.canvas, acc.canvas, source), acc.canvas, to);
      const x = valueAt(item, 'transform.x', local, item.transform.x) + delta.x / acc.canvas.width;
      const y = valueAt(item, 'transform.y', local, item.transform.y) + delta.y / acc.canvas.height;
      return updateItem<VisualItem>(acc, id, (it) => {
        let next = it;
        if (delta.x) next = setPropertyValue(next, 'transform.x', local, x);
        if (delta.y) next = setPropertyValue(next, 'transform.y', local, y);
        return next;
      });
    }, s),
  );
}

function AlignRow() {
  return (
    <div className="flex items-center justify-between px-3.5 py-2" role="toolbar" aria-label="Align on the canvas">
      {ALIGN_BUTTONS.map((a, i) => (
        <IconButton key={a.to} label={a.label} size="sm" className={i === 3 ? 'ml-3' : undefined} onClick={() => alignSelection(a.to)}>
          <a.icon size={15} />
        </IconButton>
      ))}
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
    <Section
      id="transform"
      title="Position and size"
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
                  transform: it.type === 'text' ? { ...DEFAULT_TRANSFORM, x: it.transform.x, y: it.transform.y } : { ...DEFAULT_TRANSFORM },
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
      {item.type === 'video' && !item.layout && (
        <SelectRow
          label="Fit"
          value={item.fit}
          // The picture keeps the size it shows: Fill and Fit measure the scale from different sizes.
          onChange={(value) => {
            const fit = value as FitMode;
            edit.change(
              'Fit',
              (it) =>
                canvas && it.type === 'video'
                  ? withFitMode(it, fit, canvas, { width: media?.width || 1920, height: media?.height || 1080 })
                  : ({ ...it, fit } as VisualItem),
              true,
            );
          }}
        >
          <option value="fill">Fill the frame</option>
          <option value="fit">Fit whole picture</option>
          <option value="blur-fill">Fit with blurred sides</option>
        </SelectRow>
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
      <div className="pair-grid gap-y-1.5">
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
      <KeyedSlider item={item} path="transform.opacity" label="Opacity" min={0} max={100} scale={100} fallback={1} suffix="%" edit={edit} />
      <EaseControl item={item} paths={TRANSFORM_PATHS} edit={edit} />
      <BlendControl item={item} />
      <Row label="Flip">
        <IconButton label="Flip H" size="sm" active={t.flipH} onClick={() => flip({ flipH: !t.flipH })}>
          <FlipHorizontal2 size={15} />
        </IconButton>
        <IconButton label="Flip V" size="sm" active={t.flipV} onClick={() => flip({ flipV: !t.flipV })}>
          <FlipVertical2 size={15} />
        </IconButton>
      </Row>
    </Section>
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
    <SelectRow label="Blend mode" value={blend ? String(blend.params['mode']) : 'normal'} onChange={set}>
      {BLEND_MODES.map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </SelectRow>
  );
}

const CROP_PATHS = ['crop.left', 'crop.right', 'crop.top', 'crop.bottom'];
const OPPOSITE: Record<keyof Crop, keyof Crop> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

/** Crop per edge, keyframe-aware; an edge can't crop into the opposite one (at least 5 % stays). */
function CropSection({ item }: { item: VideoItem }) {
  const edit = useItemEdit<VideoItem>(item.id);
  const { local } = useLocalTime(item);
  const cropped = CROP_PATHS.some((p) => !!item.keyframes[p]) || Object.values(item.crop).some((v) => v > 0);
  return (
    <Section
      id="crop"
      title="Crop"
      defaultOpen={cropped}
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
      <div className="pair-grid gap-y-1.5">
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
    </Section>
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

  const fade = (key: 'fadeIn' | 'fadeOut', label: string) => (
    <SliderRow
      label={label}
      value={item[key] / 1e6}
      min={0}
      max={Math.min(10, maxFade)}
      step={0.05}
      suffix="s"
      def={0}
      onStart={edit.start}
      onChange={(v, f) => setFade(key, v, f)}
    />
  );
  const duckRow = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    suffix: string,
    def: number,
    set: (v: number, f: boolean) => void,
  ) => (
    <SliderRow label={label} value={value} min={min} max={max} step={step} suffix={suffix} def={def} onStart={edit.start} onChange={set} />
  );

  return (
    <Section
      id="audio"
      title="Audio"
      info={['Duck under other audio: turns this clip down while other sound plays, like music under speech.']}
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
      <KeyedSlider item={item} path="volumeDb" label="Volume" min={-60} max={12} step={0.5} suffix="dB" edit={edit} />
      <KeyedSlider item={item} path="pan" label="Left / right" min={-100} max={100} scale={100} suffix="%" edit={edit} />
      <EaseControl item={item} paths={['volumeDb', 'pan']} edit={edit} />
      {fade('fadeIn', 'Fade in')}
      {fade('fadeOut', 'Fade out')}
      <SwitchRow label="Duck under other audio" checked={item.duck.enabled} onChange={(enabled) => setDuck({ enabled }, true)} />
      {item.duck.enabled ? (
        <>
          {duckRow('Dip by', -item.duck.amountDb, 0, 40, 0.5, 'dB', 12, (v, f) => setDuck({ amountDb: -v }, f))}
          {duckRow('Threshold', item.duck.thresholdDb, -70, 0, 1, 'dB', -35, (v, f) => setDuck({ thresholdDb: v }, f))}
          {duckRow('Attack', item.duck.attack / 1000, 0, 2000, 10, 'ms', 200, (v, f) => setDuck({ attack: Math.round(v * 1000) }, f))}
          {duckRow('Release', item.duck.release / 1000, 0, 5000, 10, 'ms', 500, (v, f) => setDuck({ release: Math.round(v * 1000) }, f))}
        </>
      ) : null}
    </Section>
  );
}

/** The speeds offered by name; any other is typed in the box. */
const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2, 4];

/** Speed (linked sound follows) and freeze frames. */
function TimeSection({ item }: { item: VideoItem | AudioItem }) {
  const short = activeShort();
  const frozen = item.type === 'video' && item.freeze;
  if (!short) return null;
  const frame = frameDurationMicros(short.canvas.fps);
  const setTo = (speed: number): void =>
    commitShort('Speed', (s) => setSpeed(s, expandLinked(s, [item.id]), Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed)), frame));
  return (
    <Section
      id="speed"
      title="Speed"
      defaultOpen={frozen || item.speed !== 1}
      info={
        frozen
          ? ['This is a held frame.', 'Trim it to change how long it holds.']
          : [
              'Changing speed makes the clip shorter or longer.',
              'The sound changes pitch with it.',
              'A ramp cuts the clip into pieces with their own speeds. Undo puts it back.',
            ]
      }
    >
      {frozen ? (
        <p className="text-[11px] text-subtle">Frozen frame.</p>
      ) : (
        <>
          <SelectRow
            label="Play at"
            value={SPEED_PRESETS.includes(item.speed) ? String(item.speed) : 'custom'}
            onChange={(v) => v !== 'custom' && setTo(Number(v))}
          >
            {SPEED_PRESETS.map((v) => (
              <option key={v} value={v}>
                {v === 1 ? 'Normal speed' : `${v}×`}
              </option>
            ))}
            {!SPEED_PRESETS.includes(item.speed) && <option value="custom">{`${Math.round(item.speed * 100) / 100}×`}</option>}
          </SelectRow>
          <div>
            <SlotNumber
              label="Speed"
              suffix="×"
              value={item.speed}
              min={MIN_SPEED}
              max={MAX_SPEED}
              step={0.05}
              digits={2}
              onChange={(v, f) => f && setTo(v)}
            />
          </div>
          <SelectRow label="Speed ramp" value="" onChange={(v) => applySpeedRampTo(item.id, v)}>
            <option value="" disabled>
              Choose a ramp…
            </option>
            {SPEED_RAMPS.map((r) => (
              <option key={r.id} value={r.id} title={r.description}>
                {r.name}
              </option>
            ))}
          </SelectRow>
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
    </Section>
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
    <Section
      id="transition"
      title="Transition"
      info={[
        ...(def ? [def.description] : []),
        t.edge === 'in'
          ? 'This one is at the start of the clip: it comes in from nothing.'
          : t.edge === 'out'
            ? 'This one is at the end of the clip: it goes out to nothing.'
            : 'Before, Centre and After place it on the cut.',
      ]}
      action={
        <IconButton label="Remove transition" size="sm" onClick={() => commitShort('Remove transition', (s) => removeTransitions(s, [id]))}>
          <Trash2 size={13} />
        </IconButton>
      }
    >
      <Select
        aria-label="Transition type"
        className="h-8 w-full rounded-lg border border-transparent bg-surface-3 px-2 text-xs outline-none focus:border-accent"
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
      </Select>
      <SliderRow
        label="Length"
        value={t.duration / 1e6}
        min={0.04}
        max={Math.max(0.04, max / 1e6)}
        step={0.05}
        suffix="s"
        onStart={edit.start}
        onChange={(v, f) => update('Transition length', (x) => ({ ...x, duration: Math.max(1000, Math.round(v * 1e6)) }), f)}
      />
      {!t.edge && (
        <SelectRow
          label="On the cut"
          value={t.alignment}
          onChange={(v) => update('Transition alignment', (x) => ({ ...x, alignment: v as Transition['alignment'] }))}
        >
          {ALIGNMENTS.map((a) => (
            <option key={a.value} value={a.value}>
              {a.title}
            </option>
          ))}
        </SelectRow>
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
    </Section>
  );
}

/** The short's name, first thing in the canvas settings. */
function ShortName({ short }: { short: Short }) {
  return (
    <div className="py-4 pr-11 pl-4">
      <label className="block text-[11px] font-semibold text-subtle">
        Name of this short
        <input
          key={short.id + short.name}
          defaultValue={short.name}
          aria-label="Short name"
          className="mt-1.5 h-9 w-full rounded-md border border-transparent bg-surface-3 px-2.5 text-[13px] font-medium text-text outline-none focus:border-accent"
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name && name !== short.name) updateShort(short.id, 'Rename short', (s) => ({ ...s, name }));
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      </label>
    </div>
  );
}

function ShortSection({ short }: { short: Short }) {
  const preset = CANVAS_PRESETS.find((p) => p.width === short.canvas.width && p.height === short.canvas.height)?.id ?? 'custom';
  const fps = short.canvas.fps.num / short.canvas.fps.den;
  const guides = useGuides();
  return (
    <>
      <Section id="frame" title="Frame">
        <SelectRow
          label="Size"
          value={preset}
          onChange={(id) => {
            const next = CANVAS_PRESETS.find((p) => p.id === id);
            if (next) setShortFormat(next.width, next.height);
          }}
        >
          {CANVAS_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          {preset === 'custom' && <option value="custom">{`Custom ${short.canvas.width}×${short.canvas.height}`}</option>}
        </SelectRow>
        <div className="pair-grid gap-y-1.5" data-size-boxes>
          <SlotNumber
            label="W"
            value={short.canvas.width}
            min={16}
            max={7680}
            digits={0}
            step={2}
            onChange={(v, commit) => commit && setShortFormat(even(v), short.canvas.height)}
          />
          <SlotNumber
            label="H"
            value={short.canvas.height}
            min={16}
            max={7680}
            digits={0}
            step={2}
            onChange={(v, commit) => commit && setShortFormat(short.canvas.width, even(v))}
          />
        </div>
        <SelectRow
          label="Frame rate"
          value={String(fps)}
          onChange={(v) =>
            updateShort(short.id, 'Change frame rate', (s) => ({ ...s, canvas: { ...s.canvas, fps: { num: Number(v), den: 1 } } }))
          }
        >
          {['24', '25', '30', '50', '60'].map((v) => (
            <option key={v} value={v}>
              {v} fps
            </option>
          ))}
        </SelectRow>
        <div className="space-y-0.5 pt-1" data-guides-section>
          <div className="text-[11px] text-subtle">Guides on the preview (never in the export)</div>
          <SwitchRow label="Grid" checked={guides.grid} onChange={(v) => setGuide('grid', v)} />
          <SwitchRow label="Squares" checked={guides.squares} onChange={(v) => setGuide('squares', v)} />
          <SwitchRow label="Vertical lines" checked={guides.lines} onChange={(v) => setGuide('lines', v)} />
        </div>
      </Section>
      <TemplateBlock short={short} />
    </>
  );
}

/** Where a short came from: change the template's slots again, put the profile on it, or keep it as a template. */
function TemplateBlock({ short }: { short: Short }) {
  const templates = useAllTemplates();
  const profile = useActiveProfile();
  const template = templates.find((t) => t.id === short.templateRef?.id);
  const live = template ? liveSlots(short, template) : [];
  return (
    <Section id="template" title="Template" defaultOpen={!!short.templateRef}>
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
    </Section>
  );
}

function SourceInfo({ title }: { title: ReactNode }) {
  const media = useEditor((s) => mediaAsset(s.selectedMediaId, s));
  const rt = useEditor((s) => (s.selectedMediaId ? s.media[s.selectedMediaId] : undefined));
  const s = rt?.summary;
  return (
    <Panel title={title} data-inspector>
      {!media ? (
        <EmptyState icon={<SlidersHorizontal size={26} />} title="No clip open">
          Select a clip in My library. Mark In (I) and Out (O), then create a short or add it to the current one.
        </EmptyState>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-xs">
          <div className="truncate text-[13px] font-medium" title={media.name}>
            {media.name}
          </div>
          <dl className="grid grid-cols-[88px_1fr] gap-x-2 gap-y-1.5">
            <Fact k="Duration" v={media.kind === 'image' ? 'Still' : `${(media.durationMicros / 1e6).toFixed(2)} s`} />
            <Fact k="Size" v={media.width ? `${media.width} × ${media.height}` : '—'} />
            <Fact k="Frame rate" v={media.fps ? `${(media.fps.num / media.fps.den).toFixed(2)} fps` : '—'} />
            <Fact k="Video" v={s?.videoCodec ?? '—'} />
            <Fact k="Audio" v={s?.audioCodec ?? '—'} />
            <Fact k="Keyframes" v={s?.keyframeIntervalSec != null ? `every ${s.keyframeIntervalSec.toFixed(1)} s` : '—'} />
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
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold">From {SITE_NAME[origin.site]}</h3>
        <Button size="sm" variant="ghost" className="-mr-2" onClick={() => void navigator.clipboard.writeText(origin.url)}>
          Copy link
        </Button>
      </div>
      <dl className="grid grid-cols-[88px_1fr] gap-x-2 gap-y-1.5">
        {origin.title && <Fact k="Title" v={origin.title} />}
        {origin.uploader && <Fact k="Channel" v={origin.uploader} />}
        <Fact k="Part" v={origin.section ? `${formatClock(origin.section.start)} – ${formatClock(origin.section.end)}` : 'Whole video'} />
        <Fact k="Link" v={origin.url} />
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

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="text-subtle">{k}</dt>
      <dd className="truncate text-text" title={v}>
        {v}
      </dd>
    </>
  );
}

/** Video wants even sizes. */
const even = (v: number): number => Math.max(16, Math.min(7680, Math.round(v / 2) * 2));

import {
  CANVAS_PRESETS,
  DEFAULT_CROP,
  DEFAULT_TRANSFORM,
  findItem,
  updateItem,
  type AudioItem,
  type Crop,
  type FitMode,
  type Item,
  type Short,
  type Transform,
  type VideoItem,
} from '@clipper/core';
import { Button, EmptyState, IconButton, Panel, Slider } from '@clipper/ui';
import { FlipHorizontal2, FlipVertical2, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useRef } from 'react';
import {
  activeShort,
  beginGesture,
  commitShort,
  endGesture,
  mediaAsset,
  previewShortGesture,
  updateShort,
  useEditor,
} from '../state/editor';
import { NumberField, SectionTitle, Segmented } from './common';

/**
 * Edits one item with grouped undo: typing commits immediately; scrubbing a field or dragging a
 * slider previews and becomes one undo step when released.
 */
function useItemEdit<T extends Item>(itemId: string) {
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

export function Inspector() {
  const short = useEditor((s) => activeShort(s));
  const selection = useEditor((s) => s.selection);
  const mode = useEditor((s) => s.mode);
  const refs = short ? selection.map((id) => findItem(short, id)).filter((r) => !!r) : [];
  const video = refs.find((r) => r.item.type === 'video')?.item as VideoItem | undefined;
  const audio = refs.find((r) => r.item.type === 'audio')?.item as AudioItem | undefined;

  if (mode === 'source') return <SourceInfo />;

  return (
    <Panel title="Inspector">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3">
        {refs.length > 0 && (
          <ClipHeader
            item={(video ?? audio ?? refs[0]!.item) as VideoItem | AudioItem}
            count={new Set(refs.map((r) => r.item.linkGroupId ?? r.item.id)).size}
          />
        )}
        {video && <TransformSection key={`t-${video.id}`} item={video} />}
        {video && <CropSection key={`c-${video.id}`} item={video} />}
        {audio && <AudioSection key={`a-${audio.id}`} item={audio} />}
        {refs.length === 0 && short && <ShortSection short={short} />}
        {!short && (
          <EmptyState icon={<SlidersHorizontal size={26} />} title="Nothing selected">
            Select a clip to change its position, size, crop and volume.
          </EmptyState>
        )}
      </div>
    </Panel>
  );
}

function ClipHeader({ item, count }: { item: VideoItem | AudioItem; count: number }) {
  const media = useEditor((s) => mediaAsset(item.mediaId, s));
  return (
    <div>
      <div className="truncate text-[13px] font-medium" title={media?.name}>
        {count > 1 ? `${count} clips selected` : (media?.name ?? 'Clip')}
      </div>
      <div className="tabular mt-0.5 text-[11px] text-subtle">
        {(item.duration / 1e6).toFixed(2)} s on the timeline · from {(item.sourceIn / 1e6).toFixed(2)} s
      </div>
    </div>
  );
}

function TransformSection({ item }: { item: VideoItem }) {
  const edit = useItemEdit<VideoItem>(item.id);
  const t = item.transform;
  const set = (label: string, patch: Partial<Transform>, final: boolean): void =>
    edit.change(label, (it) => ({ ...it, transform: { ...it.transform, ...patch } }), final);

  return (
    <section>
      <SectionTitle
        action={
          <IconButton
            label="Reset transform"
            size="sm"
            onClick={() => edit.change('Reset transform', (it) => ({ ...it, transform: { ...DEFAULT_TRANSFORM } }), true)}
          >
            <RotateCcw size={13} />
          </IconButton>
        }
      >
        Transform
      </SectionTitle>
      <div className="mb-2">
        <Segmented<FitMode>
          value={item.fit}
          onChange={(fit) => edit.change('Fit', (it) => ({ ...it, fit }), true)}
          options={[
            { value: 'fill', label: 'Fill', title: 'Cover the whole frame (crops the sides)' },
            { value: 'fit', label: 'Fit', title: 'Show the whole picture (bars)' },
            { value: 'blur-fill', label: 'Blur fill', title: 'Fit, with a blurred copy behind it' },
          ]}
        />
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <NumberField
          label="X"
          suffix="%"
          value={t.x * 100}
          step={0.5}
          onScrubStart={edit.start}
          onChange={(v, f) => set('Position', { x: v / 100 }, f)}
        />
        <NumberField
          label="Y"
          suffix="%"
          value={t.y * 100}
          step={0.5}
          onScrubStart={edit.start}
          onChange={(v, f) => set('Position', { y: v / 100 }, f)}
        />
        <NumberField
          label="Scale"
          suffix="%"
          value={t.scale * 100}
          min={2}
          max={2000}
          step={1}
          onScrubStart={edit.start}
          onChange={(v, f) => set('Scale', { scale: v / 100 }, f)}
        />
        <NumberField
          label="Rotate"
          suffix="°"
          value={t.rotation}
          min={-180}
          max={180}
          step={1}
          onScrubStart={edit.start}
          onChange={(v, f) => set('Rotate', { rotation: v }, f)}
        />
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span className="w-14 text-xs text-subtle">Opacity</span>
        <SliderGesture
          label="Opacity"
          value={Math.round(t.opacity * 100)}
          onStart={edit.start}
          onChange={(v, f) => set('Opacity', { opacity: v / 100 }, f)}
        />
        <span className="tabular w-9 text-right text-xs text-muted">{Math.round(t.opacity * 100)}%</span>
      </div>
      <div className="mt-2 flex gap-1">
        <Button
          size="sm"
          variant={t.flipH ? 'secondary' : 'ghost'}
          icon={<FlipHorizontal2 size={13} />}
          onClick={() => set('Flip', { flipH: !t.flipH }, true)}
        >
          Flip H
        </Button>
        <Button
          size="sm"
          variant={t.flipV ? 'secondary' : 'ghost'}
          icon={<FlipVertical2 size={13} />}
          onClick={() => set('Flip', { flipV: !t.flipV }, true)}
        >
          Flip V
        </Button>
      </div>
    </section>
  );
}

function CropSection({ item }: { item: VideoItem }) {
  const edit = useItemEdit<VideoItem>(item.id);
  const c = item.crop;
  const set = (edge: keyof Crop, pct: number, final: boolean): void =>
    edit.change(
      'Crop',
      (it) => {
        const crop = { ...it.crop, [edge]: Math.max(0, Math.min(0.95, pct / 100)) };
        // Never crop away everything.
        if (crop.left + crop.right > 0.95) crop[edge] = 0.95 - (edge === 'left' ? crop.right : edge === 'right' ? crop.left : crop[edge]);
        if (crop.top + crop.bottom > 0.95) crop[edge] = 0.95 - (edge === 'top' ? crop.bottom : edge === 'bottom' ? crop.top : crop[edge]);
        return { ...it, crop };
      },
      final,
    );
  return (
    <section>
      <SectionTitle
        action={
          <IconButton
            label="Reset crop"
            size="sm"
            onClick={() => edit.change('Reset crop', (it) => ({ ...it, crop: { ...DEFAULT_CROP } }), true)}
          >
            <RotateCcw size={13} />
          </IconButton>
        }
      >
        Crop
      </SectionTitle>
      <div className="grid grid-cols-2 gap-1.5">
        {(['left', 'right', 'top', 'bottom'] as const).map((edge) => (
          <NumberField
            key={edge}
            label={edge[0]!.toUpperCase() + edge.slice(1)}
            suffix="%"
            value={c[edge] * 100}
            min={0}
            max={95}
            step={0.5}
            onScrubStart={edit.start}
            onChange={(v, f) => set(edge, v, f)}
          />
        ))}
      </div>
    </section>
  );
}

function AudioSection({ item }: { item: AudioItem }) {
  const edit = useItemEdit<AudioItem>(item.id);
  return (
    <section>
      <SectionTitle
        action={
          <IconButton label="Reset volume" size="sm" onClick={() => edit.change('Volume', (it) => ({ ...it, volumeDb: 0 }), true)}>
            <RotateCcw size={13} />
          </IconButton>
        }
      >
        Audio
      </SectionTitle>
      <div className="flex items-center gap-2">
        <span className="w-14 text-xs text-subtle">Volume</span>
        <SliderGesture
          label="Volume"
          value={item.volumeDb}
          min={-60}
          max={12}
          step={0.5}
          onStart={edit.start}
          onChange={(v, f) => edit.change('Volume', (it) => ({ ...it, volumeDb: v }), f)}
        />
        <span className="tabular w-14 text-right text-xs text-muted">
          {item.volumeDb <= -60 ? 'Muted' : `${item.volumeDb > 0 ? '+' : ''}${item.volumeDb.toFixed(1)} dB`}
        </span>
      </div>
    </section>
  );
}

/** A slider whose drag is one undo step. */
function SliderGesture({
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
      <div>
        <SectionTitle>Frame</SectionTitle>
        <div className="grid grid-cols-2 gap-1">
          {CANVAS_PRESETS.map((p) => (
            <Button
              key={p.id}
              size="sm"
              variant={preset === p.id ? 'secondary' : 'ghost'}
              className="justify-start"
              onClick={() =>
                updateShort(short.id, 'Change frame size', (s) => ({ ...s, canvas: { ...s.canvas, width: p.width, height: p.height } }))
              }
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
      <div>
        <SectionTitle>Background</SectionTitle>
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={short.canvas.background}
            aria-label="Background colour"
            className="h-7 w-10 cursor-pointer rounded border border-border bg-transparent"
            onChange={(e) =>
              updateShort(short.id, 'Background colour', (s) => ({ ...s, canvas: { ...s.canvas, background: e.target.value } }))
            }
          />
          <span className="font-mono text-xs text-muted">{short.canvas.background}</span>
        </div>
      </div>
    </section>
  );
}

function SourceInfo() {
  const media = useEditor((s) => mediaAsset(s.selectedMediaId, s));
  const rt = useEditor((s) => (s.selectedMediaId ? s.media[s.selectedMediaId] : undefined));
  const s = rt?.summary;
  return (
    <Panel title="Source">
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

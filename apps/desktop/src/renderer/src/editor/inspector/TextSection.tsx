import {
  listTextAnimations,
  placementFor,
  PLACEMENTS,
  setPropertyValue,
  textAnimationDef,
  updateItem,
  type TextAnimation,
  type TextItem,
  type TextStyle,
} from '@clipper/core';
import { Button, cn, IconButton, Toggle } from '@clipper/ui';
import { AlignCenter, AlignLeft, AlignRight, BookmarkPlus, Italic, Plus, Underline, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FONT_CHOICES, FONT_GROUPS } from '../../fonts';
import { activeShort, beginGesture, cancelGesture, endGesture, previewShortGesture } from '../../state/editor';
import { saveTextPreset } from '../../state/presets';
import { NumberField, SectionTitle, Segmented } from '../common';
import { useItemEdit, useLocalTime, type ItemEdit } from './fields';
import { NamePrompt } from './NamePrompt';

/** Words as the renderer counts them (for highlights). */
export function textWords(content: string): string[] {
  return content.split(/\s+/).filter(Boolean);
}

export function TextSection({ item }: { item: TextItem }) {
  const edit = useItemEdit<TextItem>(item.id);
  const [naming, setNaming] = useState(false);
  const setStyle = (label: string, patch: Partial<TextStyle>, final = true): void =>
    edit.change(label, (it) => ({ ...it, style: { ...it.style, ...patch } }), final);

  return (
    <>
      <section className="space-y-2">
        <SectionTitle
          action={
            <IconButton label="Save this style to My styles" size="sm" onClick={() => setNaming(true)}>
              <BookmarkPlus size={13} />
            </IconButton>
          }
        >
          Text
        </SectionTitle>
        {naming && (
          <NamePrompt
            placeholder="Style name"
            onCancel={() => setNaming(false)}
            onSave={(name) => {
              setNaming(false);
              void saveTextPreset(name, item.style, item.animation);
            }}
          />
        )}
        <ContentEditor item={item} />
        <FontControls item={item} setStyle={setStyle} edit={edit} />
        <HighlightControls item={item} setStyle={setStyle} />
      </section>
      <LookSection item={item} setStyle={setStyle} edit={edit} />
      <AnimationSection item={item} edit={edit} />
      <PlacementSection item={item} edit={edit} />
    </>
  );
}

/** The words. Typing previews live; leaving the field makes it one undo step. */
function ContentEditor({ item }: { item: TextItem }) {
  const [text, setText] = useState(item.content);
  const editing = useRef(false);
  // What the words were when the edit began: the item already shows what is typed (the preview is live), so only this tells
  // whether anything changed.
  const original = useRef(item.content);
  useEffect(() => {
    if (!editing.current) setText(item.content);
  }, [item.content]);
  const finish = (): void => {
    if (!editing.current) return;
    editing.current = false;
    if (text === original.current) cancelGesture();
    else endGesture('Edit text');
  };
  return (
    <textarea
      value={text}
      aria-label="Text"
      rows={Math.min(5, Math.max(2, text.split('\n').length))}
      className="w-full resize-none rounded-md border border-border bg-surface-2 px-2 py-1.5 text-[13px] outline-none focus:border-accent"
      onFocus={() => {
        editing.current = true;
        original.current = item.content;
        beginGesture();
      }}
      onChange={(e) => {
        const content = e.target.value;
        setText(content);
        if (!editing.current) {
          editing.current = true;
          original.current = item.content;
          beginGesture();
        }
        // Highlights point at word positions: drop the ones past the end.
        const words = textWords(content).length;
        previewShortGesture((s) =>
          updateItem<TextItem>(s, item.id, (it) => ({
            ...it,
            content,
            style: { ...it.style, highlightWords: it.style.highlightWords.filter((i) => i < words) },
          })),
        );
      }}
      onBlur={finish}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
      }}
    />
  );
}

function FontControls({
  item,
  setStyle,
  edit,
}: {
  item: TextItem;
  setStyle: (l: string, p: Partial<TextStyle>, final?: boolean) => void;
  edit: ItemEdit<TextItem>;
}) {
  const s = item.style;
  const font = FONT_CHOICES.find((f) => f.family === s.font);
  const weights = font?.weights ?? [400, 700];
  return (
    <div className="space-y-1.5">
      <div className="flex gap-1.5">
        <select
          aria-label="Font"
          className="h-7 min-w-0 flex-1 rounded-md border border-border bg-surface-2 px-1.5 text-xs outline-none"
          value={s.font}
          style={{ fontFamily: `"${s.font}"` }}
          onChange={(e) => {
            const next = FONT_CHOICES.find((f) => f.family === e.target.value);
            const weight =
              next && !next.weights.includes(s.weight)
                ? next.weights.reduce((a, b) => (Math.abs(b - s.weight) < Math.abs(a - s.weight) ? b : a))
                : s.weight;
            setStyle('Font', { font: e.target.value, weight });
          }}
        >
          {FONT_GROUPS.map((g) => (
            <optgroup key={g.id} label={g.label}>
              {FONT_CHOICES.filter((f) => f.group === g.id).map((f) => (
                <option key={f.family} value={f.family} style={{ fontFamily: `"${f.family}"` }}>
                  {f.family}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <select
          aria-label="Weight"
          className="h-7 w-20 rounded-md border border-border bg-surface-2 px-1.5 text-xs outline-none"
          value={s.weight}
          onChange={(e) => setStyle('Font weight', { weight: Number(e.target.value) })}
        >
          {weights.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <NumberField
          label="Size"
          value={s.size}
          min={8}
          max={600}
          step={1}
          digits={0}
          onScrubStart={edit.start}
          onChange={(v, f) => setStyle('Text size', { size: v }, f)}
        />
        <NumberField
          label="Width"
          suffix="%"
          value={s.maxWidth * 100}
          min={10}
          max={100}
          step={1}
          digits={0}
          onScrubStart={edit.start}
          onChange={(v, f) => setStyle('Wrap width', { maxWidth: v / 100 }, f)}
        />
        <NumberField
          label="Spacing"
          value={s.letterSpacing * 100}
          min={-20}
          max={100}
          step={1}
          digits={0}
          onScrubStart={edit.start}
          onChange={(v, f) => setStyle('Letter spacing', { letterSpacing: v / 100 }, f)}
        />
        <NumberField
          label="Line"
          value={s.lineHeight}
          min={0.6}
          max={3}
          step={0.05}
          digits={2}
          onScrubStart={edit.start}
          onChange={(v, f) => setStyle('Line height', { lineHeight: v }, f)}
        />
      </div>
      <div className="flex items-center gap-1.5">
        <Segmented<TextStyle['align']>
          className="flex-1"
          value={s.align}
          onChange={(align) => setStyle('Align', { align })}
          options={[
            { value: 'left', label: <AlignLeft size={13} />, title: 'Left' },
            { value: 'center', label: <AlignCenter size={13} />, title: 'Centre' },
            { value: 'right', label: <AlignRight size={13} />, title: 'Right' },
          ]}
        />
        <Button
          size="sm"
          variant={s.italic ? 'secondary' : 'ghost'}
          aria-pressed={s.italic}
          onClick={() => setStyle('Italic', { italic: !s.italic })}
          title="Italic"
        >
          <Italic size={13} />
        </Button>
        <Button
          size="sm"
          variant={s.underline ? 'secondary' : 'ghost'}
          aria-pressed={s.underline}
          onClick={() => setStyle('Underline', { underline: !s.underline })}
          title="Underline"
        >
          <Underline size={13} />
        </Button>
        <Button
          size="sm"
          variant={s.uppercase ? 'secondary' : 'ghost'}
          aria-pressed={s.uppercase}
          onClick={() => setStyle('Uppercase', { uppercase: !s.uppercase })}
          title="All caps"
        >
          AA
        </Button>
      </div>
    </div>
  );
}

/** Click words to draw them in the highlight colour (the hook's key word). */
function HighlightControls({ item, setStyle }: { item: TextItem; setStyle: (l: string, p: Partial<TextStyle>) => void }) {
  const words = textWords(item.content);
  const s = item.style;
  if (!words.length) return null;
  const on = new Set(s.highlightWords);
  return (
    <div className="rounded-md border border-border p-2">
      <div className="mb-1.5 flex items-center gap-2 text-xs text-subtle">
        <span className="flex-1">Highlight words</span>
        <ColorSwatch
          label="Highlight colour"
          value={s.highlight.color}
          onChange={(color) => setStyle('Highlight colour', { highlight: { ...s.highlight, color } })}
        />
        <Toggle
          checked={s.highlight.box !== null}
          label="Box behind highlighted words"
          onChange={(v) => setStyle('Highlight box', { highlight: { ...s.highlight, box: v ? '#6e4fff' : null } })}
        >
          Box
        </Toggle>
        {s.highlight.box !== null && (
          <ColorSwatch
            label="Highlight box colour"
            value={s.highlight.box}
            onChange={(box) => setStyle('Highlight box', { highlight: { ...s.highlight, box } })}
          />
        )}
      </div>
      <div className="flex flex-wrap gap-1">
        {words.slice(0, 60).map((w, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={on.has(i)}
            onClick={() =>
              setStyle(on.has(i) ? 'Unhighlight word' : 'Highlight word', {
                highlightWords: on.has(i) ? s.highlightWords.filter((x) => x !== i) : [...s.highlightWords, i].sort((a, b) => a - b),
              })
            }
            className={cn(
              'rounded px-1.5 py-0.5 text-[11px]',
              on.has(i) ? 'font-semibold text-black' : 'bg-surface-3 text-muted hover:text-text',
            )}
            style={
              on.has(i)
                ? { background: s.highlight.box ?? s.highlight.color, color: s.highlight.box ? s.highlight.color : '#000' }
                : undefined
            }
          >
            {w}
          </button>
        ))}
      </div>
    </div>
  );
}

function ColorSwatch({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <input
      type="color"
      aria-label={label}
      title={label}
      value={value}
      className="h-5 w-6 shrink-0 cursor-pointer rounded border border-border bg-transparent"
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Fill, gradient, outlines, shadow and background box. */
function LookSection({
  item,
  setStyle,
  edit,
}: {
  item: TextItem;
  setStyle: (l: string, p: Partial<TextStyle>, final?: boolean) => void;
  edit: ItemEdit<TextItem>;
}) {
  const s = item.style;
  return (
    <section className="space-y-2">
      <SectionTitle>Look</SectionTitle>
      <div className="flex items-center gap-2 text-xs">
        <span className="w-14 text-subtle">Fill</span>
        <ColorSwatch label="Text colour" value={s.color} onChange={(color) => setStyle('Text colour', { color })} />
        <Toggle
          checked={s.gradient !== null}
          label="Gradient fill"
          onChange={(v) => setStyle('Gradient', { gradient: v ? { from: s.color, to: '#ff7a18', angle: 90 } : null })}
        >
          Gradient
        </Toggle>
        {s.gradient && (
          <>
            <ColorSwatch
              label="Gradient start"
              value={s.gradient.from}
              onChange={(from) => setStyle('Gradient', { gradient: { ...s.gradient!, from } })}
            />
            <ColorSwatch
              label="Gradient end"
              value={s.gradient.to}
              onChange={(to) => setStyle('Gradient', { gradient: { ...s.gradient!, to } })}
            />
          </>
        )}
      </div>

      <div className="space-y-1">
        <div className="flex items-center text-xs">
          <span className="flex-1 text-subtle">Outlines</span>
          <IconButton
            label="Add outline"
            size="sm"
            disabled={s.strokes.length >= 3}
            onClick={() =>
              setStyle('Add outline', { strokes: [...s.strokes, { color: s.strokes.length ? '#ffffff' : '#000000', width: 8 }] })
            }
          >
            <Plus size={13} />
          </IconButton>
        </div>
        {s.strokes.map((k, i) => (
          <div key={i} className="flex items-center gap-1.5">
            <ColorSwatch
              label={`Outline ${i + 1} colour`}
              value={k.color}
              onChange={(color) => setStyle('Outline colour', { strokes: s.strokes.map((x, j) => (j === i ? { ...x, color } : x)) })}
            />
            <NumberField
              className="flex-1"
              label="Width"
              suffix="px"
              value={k.width}
              min={0}
              max={80}
              step={1}
              digits={0}
              onScrubStart={edit.start}
              onChange={(width, f) => setStyle('Outline width', { strokes: s.strokes.map((x, j) => (j === i ? { ...x, width } : x)) }, f)}
            />
            <IconButton
              label="Remove outline"
              size="sm"
              onClick={() => setStyle('Remove outline', { strokes: s.strokes.filter((_, j) => j !== i) })}
            >
              <X size={12} />
            </IconButton>
          </div>
        ))}
      </div>

      <div className="space-y-1">
        <div className="flex items-center gap-2 text-xs">
          <Toggle
            checked={s.shadow !== null}
            label="Shadow"
            onChange={(v) => setStyle('Shadow', { shadow: v ? { color: '#000000', blur: 16, x: 0, y: 6 } : null })}
          >
            Shadow
          </Toggle>
          {s.shadow && (
            <ColorSwatch
              label="Shadow colour"
              value={s.shadow.color}
              onChange={(color) => setStyle('Shadow colour', { shadow: { ...s.shadow!, color } })}
            />
          )}
        </div>
        {s.shadow && (
          <div className="grid grid-cols-3 gap-1">
            {(['blur', 'x', 'y'] as const).map((k) => (
              <NumberField
                key={k}
                label={k === 'blur' ? 'Blur' : k.toUpperCase()}
                value={s.shadow![k]}
                min={k === 'blur' ? 0 : -100}
                max={100}
                step={1}
                digits={0}
                onScrubStart={edit.start}
                onChange={(v, f) => setStyle('Shadow', { shadow: { ...s.shadow!, [k]: v } }, f)}
              />
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1">
        <div className="flex items-center gap-2 text-xs">
          <Toggle
            checked={s.box !== null}
            label="Background box"
            onChange={(v) => setStyle('Background box', { box: v ? { color: '#000000', opacity: 0.6, padding: 20, radius: 12 } : null })}
          >
            Background box
          </Toggle>
          {s.box && (
            <ColorSwatch
              label="Box colour"
              value={s.box.color}
              onChange={(color) => setStyle('Box colour', { box: { ...s.box!, color } })}
            />
          )}
        </div>
        {s.box && (
          <div className="grid grid-cols-3 gap-1">
            <NumberField
              label="Opac."
              suffix="%"
              value={s.box.opacity * 100}
              min={0}
              max={100}
              step={1}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => setStyle('Box opacity', { box: { ...s.box!, opacity: v / 100 } }, f)}
            />
            <NumberField
              label="Pad"
              value={s.box.padding}
              min={0}
              max={120}
              step={1}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => setStyle('Box padding', { box: { ...s.box!, padding: v } }, f)}
            />
            <NumberField
              label="Round"
              value={s.box.radius}
              min={0}
              max={120}
              step={1}
              digits={0}
              onScrubStart={edit.start}
              onChange={(v, f) => setStyle('Box corners', { box: { ...s.box!, radius: v } }, f)}
            />
          </div>
        )}
      </div>
    </section>
  );
}

const NONE = '';

/** In, out and loop animations from the registry. */
export function AnimationSection({ item, edit }: { item: TextItem; edit: ItemEdit<TextItem> }) {
  const a = item.animation;
  const set = (label: string, patch: Partial<TextAnimation>, final = true): void =>
    edit.change(label, (it) => ({ ...it, animation: { ...it.animation, ...patch } }), final);
  const slot = (key: 'in' | 'out', label: string) => {
    const current = a[key];
    return (
      <div className="flex items-center gap-1.5">
        <span className="w-9 text-xs text-subtle">{label}</span>
        <select
          aria-label={`${label} animation`}
          className="h-7 min-w-0 flex-1 rounded-md border border-border bg-surface-2 px-1.5 text-xs outline-none"
          value={current?.type ?? NONE}
          onChange={(e) => {
            const def = textAnimationDef(e.target.value);
            set(`${label} animation`, {
              [key]: def ? { type: def.type, duration: Math.min(def.defaultDuration, Math.floor(item.duration / 2)) } : null,
            });
          }}
        >
          <option value={NONE}>None</option>
          {listTextAnimations(key).map((d) => (
            <option key={d.type} value={d.type}>
              {d.name}
            </option>
          ))}
        </select>
        {current && (
          <NumberField
            className="w-20"
            label="⏱"
            suffix="s"
            value={current.duration / 1e6}
            min={0.05}
            max={Math.max(0.05, item.duration / 1e6)}
            step={0.05}
            digits={2}
            onScrubStart={edit.start}
            onChange={(v, f) => set(`${label} duration`, { [key]: { ...current, duration: Math.max(50_000, Math.round(v * 1e6)) } }, f)}
          />
        )}
      </div>
    );
  };
  return (
    <section className="space-y-1.5">
      <SectionTitle>Animation</SectionTitle>
      {slot('in', 'In')}
      {slot('out', 'Out')}
      <div className="flex items-center gap-1.5">
        <span className="w-9 text-xs text-subtle">Loop</span>
        <select
          aria-label="Loop animation"
          className="h-7 min-w-0 flex-1 rounded-md border border-border bg-surface-2 px-1.5 text-xs outline-none"
          value={a.loop?.type ?? NONE}
          onChange={(e) => set('Loop animation', { loop: e.target.value ? { type: e.target.value, speed: a.loop?.speed ?? 1 } : null })}
        >
          <option value={NONE}>None</option>
          {listTextAnimations('loop').map((d) => (
            <option key={d.type} value={d.type}>
              {d.name}
            </option>
          ))}
        </select>
        {a.loop && (
          <NumberField
            className="w-20"
            label="Speed"
            suffix="×"
            value={a.loop.speed}
            min={0.1}
            max={5}
            step={0.1}
            digits={1}
            onScrubStart={edit.start}
            onChange={(v, f) => set('Loop speed', { loop: { ...a.loop!, speed: v } }, f)}
          />
        )}
      </div>
    </section>
  );
}

/** One-click positions inside the platform safe area (keyframe-aware like the transform fields). */
export function PlacementSection({ item, edit }: { item: TextItem; edit: ItemEdit<TextItem> }) {
  const { local } = useLocalTime(item);
  const canvas = activeShort()?.canvas;
  if (!canvas) return null;
  return (
    <section>
      <SectionTitle>Placement</SectionTitle>
      <div className="grid grid-cols-3 gap-1">
        {PLACEMENTS.map((p) => (
          <Button
            key={p.id}
            size="sm"
            variant="ghost"
            className="justify-center bg-surface-2"
            title={p.hint}
            onClick={() => {
              const { x, y } = placementFor(p.id, canvas);
              edit.change(
                'Place text',
                (it) => setPropertyValue(setPropertyValue(it, 'transform.x', local, x), 'transform.y', local, y),
                true,
              );
            }}
          >
            {p.label}
          </Button>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-subtle">Clear of app buttons and captions (turn on safe zones in the preview to see them).</p>
    </section>
  );
}

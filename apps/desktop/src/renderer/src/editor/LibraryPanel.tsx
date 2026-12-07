import {
  EFFECT_CATEGORIES,
  listEffects,
  listTransitions,
  TEXT_CATEGORIES,
  TextStyleSchema,
  type EffectDef,
  type TextPreset,
  type TextStyle,
  type TransitionDef,
} from '@clipper/core';
import { IconButton, Tooltip } from '@clipper/ui';
import { Plus, Trash2 } from 'lucide-react';
import { type MouseEvent, type ReactNode } from 'react';
import { useContent } from '../state/content';
import { activeShort, addEffectTo, addTextFromPreset, addTransitionAt, applyEffectPresetTo, useEditor } from '../state/editor';
import { shortTime } from '../state/playback';
import { removePreset, usePresets } from '../state/presets';
import { addSelectedTextToProfile, removeProfileTextPreset, useActiveProfile } from '../state/profiles';
import { openContextMenu } from './ContextMenu';
import { AnimatedTextCard, animationNames, type PreviewText } from './TextPreview';
import { EFFECT_DRAG_TYPE, EFFECT_PRESET_DRAG_TYPE, TRANSITION_DRAG_TYPE } from './drag-types';

function playhead(): number {
  const short = activeShort();
  return short ? shortTime(short.id) : 0;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-3">
      <h3 className="mb-1.5 px-0.5 text-[10px] font-semibold tracking-wider text-subtle uppercase">{title}</h3>
      {children}
    </section>
  );
}

// ------------------------------------------------------------------ text

function TextCard({
  name,
  text,
  onAdd,
  onRemove,
  onMenu,
}: {
  name: string;
  text: PreviewText;
  onAdd: () => void;
  onRemove?: () => void;
  onMenu?: (e: MouseEvent<HTMLElement>) => void;
}) {
  const motion = animationNames(text.animation);
  return (
    <div className="group relative" onContextMenu={onMenu}>
      <button
        type="button"
        onClick={onAdd}
        title={`Add “${name}” at the playhead`}
        className="block w-full overflow-hidden rounded-md border border-border p-0 hover:border-accent"
      >
        <AnimatedTextCard text={text} className="rounded-none" />
      </button>
      <div className="mt-0.5 flex items-center gap-1 px-0.5 text-[10px] text-subtle">
        <span className="min-w-0 flex-1 truncate">
          <span className="text-muted">{name}</span>
          {motion && <span className="block truncate text-[9px]">{motion}</span>}
        </span>
        {onRemove && (
          <button
            type="button"
            aria-label={`Delete ${name}`}
            className="opacity-0 group-hover:opacity-100 hover:text-danger"
            onClick={onRemove}
          >
            <Trash2 size={11} />
          </button>
        )}
      </div>
    </div>
  );
}

/** The first tile of the Text tab: plain text of your own, to type and style in the Inspector. */
function CustomTextTile() {
  return (
    <div>
      <button
        type="button"
        data-custom-text
        aria-label="Custom text"
        onClick={() =>
          addTextFromPreset(
            { content: 'Your text', style: TextStyleSchema.parse({}), animation: {}, placement: 'center', duration: 3_000_000 },
            playhead(),
          )
        }
        title="Add your own text at the playhead, then type it and choose the font, size and look in the Inspector"
        className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-1 rounded-md border border-dashed border-accent/60 bg-accent/10 text-text hover:border-accent hover:bg-accent/20"
      >
        <span className="text-2xl leading-none font-semibold">Aa</span>
        <Plus size={14} className="text-accent" />
      </button>
      <div className="mt-0.5 px-0.5 text-[10px] text-muted">Custom text</div>
    </div>
  );
}

/** Right-click on a style card. */
function textCardMenu(e: MouseEvent<HTMLElement>, name: string, add: () => void, remove?: () => void): void {
  e.preventDefault();
  openContextMenu(e.clientX, e.clientY, [
    { label: 'Add at the playhead', onSelect: add },
    ...(remove ? [{ label: `Delete “${name}”`, separator: true, danger: true, onSelect: remove }] : []),
  ]);
}

/** A saved style goes on the timeline as "Your text" in that look. */
function addSaved(p: { style: Partial<TextStyle>; animation?: TextPreset['animation'] }): void {
  addTextFromPreset(
    { content: 'Your text', style: p.style, animation: p.animation ?? {}, placement: 'center', duration: 3_000_000 },
    playhead(),
  );
}

export function TextLibrary() {
  const saved = usePresets((s) => s.text);
  const presets = useContent((s) => s.library.textPresets);
  const hasShort = useEditor((s) => !!activeShort(s));
  const profile = useActiveProfile();
  const plainTextSelected = useEditor((s) => {
    const short = activeShort(s);
    return !!short?.tracks.some((t) => t.items.some((it) => s.selection.includes(it.id) && it.type === 'text' && !it.card));
  });
  if (!hasShort) return <p className="p-2 text-xs text-muted">Open or create a short to add text.</p>;
  return (
    <>
      <Group title="Your own text">
        <div className="grid grid-cols-2 gap-1.5">
          <CustomTextTile />
          {saved.map((p) => (
            <TextCard
              key={p.id}
              name={p.name}
              text={{ content: p.name, style: p.style, animation: p.animation }}
              onAdd={() => addSaved(p)}
              onRemove={() => void removePreset('text', p.id)}
              onMenu={(e) =>
                textCardMenu(
                  e,
                  p.name,
                  () => addSaved(p),
                  () => void removePreset('text', p.id),
                )
              }
            />
          ))}
        </div>
      </Group>
      {profile && (
        <Group title={`${profile.name} styles`}>
          <div className="grid grid-cols-2 gap-1.5">
            {profile.textPresets.map((p) => (
              <TextCard
                key={p.id}
                name={p.name}
                text={p}
                onAdd={() => addTextFromPreset(p, playhead())}
                onRemove={() => void removeProfileTextPreset(p.id)}
                onMenu={(e) =>
                  textCardMenu(
                    e,
                    p.name,
                    () => addTextFromPreset(p, playhead()),
                    () => void removeProfileTextPreset(p.id),
                  )
                }
              />
            ))}
          </div>
          <button
            type="button"
            disabled={!plainTextSelected}
            onClick={() => void addSelectedTextToProfile(`Style ${profile.textPresets.length + 1}`)}
            className="mt-1.5 h-7 w-full rounded-md border border-dashed border-border text-xs text-muted hover:border-accent hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
          >
            Add selected text to profile
          </button>
        </Group>
      )}
      {TEXT_CATEGORIES.map((c) => (
        <Group key={c.id} title={c.label}>
          <div className="grid grid-cols-2 gap-1.5">
            {presets
              .filter((p) => p.category === c.id)
              .map((p: TextPreset) => (
                <TextCard
                  key={p.id}
                  name={p.name}
                  text={p}
                  onAdd={() => addTextFromPreset(p, playhead())}
                  onMenu={(e) => textCardMenu(e, p.name, () => addTextFromPreset(p, playhead()))}
                />
              ))}
          </div>
        </Group>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ effects

function LibraryRow({
  name,
  description,
  dragType,
  dragValue,
  onAdd,
  addLabel,
  extra,
}: {
  name: string;
  description: string;
  dragType: string;
  dragValue: string;
  onAdd: () => void;
  addLabel: string;
  extra?: ReactNode;
}) {
  return (
    <Tooltip content={description}>
      <div
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(dragType, dragValue);
          e.dataTransfer.effectAllowed = 'copy';
        }}
        className="group flex h-7 cursor-grab items-center gap-1 rounded-md px-1.5 text-xs hover:bg-surface-3"
      >
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {extra}
        <IconButton label={addLabel} size="sm" className="opacity-60 group-hover:opacity-100" onClick={onAdd}>
          <Plus size={13} />
        </IconButton>
      </div>
    </Tooltip>
  );
}

export function EffectsLibrary() {
  const saved = usePresets((s) => s.effects);
  const starters = useContent((s) => s.library.effectPresets);
  useContent((s) => s.revision);
  const all = listEffects();
  return (
    <>
      <p className="mb-2 px-0.5 text-[11px] text-subtle">Drag onto a clip, or select clips and press +.</p>
      {saved.length > 0 && (
        <Group title="My presets">
          {saved.map((p) => (
            <LibraryRow
              key={p.id}
              name={p.name}
              description={`${p.effects.length} effect${p.effects.length === 1 ? '' : 's'}`}
              dragType={EFFECT_PRESET_DRAG_TYPE}
              dragValue={p.id}
              addLabel={`Apply ${p.name} to the selected clips`}
              onAdd={() => applyEffectPresetTo(p)}
              extra={
                <IconButton
                  label={`Delete ${p.name}`}
                  size="sm"
                  className="opacity-0 group-hover:opacity-100"
                  onClick={() => void removePreset('effects', p.id)}
                >
                  <Trash2 size={12} />
                </IconButton>
              }
            />
          ))}
        </Group>
      )}
      {starters.length > 0 && (
        <Group title="Starter presets">
          {starters.map((p) => (
            <LibraryRow
              key={p.id}
              name={p.name}
              description={`${p.effects.length} effect${p.effects.length === 1 ? '' : 's'}`}
              dragType={EFFECT_PRESET_DRAG_TYPE}
              dragValue={p.id}
              addLabel={`Apply ${p.name} to the selected clips`}
              onAdd={() => applyEffectPresetTo(p)}
            />
          ))}
        </Group>
      )}
      {EFFECT_CATEGORIES.map((c) => (
        <Group key={c.id} title={c.label}>
          {all
            .filter((d) => d.category === c.id)
            .map((d: EffectDef) => (
              <LibraryRow
                key={d.type}
                name={d.name}
                description={d.description}
                dragType={EFFECT_DRAG_TYPE}
                dragValue={d.type}
                addLabel={`Add ${d.name} to the selected clips`}
                onAdd={() => addEffectTo(d.type)}
              />
            ))}
        </Group>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ transitions

export function TransitionsLibrary() {
  const groups: Array<{ title: string; list: TransitionDef[] }> = [
    { title: 'Video', list: listTransitions('video') },
    { title: 'Audio', list: listTransitions('audio') },
  ];
  return (
    <>
      <p className="mb-2 px-0.5 text-[11px] text-subtle">
        Drag onto a cut between two clips, or press + to use the cut nearest the playhead. Ctrl+D adds a cross dissolve.
      </p>
      {groups.map((g) => (
        <Group key={g.title} title={g.title}>
          {g.list.map((d) => (
            <LibraryRow
              key={d.type}
              name={d.name}
              description={d.description}
              dragType={TRANSITION_DRAG_TYPE}
              dragValue={d.type}
              addLabel={`Add ${d.name} at the nearest cut`}
              onAdd={() => addTransitionAt(playhead(), d.type)}
            />
          ))}
        </Group>
      ))}
    </>
  );
}

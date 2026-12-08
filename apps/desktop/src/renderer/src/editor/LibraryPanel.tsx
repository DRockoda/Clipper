import {
  EFFECT_CATEGORIES,
  hasOverlay,
  listEffects,
  listTransitions,
  TEXT_CATEGORIES,
  TextStyleSchema,
  type EffectDef,
  type TextItem,
  type TextPreset,
  type TextStylePreset,
  type Template,
  type TextStyle,
  type TransitionDef,
} from '@clipper/core';
import { IconButton, Tooltip } from '@clipper/ui';
import { Plus, Search, Trash2, X } from 'lucide-react';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { useContent } from '../state/content';
import { activeShort, addEffectTo, addTextFromPreset, addTransitionAt, applyEffectPresetTo, useEditor } from '../state/editor';
import { shortTime } from '../state/playback';
import { removePreset, saveTextPreset, useTextLibraryTab, usePresets } from '../state/presets';
import { addTemplateText, useAllTemplates } from '../state/templates';
import { addSelectedTextToProfile, removeProfileTextPreset, useActiveProfile } from '../state/profiles';
import { Segmented } from './common';
import { openContextMenu } from './ContextMenu';
import { CardThumb } from './templates/CardThumb';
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

/** A search field for a library list. Keys typed in it do not trigger the editor's shortcuts. */
function SearchBox({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="mb-2 flex h-7 items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2 text-xs focus-within:border-accent">
      <Search size={12} className="shrink-0 text-subtle" />
      <input
        aria-label={label}
        placeholder={label}
        className="min-w-0 flex-1 bg-transparent outline-none"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onChange('');
        }}
      />
      {value && (
        <button type="button" aria-label="Clear search" className="text-subtle hover:text-text" onClick={() => onChange('')}>
          <X size={12} />
        </button>
      )}
    </label>
  );
}

const matches = (query: string, ...fields: string[]): boolean => {
  const q = query.trim().toLowerCase();
  return !q || q.split(/s+/).every((word) => fields.some((f) => f.toLowerCase().includes(word)));
};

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

/** The post cards of the template gallery that are only a card: they can go on the timeline without a video. */
const POST_CARDS: Record<string, string> = {
  'tweet-over-video': 'Tweet / X post',
  'reddit-story': 'Reddit post and story',
  'comment-reply': 'Comment reply',
  'chat-story': 'Text-message story',
  'two-character-dialogue': 'Two-character dialogue',
};

/** A card or story template as a tile: its picture plays while the pointer is on it, a click puts it on the timeline. */
function CardTile({ template, name }: { template: Template; name: string }) {
  const [hover, setHover] = useState(false);
  const add = (): void => addTemplateText(template);
  return (
    <div
      className="group"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onContextMenu={(e) => textCardMenu(e, name, add)}
    >
      <button
        type="button"
        onClick={add}
        title={`Add “${name}” at the playhead. ${template.description}`}
        aria-label={`Add card ${name}`}
        className="block w-full overflow-hidden rounded-md border border-border p-0 hover:border-accent"
      >
        <CardThumb template={template} hovering={hover} />
      </button>
      <div className="mt-0.5 truncate px-0.5 text-[10px] text-muted">{name}</div>
    </div>
  );
}

/** Cards and stories (tweets, chats, quizzes, rankings, quotes, lyrics...): they go on the timeline as text. */
function CardTemplates() {
  const templates = useAllTemplates();
  const stories = templates.filter((t) => t.category === 'text' && !(t.id in POST_CARDS) && hasOverlay(t));
  const posts = Object.keys(POST_CARDS).flatMap((id) => templates.filter((t) => t.id === id && hasOverlay(t)));
  return (
    <>
      {stories.length > 0 && (
        <Group title="Cards and stories">
          <div className="grid grid-cols-2 gap-1.5">
            {stories.map((t) => (
              <CardTile key={t.id} template={t} name={t.name} />
            ))}
          </div>
        </Group>
      )}
      {posts.length > 0 && (
        <Group title="Post cards">
          <div className="grid grid-cols-2 gap-1.5">
            {posts.map((t) => (
              <CardTile key={t.id} template={t} name={POST_CARDS[t.id] ?? t.name} />
            ))}
          </div>
        </Group>
      )}
    </>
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
  const tab = useTextLibraryTab((s) => s.tab);
  const setTab = (t: 'presets' | 'saved'): void => useTextLibraryTab.setState({ tab: t });
  const saved = usePresets((s) => s.text);
  const presets = useContent((s) => s.library.textPresets);
  const hasShort = useEditor((s) => !!activeShort(s));
  const profile = useActiveProfile();
  const selectedText = useEditor((s) => {
    const short = activeShort(s);
    for (const t of short?.tracks ?? []) {
      for (const it of t.items) if (s.selection.includes(it.id) && it.type === 'text' && !it.card) return it;
    }
    return null;
  });
  const plainTextSelected = !!selectedText;
  if (!hasShort) return <p className="p-2 text-xs text-muted">Open or create a short to add text.</p>;
  return (
    <>
      <div className="sticky top-0 z-10 -mx-2 -mt-2 mb-2 border-b border-border bg-surface px-2 py-1.5">
        <Segmented<'presets' | 'saved'>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'presets', label: 'Presets', title: 'The styles that come with the app, and cards and stories' },
            {
              value: 'saved',
              label: `Saved${saved.length ? ` (${saved.length})` : ''}`,
              title: 'Your own text styles: fonts, colours and animation you saved',
            },
          ]}
        />
      </div>
      {tab === 'saved' && <SavedStyles saved={saved} selectedText={selectedText} profile={profile} plainTextSelected={plainTextSelected} />}
      {tab === 'presets' && <PresetStyles presets={presets} />}
    </>
  );
}

function SavedStyles({
  saved,
  selectedText,
  profile,
  plainTextSelected,
}: {
  saved: TextStylePreset[];
  selectedText: TextItem | null;
  profile: ReturnType<typeof useActiveProfile>;
  plainTextSelected: boolean;
}) {
  return (
    <>
      <button
        type="button"
        data-save-text-style
        disabled={!selectedText}
        onClick={() => selectedText && void saveTextPreset(`Style ${saved.length + 1}`, selectedText.style, selectedText.animation)}
        className="mb-2 h-7 w-full rounded-md border border-dashed border-border text-xs text-muted hover:border-accent hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
        title="Select a text on the timeline, then save its font, colours and animation here"
      >
        Save the selected text's style
      </button>
      {saved.length === 0 && (
        <p className="mb-2 rounded-md border border-dashed border-border p-3 text-center text-[11px] text-subtle">
          Nothing saved yet. Select a text on the timeline and save its style here, or use the bookmark in the Inspector.
        </p>
      )}
      {saved.length > 0 && (
        <Group title="Your own text">
          <div className="grid grid-cols-2 gap-1.5">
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
      )}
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
    </>
  );
}

/** The styles that come with the app, then the cards and stories under them. */
function PresetStyles({ presets }: { presets: readonly TextPreset[] }) {
  return (
    <>
      <Group title="Custom">
        <div className="grid grid-cols-2 gap-1.5">
          <CustomTextTile />
        </div>
      </Group>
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
      <CardTemplates />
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
  const [query, setQuery] = useState('');
  const all = listEffects();
  const mySaved = saved.filter((p) => matches(query, p.name));
  const myStarters = starters.filter((p) => matches(query, p.name));
  const groups = EFFECT_CATEGORIES.map((c) => ({
    ...c,
    list: all.filter((d) => d.category === c.id && matches(query, d.name, d.description, c.label, d.type)),
  }));
  const none = !mySaved.length && !myStarters.length && groups.every((g) => !g.list.length);
  return (
    <>
      <SearchBox label="Search effects" value={query} onChange={setQuery} />
      <p className="mb-2 px-0.5 text-[11px] text-subtle">Drag onto a clip, or select clips and press +.</p>
      {none && <p className="px-0.5 py-4 text-center text-xs text-subtle">No effect matches “{query.trim()}”.</p>}
      {mySaved.length > 0 && (
        <Group title="My presets">
          {mySaved.map((p) => (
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
      {myStarters.length > 0 && (
        <Group title="Starter presets">
          {myStarters.map((p) => (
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
      {groups
        .filter((g) => g.list.length)
        .map((g) => (
          <Group key={g.id} title={g.label}>
            {g.list.map((d: EffectDef) => (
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
  const [query, setQuery] = useState('');
  const groups: Array<{ title: string; list: TransitionDef[] }> = [
    { title: 'Video', list: listTransitions('video') },
    { title: 'Audio', list: listTransitions('audio') },
  ]
    .map((g) => ({ ...g, list: g.list.filter((d) => matches(query, d.name, d.description, d.type, g.title)) }))
    .filter((g) => g.list.length);
  return (
    <>
      <SearchBox label="Search transitions" value={query} onChange={setQuery} />
      <p className="mb-2 px-0.5 text-[11px] text-subtle">
        Drag onto a cut between two clips, or press + to use the cut nearest the playhead. Ctrl+D adds a cross dissolve.
      </p>
      {!groups.length && <p className="px-0.5 py-4 text-center text-xs text-subtle">No transition matches “{query.trim()}”.</p>}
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

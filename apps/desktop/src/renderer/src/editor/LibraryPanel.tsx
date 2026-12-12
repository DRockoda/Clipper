import {
  defaultParams,
  type EffectStackPreset,
  defaultCardData,
  GRAPHIC_GROUPS,
  GRAPHIC_PRESETS,
  EFFECT_CATEGORIES,
  HEADLINE_PRESETS,
  hasOverlay,
  listEffects,
  listTransitions,
  TEXT_CATEGORIES,
  TextStyleSchema,
  type CardValue,
  type EffectDef,
  type GraphicPreset,
  type HeadlinePreset,
  type TextItem,
  type TextPreset,
  type TextStylePreset,
  type Template,
  type TextStyle,
  type TransitionDef,
} from '@clipper/core';
import { cn, IconButton, InfoTip } from '@clipper/ui';
import { Plus, Search, Trash2, X } from 'lucide-react';
import { rasterizeCard } from '@clipper/render';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useContent } from '../state/content';
import { activeShort, addGraphic, addHeadline, addTextFromPreset, useEditor } from '../state/editor';
import { shortTime } from '../state/playback';
import { removePreset, saveTextPreset, useTextLibraryTab, usePresets } from '../state/presets';
import { addTemplateText, useAllTemplates } from '../state/templates';
import { addSelectedTextToProfile, removeProfileTextPreset, useActiveProfile } from '../state/profiles';
import { Segmented } from './common';
import { GifPanel } from './GifPanel';
import { openContextMenu } from './ContextMenu';
import { CardThumb } from './templates/CardThumb';
import { AnimatedTextCard, animationNames, type PreviewText } from './TextPreview';
import {
  EFFECT_DRAG_TYPE,
  EFFECT_PRESET_DRAG_TYPE,
  endAddDrag,
  SOUND_EFFECT_DRAG_TYPE,
  startAddDrag,
  TRANSITION_DRAG_TYPE,
  type AddDrop,
} from './drag-types';
import { ColourFilterTiles, ToneFilterTiles, toneChoices, useColourLooks } from './FilterTiles';
import { SideSwitch, useLibrarySide } from './LibrarySide';
import { effectSound, transitionSound, type SoundPicture, sketchSound, SOUND_DEMO } from './previews/sound';
import { SoundTile } from './previews/SoundTile';
import { effectPainter, transitionPainter } from './previews/painters';
import { PreviewTile } from './previews/PreviewTile';

function playhead(): number {
  const short = activeShort();
  return short ? shortTime(short.id) : 0;
}

function Group({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section data-group={id} className="mb-3">
      <h3 className="mb-1.5 px-0.5 text-[10px] font-semibold tracking-wider text-subtle uppercase">{title}</h3>
      {children}
    </section>
  );
}

/** A search field for a library list. Keys typed in it do not trigger the editor's shortcuts. */
export function SearchBox({
  label,
  value,
  onChange,
  info,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  info?: string[];
}) {
  return (
    <div className="mb-3 flex items-center gap-1">
      <label className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-transparent bg-surface-3 px-3 text-xs focus-within:border-accent focus-within:bg-surface">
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
      {info && <InfoTip label={label.toLowerCase()} points={info} />}
    </div>
  );
}

const matches = (query: string, ...fields: string[]): boolean => {
  const q = query.trim().toLowerCase();
  return !q || q.split(/\s+/).every((word) => fields.some((f) => f.toLowerCase().includes(word)));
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
  onAdd: (at?: AddDrop) => void;
  onRemove?: () => void;
  onMenu?: (e: MouseEvent<HTMLElement>) => void;
}) {
  const motion = animationNames(text.animation);
  return (
    <div className="group relative" onContextMenu={onMenu}>
      <button
        type="button"
        draggable
        onDragStart={(e) => startAddDrag(e, onAdd)}
        onDragEnd={endAddDrag}
        onClick={() => onAdd()}
        title={`Add “${name}” at the playhead, or drag it onto the preview${motion ? ` (${motion})` : ''}`}
        className="block w-full overflow-hidden rounded-md border border-border p-0 hover:border-accent"
      >
        <AnimatedTextCard text={text} compact className="rounded-none" />
      </button>
      <div className="mt-0.5 flex items-center gap-1 px-0.5 text-[10px] text-subtle">
        <span className="min-w-0 flex-1 truncate">
          <span className="text-muted">{name}</span>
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

/** The first tile of the Text tab: plain text of your own, to type and style in Properties. */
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
        title="Add your own text at the playhead, then type it and choose the font, size and look in Properties"
        className="flex aspect-[2/1] w-full items-center justify-center gap-2 rounded-md border border-dashed border-accent/60 bg-accent/10 text-text hover:border-accent hover:bg-accent/20"
      >
        <span className="text-xl leading-none font-semibold">Aa</span>
        <Plus size={14} className="text-accent-text" />
      </button>
      <div className="mt-0.5 px-0.5 text-[10px] text-muted">Custom text</div>
    </div>
  );
}

/**
 * A card made from its settings (a headline, a graphic) as a tile: the card is drawn as it will look, fitted into the tile.
 * Cards that change over time are shown at `time` seconds, once they have settled.
 */
function CardPresetTile({
  name,
  kind,
  data,
  time = 0,
  tooltip,
  tall = false,
  onAdd,
}: {
  name: string;
  kind: string;
  data: Record<string, CardValue>;
  time?: number;
  tooltip: string;
  tall?: boolean;
  onAdd: (at?: AddDrop) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(data);
  useEffect(() => {
    const draw = (): void => {
      const c = canvas.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return;
      const raster = rasterizeCard({
        card: { kind, data: { ...defaultCardData(kind), ...(JSON.parse(key) as Record<string, CardValue>) } },
        pxScale: 0.5,
        time,
        duration: 6,
      });
      c.width = raster.width;
      c.height = raster.height;
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(raster.canvas, 0, 0);
    };
    draw();
    // The fonts may still be loading the first time: draw again when they are ready.
    let live = true;
    void document.fonts.ready.then(() => live && draw());
    return () => {
      live = false;
    };
  }, [kind, key, time]);
  return (
    <div className="group relative" onContextMenu={(e) => textCardMenu(e, name, onAdd)}>
      <button
        type="button"
        draggable
        onDragStart={(e) => startAddDrag(e, onAdd)}
        onDragEnd={endAddDrag}
        onClick={() => onAdd()}
        title={tooltip}
        data-headline-tile={kind === 'headline' ? '' : undefined}
        data-graphic-tile={kind === 'headline' ? undefined : kind}
        className="block w-full overflow-hidden rounded-md border border-border p-0 hover:border-accent"
      >
        <div
          className={cn(
            'relative w-full bg-gradient-to-br from-slate-700 via-slate-800 to-slate-950',
            tall ? 'aspect-[4/3]' : 'aspect-[2/1]',
          )}
        >
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_30%_25%,rgba(120,140,200,0.35),transparent_60%)]" />
          <canvas ref={canvas} className="absolute top-1/2 left-1/2 max-h-[86%] max-w-[90%] -translate-x-1/2 -translate-y-1/2" />
        </div>
      </button>
      <div className="mt-0.5 truncate px-0.5 text-[10px] text-muted">{name}</div>
    </div>
  );
}

/** A headline as a compact card. */
function HeadlineTile({ preset }: { preset: HeadlinePreset }) {
  return (
    <CardPresetTile
      name={preset.name}
      kind="headline"
      data={preset.data}
      tooltip={`Add the “${preset.name}” headline at the playhead (${animationNames(preset.animation)})`}
      onAdd={(at) => addHeadline(preset, at?.time ?? playhead(), at)}
    />
  );
}

/** A graphic (a follow card, a review, a number that counts up) as a card. */
function GraphicTile({ preset }: { preset: GraphicPreset }) {
  return (
    <CardPresetTile
      name={preset.name}
      kind={preset.kind}
      data={preset.data}
      time={preset.kind === 'subscribe' ? 0 : 3}
      tall={preset.kind === 'bars' || preset.kind === 'gauge' || preset.kind === 'review'}
      tooltip={`Add “${preset.name}” at the playhead (${animationNames(preset.animation)})`}
      onAdd={(at) => addGraphic(preset, at?.time ?? playhead(), at)}
    />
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
/** Card templates that are mostly lettering: they are in the Text tab, not in Graphics. */
const TEXT_CARDS = ['pov-hook', 'meme-caption', 'hook-bar', 'text-story', 'lyrics-karaoke'];

/** Layout-style templates that are only words on a plain picture: not shown as graphics. */
const NOT_GRAPHICS = ['before-after', 'podcast-stack', 'talking-head', 'blur-fill'];

/** Cards made of words (a quote card, a meme caption, a POV hook, lyrics…), as tiles for the Text tab. */
function TextCards() {
  const templates = useAllTemplates();
  const cards = TEXT_CARDS.flatMap((id) => templates.filter((t) => t.id === id && hasOverlay(t)));
  return (
    <Group title="Quotes, stories and captions">
      <div className="grid grid-cols-2 gap-1.5">
        {cards.map((t) => (
          <CardTile key={t.id} template={t} name={t.name} />
        ))}
      </div>
    </Group>
  );
}

function CardTemplates() {
  const templates = useAllTemplates();
  const stories = templates.filter(
    (t) => t.category === 'text' && !(t.id in POST_CARDS) && !TEXT_CARDS.includes(t.id) && !NOT_GRAPHICS.includes(t.id) && hasOverlay(t),
  );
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
        <Group title="Posts and chats">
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
function addSaved(p: { style: Partial<TextStyle>; animation?: TextPreset['animation'] }, at?: AddDrop): void {
  addTextFromPreset(
    { content: 'Your text', style: p.style, animation: p.animation ?? {}, placement: 'center', duration: 3_000_000 },
    at?.time ?? playhead(),
    at,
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
          Nothing saved yet.{' '}
          <InfoTip
            label="your own text styles"
            className="inline-grid align-middle"
            points={['Select a text on the timeline.', 'Save its style here, or with the bookmark in Properties.']}
          />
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
                onAdd={(at) => addSaved(p, at)}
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
                onAdd={(at) => addTextFromPreset(p, at?.time ?? playhead(), at)}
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
      <Group title="Headlines">
        <div className="grid grid-cols-2 gap-1.5">
          {HEADLINE_PRESETS.map((h) => (
            <HeadlineTile key={h.id} preset={h} />
          ))}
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
                  onAdd={(at) => addTextFromPreset(p, at?.time ?? playhead(), at)}
                  onMenu={(e) => textCardMenu(e, p.name, () => addTextFromPreset(p, playhead()))}
                />
              ))}
          </div>
        </Group>
      ))}
      <TextCards />
    </>
  );
}

/** The Graphics tab: social prompts, reviews and data, then the post cards and stories. */
export function GraphicsLibrary() {
  const hasShort = useEditor((s) => !!activeShort(s));
  const [tab, setTab] = useState<'graphics' | 'gifs'>(() => (localStorage.getItem('clipper.graphicsTab') === 'gifs' ? 'gifs' : 'graphics'));
  const choose = (t: 'graphics' | 'gifs'): void => {
    setTab(t);
    localStorage.setItem('clipper.graphicsTab', t);
  };
  const switcher = (
    <Segmented<'graphics' | 'gifs'>
      className="mb-3"
      label="Graphics or GIFs"
      value={tab}
      onChange={choose}
      options={[
        { value: 'graphics', label: 'Graphics' },
        { value: 'gifs', label: 'GIFs' },
      ]}
    />
  );
  if (tab === 'gifs')
    return (
      <>
        {switcher}
        <GifPanel />
      </>
    );
  if (!hasShort)
    return (
      <>
        {switcher}
        <p className="p-2 text-xs text-muted">Open or create a short to add graphics.</p>
      </>
    );
  return (
    <>
      {switcher}
      {GRAPHIC_GROUPS.map((g) => (
        <Group key={g.id} title={g.label}>
          <div className="grid grid-cols-2 gap-1.5">
            {GRAPHIC_PRESETS.filter((p) => p.group === g.id).map((p) => (
              <GraphicTile key={p.id} preset={p} />
            ))}
          </div>
        </Group>
      ))}
      <CardTemplates />
    </>
  );
}

// ------------------------------------------------------------------ effects

/** Kept per sound effect or transition, so a tile isn't redrawn every time its list renders. */
const sounds = new Map<string, () => Promise<SoundPicture>>();

function soundOf(key: string, make: () => Promise<SoundPicture>): () => Promise<SoundPicture> {
  let hit = sounds.get(key);
  if (!hit) sounds.set(key, (hit = make));
  return hit;
}

/** A saved or starter stack of effects as a tile. */
function PresetTile({ preset, onRemove }: { preset: EffectStackPreset; onRemove?: () => void }) {
  return (
    <div className="group relative">
      <PreviewTile
        name={preset.name}
        description={`${preset.effects.length} effect${preset.effects.length === 1 ? '' : 's'}`}
        label={`${preset.name} preset`}
        paint={effectPainter(preset.effects)}
        dragType={EFFECT_PRESET_DRAG_TYPE}
        dragValue={preset.id}
      />
      {onRemove && (
        <IconButton
          label={`Delete ${preset.name}`}
          size="sm"
          className="absolute top-1 right-1 bg-black/55 text-white opacity-0 group-hover:opacity-100"
          onClick={onRemove}
        >
          <Trash2 size={12} />
        </IconButton>
      )}
    </div>
  );
}

const TILE_GRID = 'grid grid-cols-2 gap-2';

export function EffectsLibrary() {
  const side = useLibrarySide('effects');
  const saved = usePresets((s) => s.effects);
  const starters = useContent((s) => s.library.effectPresets);
  useContent((s) => s.revision);
  const [query, setQuery] = useState('');
  const sound = side === 'audio';
  const colourLooks = useColourLooks();
  // The filters come first, as one-at-a-time choices; the effects below them stack.
  const filters = (sound ? toneChoices : colourLooks).filter((f) => matches(query, f.label, 'filter'));
  const all = listEffects().filter((d) => !d.hidden && (d.kind === 'audio') === sound && d.type !== 'filter' && d.type !== 'audio-filter');
  const mySaved = sound ? [] : saved.filter((p) => matches(query, p.name));
  const myStarters = sound ? [] : starters.filter((p) => matches(query, p.name));
  const groups = EFFECT_CATEGORIES.map((c) => ({
    ...c,
    list: all.filter((d) => d.category === c.id && matches(query, d.name, d.description, c.label, d.type)),
  }));
  const shown = groups.filter((g) => g.list.length);
  const none = !filters.length && !mySaved.length && !myStarters.length && !shown.length;
  return (
    <>
      <SideSwitch list="effects" />
      <div key={side} className="animate-slide">
        <SearchBox
          label="Search effects"
          value={query}
          onChange={setQuery}
          info={[
            sound ? 'Click or hover to listen.' : 'Hover to watch.',
            'Drag one onto a clip on the timeline.',
            'One filter per clip: a new one replaces it.',
            sound
              ? "Mixing tools' controls show in Properties, under Sound effects."
              : "Colour tools' controls show in Properties, under Effects.",
          ]}
        />
        {none && <p className="px-0.5 py-4 text-center text-xs text-subtle">No effect matches “{query.trim()}”.</p>}
        {filters.length > 0 && (
          <Group id="filters" title="Filters">
            <div className={TILE_GRID}>{sound ? <ToneFilterTiles tones={filters} /> : <ColourFilterTiles looks={filters} />}</div>
          </Group>
        )}
        {mySaved.length > 0 && (
          <Group id="presets" title="My presets">
            <div className={TILE_GRID}>
              {mySaved.map((p) => (
                <PresetTile key={p.id} preset={p} onRemove={() => void removePreset('effects', p.id)} />
              ))}
            </div>
          </Group>
        )}
        {myStarters.length > 0 && (
          <Group id={mySaved.length ? undefined : 'presets'} title="Starter presets">
            <div className={TILE_GRID}>
              {myStarters.map((p) => (
                <PresetTile key={p.id} preset={p} />
              ))}
            </div>
          </Group>
        )}
        {shown.map((g) => (
          <Group key={g.id} id={g.id} title={g.label}>
            <div className={TILE_GRID}>
              {g.list.map((d: EffectDef) =>
                sound ? (
                  <SoundTile
                    key={d.type}
                    name={d.name}
                    description={d.description}
                    label={`${d.name} sound effect`}
                    sound={soundOf(
                      `fx:${d.type}`,
                      sketchSound(d.type) ??
                        (() => effectSound([{ type: d.type, params: { ...defaultParams(d.params), ...SOUND_DEMO[d.type] } }])),
                    )}
                    dragType={SOUND_EFFECT_DRAG_TYPE}
                    dragValue={d.type}
                  />
                ) : (
                  <PreviewTile
                    key={d.type}
                    name={d.name}
                    description={d.description}
                    label={`${d.name} effect`}
                    paint={effectPainter([{ type: d.type, enabled: true, params: {} }])}
                    dragType={EFFECT_DRAG_TYPE}
                    dragValue={d.type}
                  />
                ),
              )}
            </div>
          </Group>
        ))}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ transitions

export function TransitionsLibrary() {
  const side = useLibrarySide('transitions');
  const [query, setQuery] = useState('');
  const list = listTransitions(side).filter((d) => matches(query, d.name, d.description, d.type));
  return (
    <>
      <SideSwitch list="transitions" />
      <div key={side} className="animate-slide">
        <SearchBox
          label="Search transitions"
          value={query}
          onChange={setQuery}
          info={
            side === 'audio'
              ? ['Drag one onto a cut between sounds.', 'Ctrl+Shift+D adds a cross-fade.']
              : ['Hover to watch.', 'Drag one onto a cut.', 'Ctrl+D adds a cross dissolve.']
          }
        />
        {!list.length && <p className="px-0.5 py-4 text-center text-xs text-subtle">No transition matches “{query.trim()}”.</p>}
        <div className={TILE_GRID}>
          {list.map((d: TransitionDef) =>
            side === 'audio' ? (
              <SoundTile
                key={d.type}
                name={d.name}
                description={d.description}
                label={`${d.name} transition`}
                sound={soundOf(`transition:${d.type}`, () => transitionSound(d.type))}
                dragType={TRANSITION_DRAG_TYPE}
                dragValue={d.type}
              />
            ) : (
              <PreviewTile
                key={d.type}
                name={d.name}
                description={d.description}
                label={`${d.name} transition`}
                paint={transitionPainter(d.type)}
                dragType={TRANSITION_DRAG_TYPE}
                dragValue={d.type}
              />
            ),
          )}
        </div>
      </div>
    </>
  );
}

import { mainSlotOf, TEMPLATE_CATEGORIES, type SlotValue, type SlotValues, type Template } from '@clipper/core';
import { Button, cn, EmptyState, Toggle } from '@clipper/ui';
import { Check, LayoutTemplate, Mic, Plus, Save, Search, Star, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { activeShort, useEditor } from '../state/editor';
import {
  chooseTemplate,
  deleteUserTemplate,
  editTemplateFrame,
  framedTemplateOf,
  openTemplateDialog,
  removeTemplateFrame,
  shortValues,
  toggleFavourite,
  useAllTemplates,
  useFavourites,
  useTemplates,
} from '../state/templates';
import { SlotForm } from './templates/SlotForm';
import { TemplateThumb } from './templates/TemplateThumb';

/** Cards and stories live in the Text tab; this gallery is the set of looks that frame the whole video. */
const GALLERY_CATEGORIES = TEMPLATE_CATEGORIES.filter((c) => c.id !== 'text');
type Filter = 'all' | 'favourites' | (typeof GALLERY_CATEGORIES)[number]['id'];

/**
 * The template gallery: animated thumbnails, categories, search and favourites. Choosing one puts it on the short you are
 * editing (the clips are framed by it and the rest is added around them); a switch at the top takes it off again and its
 * words and colours are changed there. "New short…" makes a separate short from it instead.
 */
export function TemplatesPanel() {
  const all = useAllTemplates();
  const favourites = useFavourites();
  const user = useTemplates((s) => s.user);
  const userIds = useMemo(() => user.map((t) => t.id), [user]);
  const short = useEditor((s) => activeShort(s));
  const activeShortId = short?.id ?? null;
  const hasProject = useEditor((s) => !!s.doc);
  const framed = framedTemplateOf(short);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((t) => {
      if (t.category === 'text') return false;
      if (filter === 'favourites' && !favourites.includes(t.id)) return false;
      if (filter !== 'all' && filter !== 'favourites' && t.category !== filter) return false;
      if (!q) return true;
      return [t.name, t.description, ...t.tags].some((s) => s.toLowerCase().includes(q));
    });
  }, [all, filter, query, favourites]);

  const chips: Array<{ id: Filter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'favourites', label: 'Favourites' },
    ...GALLERY_CATEGORIES.filter((c) => c.id === 'custom' || all.some((t) => t.category === c.id)).map((c) => ({
      id: c.id as Filter,
      label: c.name,
    })),
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {short && <WholeVideoTemplate key={short.id} shortId={short.id} template={framed} />}

        <div className="space-y-2 border-b border-border p-2">
          <label className="flex h-7 items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2 text-xs focus-within:border-accent">
            <Search size={12} className="text-subtle" />
            <input
              aria-label="Search templates"
              placeholder="Search templates"
              className="min-w-0 flex-1 bg-transparent outline-none"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
          <div className="flex flex-wrap gap-1">
            {chips.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={filter === c.id}
                onClick={() => setFilter(c.id)}
                className={cn(
                  'h-6 rounded-full border px-2 text-[11px]',
                  filter === c.id ? 'border-accent bg-accent/15 text-text' : 'border-border text-subtle hover:text-text',
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-2">
          {shown.length === 0 ? (
            <EmptyState icon={<LayoutTemplate size={20} />} title={filter === 'favourites' ? 'No favourites yet' : 'No templates found'}>
              {filter === 'favourites'
                ? 'Star a template to keep it here.'
                : filter === 'custom'
                  ? 'Save a short as a template to see it here.'
                  : 'Try another word or category.'}
            </EmptyState>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {shown.map((t) => (
                <TemplateCard
                  key={t.id}
                  template={t}
                  favourite={favourites.includes(t.id)}
                  mine={userIds.includes(t.id)}
                  enabled={hasProject}
                  active={framed?.id === t.id}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-border p-2">
        <Button
          variant="secondary"
          className="w-full"
          disabled={!activeShortId}
          onClick={() => activeShortId && openTemplateDialog({ mode: 'save', shortId: activeShortId })}
        >
          <Save size={13} />
          Save current short as template
        </Button>
      </div>
    </div>
  );
}

/**
 * The top of the tab: which template is on the short, a switch to take it off and the template's own words and colours.
 * Changes are applied to the short a moment after you stop typing.
 */
function WholeVideoTemplate({ shortId, template }: { shortId: string; template: Template | undefined }) {
  return (
    <section className="space-y-2 border-b border-border p-2" data-whole-video-template>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-text">Whole-video template</div>
          <div className="truncate text-[11px] text-subtle">
            {template ? template.name : 'Pick one below to frame your video with a card, a layout and a background.'}
          </div>
        </div>
        <Toggle
          label="Whole-video template"
          checked={!!template}
          disabled={!template}
          onChange={(on) => {
            if (!on) removeTemplateFrame();
          }}
        />
      </div>
      {template && <TemplateSettings key={`${shortId}:${template.id}`} shortId={shortId} template={template} />}
    </section>
  );
}

function TemplateSettings({ shortId, template }: { shortId: string; template: Template }) {
  const stored = useEditor((s) => s.doc?.project.shorts.find((x) => x.id === shortId)?.templateRef?.values);
  const short = useEditor((s) => s.doc?.project.shorts.find((x) => x.id === shortId));
  const [values, setValues] = useState<SlotValues>(() => (short ? shortValues(short, template) : {}));
  const timer = useRef<number | undefined>(undefined);
  const main = mainSlotOf(template)?.id;
  const slots = useMemo(() => template.slots.filter((s) => s.id !== main), [template, main]);

  // The short changed from outside (undo, redo): show its values.
  useEffect(() => {
    if (timer.current === undefined && short) setValues(shortValues(short, template));
  }, [stored]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const change = (id: string, value: SlotValue | undefined): void => {
    const next = { ...values };
    if (value === undefined) delete next[id];
    else next[id] = value;
    setValues(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      editTemplateFrame(template, next);
    }, 350);
  };

  return <SlotForm template={template} slots={slots} values={values} onChange={(id, v) => change(id, v)} />;
}

function TemplateCard({
  template,
  favourite,
  mine,
  enabled,
  active,
}: {
  template: Template;
  favourite: boolean;
  mine: boolean;
  enabled: boolean;
  active: boolean;
}) {
  const [hover, setHover] = useState(false);
  const use = (): void => {
    if (enabled) chooseTemplate(template);
  };
  return (
    <div
      className={cn(
        'group relative flex flex-col gap-1 rounded-lg border bg-surface-2 p-1.5 hover:border-border-strong',
        active ? 'border-accent' : 'border-border',
      )}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
    >
      <button
        type="button"
        onClick={use}
        disabled={!enabled}
        aria-label={`Use template ${template.name}`}
        className="block w-full text-left disabled:cursor-not-allowed"
      >
        <TemplateThumb template={template} hovering={hover} plain />
        <div className="mt-1 flex items-center gap-1 px-0.5">
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-text">{template.name}</span>
          {template.needsVoice && <Mic size={11} className="shrink-0 text-subtle" aria-label="Made for a voice-over" />}
        </div>
        <p className="line-clamp-2 min-h-[2lh] px-0.5 text-[11px] leading-snug text-subtle">{template.description}</p>
      </button>
      <div className="flex gap-1 px-0.5 pb-0.5">
        <Button
          size="sm"
          variant={active ? 'secondary' : 'primary'}
          className="flex-1"
          disabled={!enabled || active}
          onClick={use}
          icon={active ? <Check size={12} /> : undefined}
        >
          {active ? 'Active' : 'Use template'}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={!enabled}
          onClick={() => openTemplateDialog({ mode: 'new', templateId: template.id })}
          icon={<Plus size={12} />}
          title="Make a separate new short from this template"
        >
          New short
        </Button>
      </div>
      <button
        type="button"
        aria-label={favourite ? `Remove ${template.name} from favourites` : `Add ${template.name} to favourites`}
        aria-pressed={favourite}
        onClick={() => void toggleFavourite(template.id)}
        className={cn(
          'absolute top-2.5 left-2.5 grid size-6 place-items-center rounded-full bg-black/55 text-white hover:bg-black/75',
          !favourite && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
        )}
      >
        <Star size={12} fill={favourite ? 'currentColor' : 'none'} className={favourite ? 'text-amber-300' : undefined} />
      </button>
      {mine && (
        <button
          type="button"
          aria-label={`Delete template ${template.name}`}
          onClick={() => void deleteUserTemplate(template.id)}
          className="absolute top-2.5 right-2.5 grid size-6 place-items-center rounded-full bg-black/55 text-white opacity-0 group-hover:opacity-100 hover:bg-red-600 focus-visible:opacity-100"
        >
          <Trash2 size={12} />
        </button>
      )}
    </div>
  );
}

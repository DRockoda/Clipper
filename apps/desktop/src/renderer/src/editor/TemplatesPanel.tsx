import { hasOverlay, TEMPLATE_CATEGORIES, type Template } from '@clipper/core';
import { Button, cn, EmptyState } from '@clipper/ui';
import { LayoutTemplate, Mic, Plus, Save, Search, Star, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useEditor } from '../state/editor';
import {
  addTemplateText,
  deleteUserTemplate,
  openTemplateDialog,
  toggleFavourite,
  useAllTemplates,
  useFavourites,
  useTemplates,
} from '../state/templates';
import { TemplateThumb } from './templates/TemplateThumb';

type Filter = 'all' | 'favourites' | (typeof TEMPLATE_CATEGORIES)[number]['id'];

/**
 * The template gallery: animated thumbnails, categories, search and favourites. Choosing one opens
 * the fill-in form; "Save current short" turns the open short into a template of your own.
 */
export function TemplatesPanel() {
  const all = useAllTemplates();
  const favourites = useFavourites();
  const user = useTemplates((s) => s.user);
  const userIds = useMemo(() => user.map((t) => t.id), [user]);
  const activeShortId = useEditor((s) => s.activeShortId);
  const hasProject = useEditor((s) => !!s.doc);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((t) => {
      if (filter === 'favourites' && !favourites.includes(t.id)) return false;
      if (filter !== 'all' && filter !== 'favourites' && t.category !== filter) return false;
      if (!q) return true;
      return [t.name, t.description, ...t.tags].some((s) => s.toLowerCase().includes(q));
    });
  }, [all, filter, query, favourites]);

  const chips: Array<{ id: Filter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'favourites', label: 'Favourites' },
    ...TEMPLATE_CATEGORIES.map((c) => ({ id: c.id as Filter, label: c.name })),
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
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

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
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
              />
            ))}
          </div>
        )}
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

function TemplateCard({ template, favourite, mine, enabled }: { template: Template; favourite: boolean; mine: boolean; enabled: boolean }) {
  const [hover, setHover] = useState(false);
  const fillIn = (): void => {
    if (enabled) openTemplateDialog({ mode: 'new', templateId: template.id });
  };
  // Text templates are only text: they go straight on the timeline. Others open the form (they need video), and
  // can still have just their text dropped on the timeline.
  const textOnly = template.category === 'text' && hasOverlay(template);
  const canDropText = hasOverlay(template);
  const open = (): void => {
    if (!enabled) return;
    if (textOnly) addTemplateText(template);
    else fillIn();
  };
  return (
    <div
      className="group relative flex flex-col gap-1 rounded-lg border border-border bg-surface-2 p-1.5 hover:border-border-strong"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
    >
      <button
        type="button"
        onClick={open}
        disabled={!enabled}
        aria-label={`Use template ${template.name}`}
        className="block w-full text-left disabled:cursor-not-allowed"
      >
        <TemplateThumb template={template} hovering={hover} />
        <div className="mt-1 flex items-center gap-1 px-0.5">
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-text">{template.name}</span>
          {template.needsVoice && <Mic size={11} className="shrink-0 text-subtle" aria-label="Made for a voice-over" />}
        </div>
        <p className="line-clamp-2 min-h-[2lh] px-0.5 text-[11px] leading-snug text-subtle">{template.description}</p>
      </button>
      {canDropText && (
        <div className="flex gap-1 px-0.5 pb-0.5">
          {textOnly ? (
            <>
              <Button size="sm" variant="primary" className="flex-1" disabled={!enabled} onClick={open} icon={<Plus size={12} />}>
                Add to timeline
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!enabled}
                onClick={fillIn}
                title="Make a whole new short from this template, with a video behind the text"
              >
                With video…
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              disabled={!enabled}
              onClick={() => addTemplateText(template)}
              icon={<Plus size={12} />}
              title="Put just this template's text on the timeline, over what is there (no video is asked for)"
            >
              Text only
            </Button>
          )}
        </div>
      )}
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

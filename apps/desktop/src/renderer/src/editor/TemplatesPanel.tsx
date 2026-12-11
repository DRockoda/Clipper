import { type Template } from '@clipper/core';
import { Button, cn } from '@clipper/ui';
import { Ban, Mic, Save, Star, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { activeShort, useEditor } from '../state/editor';
import { applyShortLayout, layoutModeOf, layoutTargets, showLibraryHalf, useLibraryHalf, type LibraryHalf } from '../state/layout-edit';
import { familyOf, shownInGallery } from '../state/preset-theme';
import { Segmented } from './common';
import { LayoutsGallery } from './LayoutsGallery';
import {
  chooseTemplate,
  deleteUserTemplate,
  framedTemplateOf,
  openTemplateDialog,
  toggleFavourite,
  useAllTemplates,
  useFavourites,
  useTemplates,
} from '../state/templates';
import { TemplateThumb } from './templates/TemplateThumb';

const HALVES: Array<{ value: LibraryHalf; label: string; title: string }> = [
  { value: 'layouts', label: 'Layouts', title: 'Split the video into windows: stacked speakers, picture in picture' },
  { value: 'presets', label: 'Presets', title: 'Looks that frame the whole video: a card, a background, a margin' },
];

/**
 * The Layouts tab: two halves, Layouts (the arrangements of the video's windows, shown first) and Presets (the looks that
 * frame the video, with "None"). Only one of them is on at a time: choosing in one half takes the other off. Settings are in the Inspector.
 */
export function TemplatesPanel() {
  const half = useLibraryHalf((s) => s.half);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-border p-2">
        <Segmented<LibraryHalf> value={half} onChange={showLibraryHalf} options={HALVES} />
      </div>
      <div key={half} className="flex min-h-0 flex-1 animate-slide flex-col">
        {half === 'layouts' ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <LayoutsGallery />
          </div>
        ) : (
          <PresetsGallery />
        )}
      </div>
    </div>
  );
}

/** The presets: "None" (the video as it is, with a plain or blurred fill) and the looks that frame the video. One click puts one on the short. */
function PresetsGallery() {
  const all = useAllTemplates();
  const favourites = useFavourites();
  const user = useTemplates((s) => s.user);
  const userIds = useMemo(() => user.map((t) => t.id), [user]);
  const short = useEditor((s) => activeShort(s));
  const activeShortId = short?.id ?? null;
  const hasProject = useEditor((s) => !!s.doc);
  const framed = framedTemplateOf(short);
  const selection = useEditor((s) => s.selection);
  const noLayout = layoutModeOf(layoutTargets(short, selection)) === null;

  // Cards and stories live in the Text tab; the presets are the looks that frame the whole video. Each is listed once, in its
  // light version (the Inspector switches the one on the short to dark).
  const shown = useMemo(() => all.filter((t) => t.category !== 'text' && shownInGallery(t)), [all]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="p-2">
          <div className="grid grid-cols-2 gap-2">
            <NoCanvasCard active={!framed && noLayout} enabled={!!short} />
            {shown.map((t) => (
              <TemplateCard
                key={t.id}
                template={t}
                favourite={favourites.some((id) => familyOf(id) === familyOf(t.id))}
                mine={userIds.includes(t.id)}
                enabled={hasProject}
                active={!!framed && familyOf(framed.id) === familyOf(t.id)}
              />
            ))}
          </div>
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

/** "None": the video as it is, on the plain canvas. Its fill (blur or a colour) is set in the Inspector. */
function NoCanvasCard({ active, enabled }: { active: boolean; enabled: boolean }) {
  return (
    <div className={cn('relative flex flex-col gap-1 rounded-lg border bg-surface-2 p-1.5', active ? 'border-accent' : 'border-border')}>
      <button
        type="button"
        data-canvas-none
        aria-label="No canvas"
        aria-pressed={active}
        disabled={!enabled}
        onClick={() => active || applyShortLayout('normal')}
        className="block w-full text-left disabled:cursor-not-allowed"
      >
        <div className="grid aspect-[3/4] w-full place-items-center rounded-md border border-dashed border-border-strong bg-surface text-subtle">
          <Ban size={26} />
        </div>
        <div className="mt-1 px-0.5 text-xs font-medium text-text">None</div>
      </button>
    </div>
  );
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
        onClick={() => enabled && !active && chooseTemplate(template)}
        disabled={!enabled}
        aria-pressed={active}
        aria-label={`Canvas ${template.name}`}
        title={template.description}
        className="block w-full text-left disabled:cursor-not-allowed"
      >
        <TemplateThumb template={template} hovering={hover} plain />
        <div className="mt-1 flex items-center gap-1 px-0.5">
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-text">{template.name.replace(/ \((Light|Dark)\)$/, '')}</span>
          {template.needsVoice && <Mic size={11} className="shrink-0 text-subtle" aria-label="Made for a voice-over" />}
        </div>
      </button>
      <button
        type="button"
        aria-label={favourite ? `Remove ${template.name} from favourites` : `Add ${template.name} to favourites`}
        aria-pressed={favourite}
        onClick={() => void toggleFavourite(template.id)}
        className={cn(
          'absolute top-2.5 left-2.5 grid size-6 place-items-center rounded-md bg-black/55 text-white hover:bg-black/75',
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
          className="absolute top-2.5 right-2.5 grid size-6 place-items-center rounded-md bg-black/55 text-white opacity-0 group-hover:opacity-100 hover:bg-red-600 focus-visible:opacity-100"
        >
          <Trash2 size={12} />
        </button>
      )}
    </div>
  );
}

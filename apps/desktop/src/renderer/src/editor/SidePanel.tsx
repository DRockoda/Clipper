import { cn, Panel } from '@clipper/ui';
import {
  ArrowLeftRight,
  Blend,
  Clapperboard,
  FolderOpen,
  LayoutTemplate,
  Music,
  Shapes,
  Sparkles,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { create } from 'zustand';
import { FiltersLibrary } from './FiltersLibrary';
import { EffectsLibrary, GraphicsLibrary, TextLibrary, TransitionsLibrary } from './LibraryPanel';
import { MediaPanel } from './MediaPanel';
import { MusicPanel } from './MusicPanel';
import { ShortsPanel } from './ShortsPanel';
import { TemplatesPanel } from './TemplatesPanel';

export type SideTab = 'media' | 'shorts' | 'templates' | 'text' | 'graphics' | 'filters' | 'effects' | 'transitions' | 'music';

const TABS: Array<{ id: SideTab; label: string; icon: LucideIcon }> = [
  { id: 'media', label: 'Media', icon: FolderOpen },
  { id: 'shorts', label: 'Shorts', icon: Clapperboard },
  { id: 'templates', label: 'Layouts', icon: LayoutTemplate },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'graphics', label: 'Graphics', icon: Shapes },
  { id: 'filters', label: 'Filters', icon: Blend },
  { id: 'effects', label: 'Effects', icon: Sparkles },
  { id: 'transitions', label: 'Transitions', icon: ArrowLeftRight },
  { id: 'music', label: 'Music', icon: Music },
];

const KEY = 'clipper.sideTab';

function readTab(): SideTab {
  const saved = localStorage.getItem(KEY);
  return TABS.some((t) => t.id === saved) ? (saved as SideTab) : 'media';
}

const useSideTab = create<{ tab: SideTab }>(() => ({ tab: readTab() }));

export function openSideTab(tab: SideTab): void {
  localStorage.setItem(KEY, tab);
  useSideTab.setState({ tab });
}

/** Width of the rail of icons down the left edge of the library. */
export const RAIL_WIDTH = 68;

/**
 * The library on the left: a rail of icons (media, shorts, layouts, text, graphics, filters, effects, transitions, music) and the
 * chosen one beside it. The Inspector is not one of these: it has its own column on the right.
 */
export function SidePanel() {
  const tab = useSideTab((s) => s.tab);
  const label = TABS.find((t) => t.id === tab)?.label ?? '';

  const rail = (
    <div
      role="tablist"
      aria-label="Library"
      aria-orientation="vertical"
      className="no-scrollbar flex shrink-0 flex-col items-stretch gap-0.5 overflow-y-auto border-r border-border bg-surface-2 p-1"
      style={{ width: RAIL_WIDTH }}
    >
      {TABS.map((t) => {
        const Icon = t.icon;
        const active = tab === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={active}
            title={t.label}
            onClick={() => openSideTab(t.id)}
            className={cn(
              'flex flex-col items-center gap-1 rounded-md px-0.5 py-2 text-[10px] leading-none font-semibold transition-colors',
              active ? 'bg-surface-3 text-text' : 'text-subtle hover:bg-surface-3/60 hover:text-text',
            )}
          >
            <Icon size={18} aria-hidden className={active ? 'text-accent' : undefined} />
            {t.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 bg-surface">
      {rail}
      <div className="grid min-h-0 min-w-0 flex-1">{content(tab, label)}</div>
    </div>
  );
}

function content(tab: SideTab, label: string) {
  switch (tab) {
    case 'media':
      return <MediaPanel title={label} />;
    case 'shorts':
      return (
        <Panel title={label}>
          <ShortsPanel />
        </Panel>
      );
    case 'templates':
      return (
        <Panel title={label}>
          <TemplatesPanel />
        </Panel>
      );
    case 'music':
      return (
        <Panel title={label}>
          <MusicPanel />
        </Panel>
      );
    default:
      return (
        <Panel title={label}>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {tab === 'text' && <TextLibrary />}
            {tab === 'graphics' && <GraphicsLibrary />}
            {tab === 'filters' && <FiltersLibrary />}
            {tab === 'effects' && <EffectsLibrary />}
            {tab === 'transitions' && <TransitionsLibrary />}
          </div>
        </Panel>
      );
  }
}

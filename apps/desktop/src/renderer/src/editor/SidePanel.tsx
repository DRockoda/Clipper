import { cn, Panel } from '@clipper/ui';
import {
  ArrowLeftRight,
  Clapperboard,
  FolderOpen,
  LayoutTemplate,
  Music,
  PanelLeftClose,
  PanelLeftOpen,
  Shapes,
  Sparkles,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { useT } from '../state/i18n';
import { EffectsLibrary, GraphicsLibrary, TextLibrary, TransitionsLibrary } from './LibraryPanel';
import { MediaPanel } from './MediaPanel';
import { MusicPanel } from './MusicPanel';
import { NewShortButton, ShortsPanel } from './ShortsPanel';
import { TemplatesPanel } from './TemplatesPanel';

export type SideTab = 'media' | 'shorts' | 'templates' | 'text' | 'graphics' | 'effects' | 'transitions' | 'music';

const TABS: Array<{ id: SideTab; label: string; icon: LucideIcon }> = [
  { id: 'media', label: 'My library', icon: FolderOpen },
  { id: 'shorts', label: 'Shorts', icon: Clapperboard },
  { id: 'templates', label: 'Layouts', icon: LayoutTemplate },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'graphics', label: 'Graphics', icon: Shapes },
  { id: 'effects', label: 'Effects', icon: Sparkles },
  { id: 'transitions', label: 'Transitions', icon: ArrowLeftRight },
  { id: 'music', label: 'Music', icon: Music },
];

const KEY = 'clipper.sideTab';

function readTab(): SideTab {
  const saved = localStorage.getItem(KEY);
  return TABS.some((t) => t.id === saved) ? (saved as SideTab) : 'media';
}

const OPEN_KEY = 'clipper.libraryOpen';

const useSideTab = create<{ tab: SideTab; open: boolean }>(() => ({ tab: readTab(), open: localStorage.getItem(OPEN_KEY) !== '0' }));

/** Whether the panel beside the rail is showing (the rail itself always is). */
export const useLibraryOpen = (): boolean => useSideTab((s) => s.open);

function setLibraryOpen(open: boolean): void {
  localStorage.setItem(OPEN_KEY, open ? '1' : '0');
  useSideTab.setState({ open });
}

/** Shows a tab of the library, opening the panel if it was collapsed. */
export function openSideTab(tab: SideTab): void {
  localStorage.setItem(KEY, tab);
  useSideTab.setState({ tab });
  setLibraryOpen(true);
}

/** Width of the rail of icons down the left edge of the library. */
export const RAIL_WIDTH = 76;

/**
 * The library on the left: a rail of icons (media, shorts, layouts, text, graphics, effects, transitions, music) and the
 * chosen one beside it, over the whole height of the window. Clicking the tab that is open, or the button at the bottom
 * of the rail, collapses the panel to give the room to the preview and the timeline.
 */
export function SidePanel({ panelWidth }: { panelWidth: number }) {
  const tr = useT();
  const tab = useSideTab((s) => s.tab);
  const open = useSideTab((s) => s.open);
  const label = TABS.find((t) => t.id === tab)?.label ?? '';
  // The panel stays drawn while it slides shut, and goes once the column has closed over it.
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) setDrawn(true);
  useEffect(() => {
    if (open) return;
    const timer = window.setTimeout(() => setDrawn(false), 260);
    return () => window.clearTimeout(timer);
  }, [open]);

  const rail = (
    <div className="relative z-10 flex shrink-0 flex-col border-r border-border bg-surface p-1.5" style={{ width: RAIL_WIDTH }}>
      <div
        role="tablist"
        aria-label="Library"
        aria-orientation="vertical"
        className="no-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto"
      >
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = open && tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              title={active ? `${tr('Close')} ${tr(t.label)}` : tr(t.label)}
              onClick={() => (active ? setLibraryOpen(false) : openSideTab(t.id))}
              className={cn(
                'flex shrink-0 flex-col items-center gap-1 rounded-lg px-0.5 py-2 text-[10px] leading-none font-semibold transition-[color,background-color,transform] active:scale-95',
                active ? 'bg-tab-active text-tab-active-fg' : 'text-subtle hover:bg-surface-3 hover:text-text',
              )}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden />
              <span className="w-full text-center leading-tight break-words">{tr(t.label)}</span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        aria-label={open ? 'Collapse the library' : 'Expand the library'}
        aria-expanded={open}
        title={open ? 'Collapse the library' : 'Expand the library'}
        onClick={() => setLibraryOpen(!open)}
        className="mt-1 grid h-9 shrink-0 place-items-center rounded-lg text-subtle hover:bg-surface-3 hover:text-text"
      >
        {open ? <PanelLeftClose size={18} aria-hidden /> : <PanelLeftOpen size={18} aria-hidden />}
      </button>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 overflow-hidden bg-surface">
      {rail}
      {drawn && (
        // The panel is pinned to the right edge at its full width: as the column opens it slides out from behind the
        // rail, and as the column closes it slides back.
        <div className={cn('relative min-h-0 min-w-0 flex-1 overflow-hidden', !open && 'pointer-events-none')}>
          <div data-library-slide className="absolute inset-y-0 right-0 grid" style={{ width: panelWidth }}>
            <div key={tab} className="grid min-h-0 min-w-0 animate-slide">
              {content(tab, label)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function content(tab: SideTab, label: string) {
  switch (tab) {
    case 'media':
      return <MediaPanel title={label} />;
    case 'shorts':
      return (
        <Panel title={label} actions={<NewShortButton />}>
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
            {tab === 'effects' && <EffectsLibrary />}
            {tab === 'transitions' && <TransitionsLibrary />}
          </div>
        </Panel>
      );
  }
}

import { cn, Panel } from '@clipper/ui';
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { useEditor } from '../state/editor';
import { Inspector } from './Inspector';
import { EffectsLibrary, TextLibrary, TransitionsLibrary } from './LibraryPanel';
import { MediaPanel } from './MediaPanel';
import { MusicPanel } from './MusicPanel';
import { ShortsPanel } from './ShortsPanel';
import { TemplatesPanel } from './TemplatesPanel';

export type SideTab = 'media' | 'shorts' | 'templates' | 'text' | 'effects' | 'transitions' | 'music' | 'inspector';

const TABS: Array<{ id: SideTab; label: string }> = [
  { id: 'media', label: 'Media' },
  { id: 'shorts', label: 'Shorts' },
  { id: 'templates', label: 'Templates' },
  { id: 'text', label: 'Text' },
  { id: 'effects', label: 'Effects' },
  { id: 'transitions', label: 'Transitions' },
  { id: 'music', label: 'Music' },
  { id: 'inspector', label: 'Inspector' },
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

/**
 * The right-hand column: one tabbed panel for what used to be two side panels (the library of
 * media, shorts, text, effects and transitions on the left, the Inspector on the right).
 */
export function SidePanel() {
  const tab = useSideTab((s) => s.tab);
  const hasSelection = useEditor((s) => s.selection.length > 0);
  const selectionKey = useEditor((s) => s.selection.join(','));
  const mode = useEditor((s) => s.mode);
  const lastKey = useRef(selectionKey);

  // Selecting a clip or transition opens the Inspector, so its settings are always one click away.
  useEffect(() => {
    if (selectionKey === lastKey.current) return;
    lastKey.current = selectionKey;
    if (selectionKey && mode === 'timeline') openSideTab('inspector');
  }, [selectionKey, mode]);
  const tabs = (
    <div role="tablist" aria-label="Library" className="no-scrollbar -ml-1 flex min-w-0 gap-0.5 overflow-x-auto normal-case">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => openSideTab(t.id)}
          className={cn(
            'relative h-7 shrink-0 rounded-md px-1 text-[11px] font-semibold tracking-normal',
            tab === t.id ? 'bg-surface-3 text-text' : 'text-subtle hover:text-text',
          )}
        >
          {t.label}
          {t.id === 'inspector' && hasSelection && tab !== 'inspector' && (
            <span className="absolute top-1 right-0.5 size-1.5 rounded-full bg-accent" aria-label="Something is selected" />
          )}
        </button>
      ))}
    </div>
  );

  switch (tab) {
    case 'media':
      return <MediaPanel title={tabs} />;
    case 'shorts':
      return (
        <Panel title={tabs}>
          <ShortsPanel />
        </Panel>
      );
    case 'templates':
      return (
        <Panel title={tabs}>
          <TemplatesPanel />
        </Panel>
      );
    case 'music':
      return (
        <Panel title={tabs}>
          <MusicPanel />
        </Panel>
      );
    case 'inspector':
      return <Inspector title={tabs} />;
    default:
      return (
        <Panel title={tabs}>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {tab === 'text' && <TextLibrary />}
            {tab === 'effects' && <EffectsLibrary />}
            {tab === 'transitions' && <TransitionsLibrary />}
          </div>
        </Panel>
      );
  }
}

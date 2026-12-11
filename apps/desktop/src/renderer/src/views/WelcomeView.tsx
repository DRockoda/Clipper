import { Button, cn, IconButton, Kbd } from '@clipper/ui';
import { FilePlus2, FolderOpen, History, LayoutGrid, List, Scissors, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { RecentProject, RecoverableProject } from '../../../shared/ipc';
import { discardRecovery, newProject, openProject, recoverProject, removeRecent, useEditor } from '../state/editor';

type HomeView = 'grid' | 'list';
const VIEW_KEY = 'clipper.homeView';

/** The colours the tiles of projects without a picture take, by name. */
const TILE_COLORS = ['--clip-video', '--clip-audio', '--clip-card', '--clip-text', '--clip-shape', '--clip-image', '--clip-music'];

const tileColor = (name: string): string => {
  let n = 0;
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return `var(${TILE_COLORS[n % TILE_COLORS.length]})`;
};

/**
 * The home screen, shown when no project is open: start a new one or open a file from the big tiles, recover unsaved work,
 * and reopen a recent project, as tiles or as a list.
 */
export function WelcomeView() {
  const recents = useEditor((s) => s.recents);
  const recoverable = useEditor((s) => s.recoverable);
  const [view, setView] = useState<HomeView>(() => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'));
  const choose = (next: HomeView): void => {
    localStorage.setItem(VIEW_KEY, next);
    setView(next);
  };

  return (
    <div className="h-full overflow-y-auto bg-bg px-8 py-10" data-home>
      <div className="mx-auto w-full max-w-4xl animate-rise">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-full bg-primary text-on-primary">
            <Scissors size={20} strokeWidth={2.5} />
          </div>
          <div>
            <h1 className="text-[34px] leading-10 font-semibold tracking-[-0.03em]">The Clipper</h1>
            <p className="text-sm text-muted">Turn long videos into shorts.</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <StartTile color="var(--clip-video)" icon={<FilePlus2 size={20} />} title="New project" shortcut="Ctrl+N" onClick={newProject}>
            Start from a video, a link or a layout
          </StartTile>
          <StartTile
            color="var(--clip-music)"
            icon={<FolderOpen size={20} />}
            title="Open project…"
            shortcut="Ctrl+O"
            onClick={() => openProject()}
          >
            Carry on from a saved file
          </StartTile>
        </div>

        {recoverable.length > 0 && (
          <section className="mt-8">
            <h2 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-warning">
              <History size={13} /> Unsaved work from last time
            </h2>
            <ul className="max-h-52 divide-y divide-border overflow-y-auto rounded-xl border border-warning/40 bg-surface">
              {recoverable.map((r) => (
                <RecoveryRow key={r.projectId} item={r} />
              ))}
            </ul>
          </section>
        )}

        <section className="mt-10">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold tracking-[-0.01em]">Recent projects</h2>
            {recents.length > 0 && (
              <div role="group" aria-label="Show recent projects as" className="flex gap-0.5 rounded-full bg-surface-3 p-0.5">
                <IconButton label="Grid view" size="sm" active={view === 'grid'} onClick={() => choose('grid')}>
                  <LayoutGrid size={14} />
                </IconButton>
                <IconButton label="List view" size="sm" active={view === 'list'} onClick={() => choose('list')}>
                  <List size={14} />
                </IconButton>
              </div>
            )}
          </div>
          {recents.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border-strong px-3 py-10 text-center text-xs text-subtle">
              Projects you save or open show up here.
            </p>
          ) : view === 'grid' ? (
            <ul className="grid animate-fade grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-4" data-recent-grid>
              {recents.map((r) => (
                <RecentTile key={r.path} item={r} />
              ))}
            </ul>
          ) : (
            <ul className="animate-fade divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface" data-recent-list>
              {recents.map((r) => (
                <RecentRow key={r.path} item={r} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function StartTile({
  color,
  icon,
  title,
  shortcut,
  onClick,
  children,
}: {
  color: string;
  icon: ReactNode;
  title: string;
  shortcut: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={title}
      className="flex flex-col items-start gap-6 rounded-2xl p-5 text-left text-(--clip-ink) transition-transform hover:-translate-y-0.5 active:translate-y-0"
      style={{ background: color }}
    >
      <span className="flex w-full items-center justify-between">
        <span className="grid size-10 place-items-center rounded-full bg-black text-white">{icon}</span>
        <Kbd className="border-black/20 bg-white/60 text-(--clip-ink)">{shortcut}</Kbd>
      </span>
      <span>
        <span className="block text-xl font-semibold tracking-[-0.02em]">{title}</span>
        <span className="block text-xs">{children}</span>
      </span>
    </button>
  );
}

const details = (item: RecentProject): string => (item.missing ? 'File not found' : relativeDate(item.openedAt));

function RemoveButton({ item, className }: { item: RecentProject; className?: string }) {
  return (
    <IconButton label="Remove from list" size="sm" className={className} onClick={() => void removeRecent(item.path)}>
      <X size={13} />
    </IconButton>
  );
}

function RecentTile({ item }: { item: RecentProject }) {
  return (
    <li className="group relative" data-recent={item.name}>
      <button
        type="button"
        disabled={item.missing}
        onClick={() => openProject(item.path)}
        title={item.path}
        className={cn('block w-full text-left', item.missing && 'opacity-50')}
      >
        <span
          className="grid aspect-[3/4] w-full place-items-center overflow-hidden rounded-xl border border-border text-(--clip-ink) transition-[transform,box-shadow] group-hover:-translate-y-0.5 group-hover:shadow-panel"
          style={{ background: item.thumbnail ? 'var(--canvas-bg)' : tileColor(item.name) }}
        >
          {item.thumbnail ? (
            <img src={item.thumbnail} alt="" draggable={false} className="size-full object-contain" />
          ) : (
            <span className="text-5xl font-semibold tracking-[-0.04em]">{item.name.slice(0, 1).toUpperCase()}</span>
          )}
        </span>
        <span className="mt-2 block truncate text-[13px] font-semibold text-text">{item.name}</span>
        <span className="tabular block truncate text-[11px] text-subtle">{details(item)}</span>
      </button>
      <RemoveButton
        item={item}
        className="absolute top-2 right-2 bg-surface text-text opacity-0 shadow-panel group-hover:opacity-100 focus-visible:opacity-100"
      />
    </li>
  );
}

function RecentRow({ item }: { item: RecentProject }) {
  return (
    <li className="group flex items-center gap-2 pr-1.5" data-recent={item.name}>
      <button
        type="button"
        disabled={item.missing}
        onClick={() => openProject(item.path)}
        title={item.path}
        className={cn('flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left', item.missing ? 'opacity-50' : 'hover:bg-surface-2')}
      >
        <span
          className="grid h-11 w-9 shrink-0 place-items-center overflow-hidden rounded-md text-sm font-semibold text-(--clip-ink)"
          style={{ background: item.thumbnail ? 'var(--canvas-bg)' : tileColor(item.name) }}
        >
          {item.thumbnail ? (
            <img src={item.thumbnail} alt="" draggable={false} className="size-full object-cover" />
          ) : (
            item.name.slice(0, 1).toUpperCase()
          )}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium text-text">{item.name}</span>
          <span className="block truncate text-[11px] text-subtle">{item.path}</span>
        </span>
      </button>
      <span className="tabular shrink-0 text-[11px] text-subtle">{details(item)}</span>
      <RemoveButton item={item} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />
    </li>
  );
}

function RecoveryRow({ item }: { item: RecoverableProject }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] text-text">{item.name || 'Untitled project'}</div>
        <div className="truncate text-[11px] text-subtle">
          Autosaved {relativeDate(item.savedAt)}
          {item.filePath ? ` · ${item.filePath}` : ' · never saved'}
        </div>
      </div>
      <Button size="sm" variant="ghost" onClick={() => void discardRecovery(item.projectId)}>
        Discard
      </Button>
      <Button size="sm" variant="primary" onClick={() => void recoverProject(item.projectId)}>
        Recover
      </Button>
    </li>
  );
}

export function relativeDate(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const minutes = Math.round((now - then) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} d ago`;
  return new Date(then).toLocaleDateString();
}

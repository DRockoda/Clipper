import { Button, cn, IconButton, Kbd } from '@clipper/ui';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FilePlus2,
  FolderOpen,
  History,
  LayoutGrid,
  LayoutTemplate,
  Link2,
  List,
  Play,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import type { RecentProject, RecoverableProject } from '../../../shared/ipc';
import { openSideTab } from '../editor/SidePanel';
import {
  deleteRecents,
  discardRecovery,
  importFiles,
  newProject,
  openProject,
  recoverProject,
  removeRecent,
  restoreRecents,
  useEditor,
} from '../state/editor';
import { useApp } from '../store';

type HomeView = 'grid' | 'list';
const VIEW_KEY = 'clipper.homeView';

/** The ways to begin, each a new project that goes straight to its first step. */
const QUICK: Array<{ title: string; text: string; icon: LucideIcon; kind: string; run: () => void }> = [
  {
    title: 'Upload a video',
    text: 'Pick a file from this computer',
    icon: Upload,
    kind: 'video',
    run: () => {
      newProject();
      void importFiles();
    },
  },
  {
    title: 'Paste a link',
    text: 'Bring a video in from the web',
    icon: Link2,
    kind: 'music',
    run: () => {
      newProject();
      useApp.getState().openDialog('link');
    },
  },
  {
    title: 'Pick a layout',
    text: 'Stack speakers or add a frame',
    icon: LayoutTemplate,
    kind: 'card',
    run: () => {
      newProject();
      openSideTab('templates');
    },
  },
];

/** The colours the tiles of projects without a picture take, by name. */
const KINDS = ['video', 'audio', 'card', 'text', 'shape', 'image', 'music'];

const tileStyle = (name: string): CSSProperties => {
  let n = 0;
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  const kind = KINDS[n % KINDS.length];
  return { background: `var(--clip-${kind})`, color: `var(--clip-${kind}-ink)` };
};

const greeting = (hour: number): string => (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening');

/** Cards arrive one after another. */
const stagger = (i: number): CSSProperties => ({ animationDelay: `${Math.min(i, 8) * 40}ms`, animationFillMode: 'backwards' });

/**
 * The home screen, shown when no project is open: a banner to start or open one, shortcuts to the first step, unsaved work
 * to recover, and the recent projects as tiles or as a list, with a search.
 */
export function WelcomeView() {
  const recents = useEditor((s) => s.recents);
  const recoverable = useEditor((s) => s.recoverable);
  const binned = useEditor((s) => s.bin.length);
  const [showBin, setShowBin] = useState(false);
  const [view, setView] = useState<HomeView>(() => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'));
  const [query, setQuery] = useState('');
  const choose = (next: HomeView): void => {
    localStorage.setItem(VIEW_KEY, next);
    setView(next);
  };
  const q = query.trim().toLowerCase();
  const shown = q ? recents.filter((r) => r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q)) : recents;

  return (
    <div className="h-full overflow-y-auto bg-bg px-8 py-8" data-home>
      <div className="mx-auto w-full max-w-5xl">
        <Hero />

        <ul className="mt-4 grid grid-cols-3 gap-4">
          {QUICK.map((item, i) => (
            <li key={item.title} className="animate-rise" style={stagger(i + 1)}>
              <button
                type="button"
                onClick={item.run}
                className="group flex w-full items-center gap-3 rounded-xl border border-border bg-surface p-4 text-left transition-[transform,border-color,box-shadow] hover:-translate-y-0.5 hover:border-accent hover:shadow-panel"
              >
                <span
                  className="grid size-11 shrink-0 place-items-center rounded-lg"
                  style={{ background: `var(--clip-${item.kind})`, color: `var(--clip-${item.kind}-ink)` }}
                >
                  <item.icon size={19} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-text">{item.title}</span>
                  <span className="block truncate text-xs text-subtle">{item.text}</span>
                </span>
                <ArrowRight size={15} aria-hidden className="shrink-0 text-subtle transition-transform group-hover:translate-x-1" />
              </button>
            </li>
          ))}
        </ul>

        {recoverable.length > 0 && <Recovery items={recoverable} />}

        {showBin ? (
          <RecycleBin onBack={() => setShowBin(false)} />
        ) : (
          <section className="mt-7 pb-4">
            <div className="mb-4 flex items-center gap-3">
              <h2 className="text-xl font-semibold tracking-[-0.02em]">Recent projects</h2>
              {recents.length > 0 && (
                <>
                  <span className="tabular rounded-md bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-text">
                    {recents.length}
                  </span>
                  <span className="flex-1" />
                  <label className="flex h-9 w-56 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-xs focus-within:border-accent">
                    <Search size={14} className="shrink-0 text-subtle" aria-hidden />
                    <input
                      aria-label="Search recent projects"
                      placeholder="Search projects"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      className="min-w-0 flex-1 bg-transparent outline-none"
                    />
                  </label>
                  <div
                    role="group"
                    aria-label="Show recent projects as"
                    className="flex gap-0.5 rounded-lg border border-border bg-surface p-0.5"
                  >
                    <IconButton label="Grid view" active={view === 'grid'} onClick={() => choose('grid')}>
                      <LayoutGrid size={15} />
                    </IconButton>
                    <IconButton label="List view" active={view === 'list'} onClick={() => choose('list')}>
                      <List size={15} />
                    </IconButton>
                  </div>
                </>
              )}
              {recents.length === 0 && <span className="flex-1" />}
              <button
                type="button"
                data-open-bin
                aria-label="Recycle bin"
                title="Recycle bin: projects you removed, which you can bring back"
                onClick={() => setShowBin(true)}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-muted hover:border-border-strong hover:text-text"
              >
                <Trash2 size={14} aria-hidden />
                Recycle bin
                {binned > 0 && <span className="tabular rounded-md bg-surface-3 px-1.5 text-[11px] font-semibold text-text">{binned}</span>}
              </button>
            </div>
            {shown.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border-strong px-3 py-12 text-center text-xs text-subtle">
                {recents.length === 0 ? 'Projects you save or open show up here.' : `No project matches “${query.trim()}”.`}
              </p>
            ) : view === 'grid' ? (
              <ul key="grid" className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4" data-recent-grid>
                {shown.map((r, i) => (
                  <RecentTile key={r.path} item={r} index={i} />
                ))}
              </ul>
            ) : (
              <ul
                key="list"
                className="animate-slide divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface"
                data-recent-list
              >
                {shown.map((r) => (
                  <RecentRow key={r.path} item={r} />
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

/** Projects removed from the home screen. They wait here: bring them back, or delete them (their files go to the system recycle bin). */
function RecycleBin({ onBack }: { onBack: () => void }) {
  const bin = useEditor((s) => s.bin);
  const [picked, setPicked] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const inBin = new Set(bin.map((b) => b.path));
  const chosen = picked.filter((p) => inBin.has(p));
  const all = bin.length > 0 && chosen.length === bin.length;
  const toggle = (path: string): void => {
    setAsking(false);
    setPicked((p) => (p.includes(path) ? p.filter((x) => x !== path) : [...p, path]));
  };
  const restore = async (paths: string[]): Promise<void> => {
    setAsking(false);
    setPicked([]);
    await restoreRecents(paths);
  };
  const remove = async (paths: string[]): Promise<void> => {
    setAsking(false);
    setPicked([]);
    await deleteRecents(paths);
  };
  return (
    <section className="mt-7 pb-4" data-recycle-bin>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <IconButton label="Back to recent projects" data-bin-back onClick={onBack}>
          <ArrowLeft size={16} />
        </IconButton>
        <h2 className="text-xl font-semibold tracking-[-0.02em]">Recycle bin</h2>
        <span className="tabular rounded-md bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-text">{bin.length}</span>
        <span className="flex-1" />
        {bin.length > 0 &&
          (asking ? (
            <>
              <span className="text-xs text-muted" data-bin-confirm>
                Delete {chosen.length === 1 ? 'this project' : `${chosen.length} projects`}? The files go to the Windows recycle bin.
              </span>
              <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
                Keep
              </Button>
              <Button size="sm" variant="danger" data-bin-delete-yes onClick={() => void remove(chosen)}>
                Delete
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" data-bin-select-all onClick={() => setPicked(all ? [] : bin.map((b) => b.path))}>
                {all ? 'Clear selection' : 'Select all'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                data-bin-restore
                icon={<RotateCcw size={13} />}
                disabled={chosen.length === 0}
                onClick={() => void restore(chosen)}
              >
                Restore
              </Button>
              <Button
                size="sm"
                variant="danger"
                data-bin-delete
                icon={<Trash2 size={13} />}
                disabled={chosen.length === 0}
                onClick={() => setAsking(true)}
              >
                Delete
              </Button>
            </>
          ))}
      </div>
      {bin.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border-strong px-3 py-12 text-center text-xs text-subtle">
          The recycle bin is empty. A project you remove from the home screen waits here until you delete it.
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface" data-bin-list>
          {bin.map((item) => {
            const on = chosen.includes(item.path);
            return (
              <li key={item.path} className={cn('group flex items-center gap-3 pr-2', on && 'bg-accent-soft')} data-bin-item={item.name}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={`Select ${item.name}`}
                  onClick={() => toggle(item.path)}
                  className="flex min-w-0 flex-1 items-center gap-3.5 px-4 py-3 text-left hover:bg-accent-soft"
                >
                  <span
                    className={cn(
                      'grid size-5 shrink-0 place-items-center rounded-md border',
                      on ? 'border-accent bg-accent text-accent-fg' : 'border-border-strong',
                    )}
                  >
                    {on && <Check size={13} strokeWidth={3} />}
                  </span>
                  <span
                    className="grid h-14 w-11 shrink-0 place-items-center overflow-hidden rounded-md text-base font-semibold"
                    style={tileStyle(item.name)}
                  >
                    {item.thumbnail ? (
                      <img src={item.thumbnail} alt="" draggable={false} className="size-full object-cover" />
                    ) : (
                      item.name.slice(0, 1).toUpperCase()
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-text">{item.name}</span>
                    <span className="block truncate text-[11px] text-subtle">{item.path}</span>
                  </span>
                  <span className="tabular shrink-0 text-xs text-subtle">
                    {item.removedAt ? `Removed ${relativeDate(item.removedAt)}` : ''}
                  </span>
                </button>
                <IconButton label="Restore" size="sm" onClick={() => void restore([item.path])}>
                  <RotateCcw size={13} />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-[11px] text-subtle">
        Removing a project from the home screen never touches its file. Deleting from here sends the file to the Windows recycle bin.
      </p>
    </section>
  );
}

/** The banner across the top: what the app is for, and the two ways in. */
function Hero() {
  return (
    <section className="group relative flex min-h-52 animate-rise items-center overflow-hidden rounded-xl bg-linear-120 from-(--hero-from) to-(--hero-to) px-10 py-6">
      <div className="relative z-10 max-w-md">
        <p className="text-sm font-semibold text-accent-text">{greeting(new Date().getHours())}</p>
        <h1 className="mt-1 text-[32px] leading-[1.15] font-semibold tracking-[-0.03em] text-text">Turn long videos into shorts</h1>
        <p className="mt-2 text-[13px] text-muted">Cut, frame and caption them, all on this computer.</p>
        <div className="mt-5 flex items-center gap-2.5">
          <Button variant="primary" className="h-10 px-4" icon={<FilePlus2 size={16} />} onClick={newProject}>
            New project
            <Kbd className="ml-1 border-black/15 bg-white/50 text-current">Ctrl+N</Kbd>
          </Button>
          <Button className="h-10 px-4" icon={<FolderOpen size={16} />} onClick={() => openProject()}>
            Open project…
            <Kbd className="ml-1">Ctrl+O</Kbd>
          </Button>
        </div>
      </div>
      {/* Three upright "shorts", fanned out; they spread a little under the pointer. Only decoration. */}
      <div aria-hidden className="pointer-events-none absolute top-1/2 right-16 hidden h-44 w-60 -translate-y-1/2 lg:block">
        <Phone kind="music" className="left-0 -rotate-12 group-hover:-translate-x-3 group-hover:-rotate-[15deg]" />
        <Phone kind="card" className="right-0 rotate-12 group-hover:translate-x-3 group-hover:rotate-[15deg]" />
        <Phone kind="video" className="left-1/2 z-10 -translate-x-1/2 group-hover:-translate-y-1.5" play />
      </div>
    </section>
  );
}

function Phone({ kind, className, play = false }: { kind: string; className: string; play?: boolean }) {
  return (
    <span
      className={cn(
        'absolute top-0 flex h-44 w-[104px] flex-col justify-end gap-1.5 rounded-xl border-4 border-white p-2.5 shadow-panel transition-transform duration-300',
        className,
      )}
      style={{ background: `var(--clip-${kind})`, color: `var(--clip-${kind}-ink)` }}
    >
      {play && (
        <span className="absolute top-[38%] left-1/2 grid size-10 -translate-1/2 place-items-center rounded-full bg-white shadow">
          <Play size={16} fill="currentColor" />
        </span>
      )}
      <span className="h-2 w-4/5 rounded-sm bg-current opacity-70" />
      <span className="h-2 w-1/2 rounded-sm bg-current opacity-40" />
    </span>
  );
}

const details = (item: RecentProject): string => (item.missing ? 'File not found' : relativeDate(item.openedAt));

function RemoveButton({ item, className }: { item: RecentProject; className?: string }) {
  return (
    <IconButton label="Move to the recycle bin" size="sm" className={className} onClick={() => void removeRecent(item.path)}>
      <X size={13} />
    </IconButton>
  );
}

function RecentTile({ item, index }: { item: RecentProject; index: number }) {
  return (
    <li
      className="group relative animate-rise overflow-hidden rounded-xl border border-border bg-surface transition-[transform,border-color,box-shadow] hover:-translate-y-1 hover:border-accent hover:shadow-panel"
      style={stagger(index)}
      data-recent={item.name}
    >
      <button
        type="button"
        disabled={item.missing}
        onClick={() => openProject(item.path)}
        title={item.path}
        className={cn('block w-full text-left', item.missing && 'opacity-50')}
      >
        <span className="relative grid aspect-[4/5] w-full place-items-center overflow-hidden p-3" style={tileStyle(item.name)}>
          {item.thumbnail ? (
            <img
              src={item.thumbnail}
              alt=""
              draggable={false}
              className="size-full rounded-lg object-contain drop-shadow-md transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <span className="text-6xl font-semibold tracking-[-0.04em]">{item.name.slice(0, 1).toUpperCase()}</span>
          )}
          {!item.missing && (
            <span className="absolute right-3 bottom-3 grid size-10 translate-y-2 place-items-center rounded-lg bg-primary text-on-primary opacity-0 shadow-panel transition-[opacity,transform] group-hover:translate-y-0 group-hover:opacity-100">
              <Play size={17} fill="currentColor" aria-hidden />
            </span>
          )}
        </span>
        <span className="block px-3 py-2.5">
          <span className="block truncate text-[13px] font-semibold text-text">{item.name}</span>
          <span className="tabular block truncate text-[11px] text-subtle">{details(item)}</span>
        </span>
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
    <li className="group flex items-center gap-3 pr-2" data-recent={item.name}>
      <button
        type="button"
        disabled={item.missing}
        onClick={() => openProject(item.path)}
        title={item.path}
        className={cn('flex min-w-0 flex-1 items-center gap-3.5 px-4 py-3 text-left', item.missing ? 'opacity-50' : 'hover:bg-accent-soft')}
      >
        <span
          className="grid h-14 w-11 shrink-0 place-items-center overflow-hidden rounded-md text-base font-semibold"
          style={tileStyle(item.name)}
        >
          {item.thumbnail ? (
            <img src={item.thumbnail} alt="" draggable={false} className="size-full object-cover" />
          ) : (
            item.name.slice(0, 1).toUpperCase()
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-text">{item.name}</span>
          <span className="block truncate text-[11px] text-subtle">{item.path}</span>
        </span>
        <span className="tabular shrink-0 text-xs text-subtle">{details(item)}</span>
      </button>
      <RemoveButton item={item} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />
    </li>
  );
}

/** Unsaved work from last time: one line for the newest, and the rest when asked for, so it never buries the projects. */
function Recovery({ items }: { items: RecoverableProject[] }) {
  const [all, setAll] = useState(false);
  return (
    <section className="mt-4 overflow-hidden rounded-xl border border-warning/40 bg-surface">
      <h2 className="flex items-center gap-1.5 px-3 pt-2.5 text-xs font-semibold text-warning">
        <History size={13} /> Unsaved work from last time
        <span className="flex-1" />
        {items.length > 1 && (
          <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Show less' : `Show all ${items.length}`}
          </Button>
        )}
      </h2>
      <ul className="max-h-56 divide-y divide-border overflow-y-auto">
        {(all ? items : items.slice(0, 1)).map((r) => (
          <RecoveryRow key={r.projectId} item={r} />
        ))}
      </ul>
    </section>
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

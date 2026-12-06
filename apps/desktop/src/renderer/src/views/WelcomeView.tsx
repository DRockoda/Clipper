import { Button, cn, IconButton, Kbd } from '@clipper/ui';
import { FilePlus2, FolderOpen, History, Scissors, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RecentProject, RecoverableProject } from '../../../shared/ipc';
import { discardRecovery, newProject, openProject, recoverProject, removeRecent, useEditor } from '../state/editor';

/** Shown when no project is open: start a new one, open a file, reopen a recent one or recover unsaved work. */
export function WelcomeView() {
  const recents = useEditor((s) => s.recents);
  const recoverable = useEditor((s) => s.recoverable);

  return (
    <div className="flex h-full items-start justify-center overflow-y-auto bg-bg px-6 py-[10vh]">
      <div className="w-full max-w-xl">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-lg bg-accent text-accent-fg">
            <Scissors size={20} strokeWidth={2.5} />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">The Clipper</h1>
            <p className="text-xs text-muted">Turn long videos into shorts.</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <StartCard icon={<FilePlus2 size={18} />} title="New project" shortcut="Ctrl+N" onClick={newProject} />
          <StartCard icon={<FolderOpen size={18} />} title="Open project…" shortcut="Ctrl+O" onClick={() => openProject()} />
        </div>

        {recoverable.length > 0 && (
          <section className="mt-8">
            <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-warning uppercase">
              <History size={13} /> Unsaved work from last time
            </h2>
            <ul className="divide-y divide-border overflow-hidden rounded-md border border-warning/40 bg-surface">
              {recoverable.map((r) => (
                <RecoveryRow key={r.projectId} item={r} />
              ))}
            </ul>
          </section>
        )}

        <section className="mt-8">
          <h2 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">Recent projects</h2>
          {recents.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-subtle">
              Projects you save or open show up here.
            </p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-md border border-border bg-surface">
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

function StartCard({ icon, title, shortcut, onClick }: { icon: ReactNode; title: string; shortcut: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-3 rounded-lg border border-border bg-surface p-4 text-left transition-colors hover:border-border-strong hover:bg-surface-2"
    >
      <span className="flex size-9 items-center justify-center rounded-md bg-accent-soft text-accent-text">{icon}</span>
      <span className="flex-1 text-[13px] font-medium">{title}</span>
      <Kbd>{shortcut}</Kbd>
    </button>
  );
}

function RecentRow({ item }: { item: RecentProject }) {
  return (
    <li className="group flex items-center gap-2 pr-1">
      <button
        type="button"
        disabled={item.missing}
        onClick={() => openProject(item.path)}
        title={item.path}
        className={cn('flex min-w-0 flex-1 flex-col px-3 py-2 text-left', item.missing ? 'opacity-50' : 'hover:bg-surface-2')}
      >
        <span className="truncate text-[13px] text-text">{item.name}</span>
        <span className="truncate text-[11px] text-subtle">
          {item.missing ? 'File not found · ' : ''}
          {item.path}
        </span>
      </button>
      <span className="tabular shrink-0 text-[11px] text-subtle">{relativeDate(item.openedAt)}</span>
      <IconButton
        label="Remove from list"
        size="sm"
        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
        onClick={() => void removeRecent(item.path)}
      >
        <X size={13} />
      </IconButton>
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

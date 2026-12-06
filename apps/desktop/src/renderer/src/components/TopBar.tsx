import { Badge, Button, cn, IconButton, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Tooltip } from '@clipper/ui';
import { ChevronDown, Download, FlaskConical, Monitor, Moon, Redo2, RefreshCw, Scissors, Share, Sun, Undo2 } from 'lucide-react';
import type { ThemeSource } from '../../../shared/ipc';
import { closeProject, importFiles, isDirty, newProject, openProject, redo, saveProject, undo, useEditor } from '../state/editor';
import { useApp, type View } from '../store';

/** Width reserved on the right for the native minimise/maximise/close buttons. */
const WINDOW_CONTROLS_WIDTH = 138;

const VIEWS: Array<{ id: View; label: string }> = [
  { id: 'editor', label: 'Editor' },
  { id: 'lab', label: 'Lab' },
];

const NEXT_THEME: Record<ThemeSource, ThemeSource> = { dark: 'light', light: 'system', system: 'dark' };
const THEME_LABEL: Record<ThemeSource, string> = { dark: 'Dark theme', light: 'Light theme', system: 'Match Windows theme' };

export function TopBar() {
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);

  return (
    <header className="drag flex h-10 shrink-0 items-center gap-3 border-b border-border bg-surface pl-3">
      <div className="flex items-center gap-2">
        <div className="flex size-6 items-center justify-center rounded-md bg-accent text-accent-fg">
          <Scissors size={14} strokeWidth={2.5} />
        </div>
        <span className="text-[13px] font-semibold tracking-tight">The Clipper</span>
      </div>

      <nav className="no-drag ml-2 flex items-center rounded-md bg-surface-2 p-0.5" aria-label="Views">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => setView(v.id)}
            aria-current={view === v.id ? 'page' : undefined}
            className={cn(
              'flex h-7 items-center gap-1.5 rounded px-3 text-xs font-medium transition-colors',
              view === v.id ? 'bg-surface-3 text-text shadow-sm' : 'text-muted hover:text-text',
            )}
          >
            {v.id === 'lab' && <FlaskConical size={13} />}
            {v.label}
          </button>
        ))}
      </nav>

      {view === 'editor' && <ProjectControls />}

      <div className="flex-1" />

      <div className="no-drag flex items-center gap-1">
        {view === 'editor' && <ExportButton />}
        <UpdateChip />
        <IconButton label={`${THEME_LABEL[theme]} (click to change)`} onClick={() => setTheme(NEXT_THEME[theme])}>
          {theme === 'dark' ? <Moon size={16} /> : theme === 'light' ? <Sun size={16} /> : <Monitor size={16} />}
        </IconButton>
      </div>
      <div style={{ width: WINDOW_CONTROLS_WIDTH }} className="h-full shrink-0" />
    </header>
  );
}

function ProjectControls() {
  const doc = useEditor((s) => s.doc);
  const dirty = useEditor(isDirty);
  const history = useEditor((s) => s.history);
  const recents = useEditor((s) => s.recents);
  const hasDoc = doc !== null;

  return (
    <div className="no-drag flex min-w-0 items-center gap-1">
      <Menu>
        <MenuTrigger asChild>
          <Button size="sm" variant="ghost" className="gap-1 px-2">
            File <ChevronDown size={12} />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem shortcut="Ctrl+N" onSelect={newProject}>
            New project
          </MenuItem>
          <MenuItem shortcut="Ctrl+O" onSelect={() => openProject()}>
            Open project…
          </MenuItem>
          {recents.length > 0 && (
            <>
              <MenuLabel>Recent</MenuLabel>
              {recents.slice(0, 5).map((r) => (
                <MenuItem key={r.path} disabled={r.missing} onSelect={() => openProject(r.path)} title={r.path}>
                  {r.name}
                </MenuItem>
              ))}
            </>
          )}
          <MenuSeparator />
          <MenuItem shortcut="Ctrl+S" disabled={!hasDoc} onSelect={() => void saveProject(false)}>
            Save
          </MenuItem>
          <MenuItem shortcut="Ctrl+Shift+S" disabled={!hasDoc} onSelect={() => void saveProject(true)}>
            Save as…
          </MenuItem>
          <MenuSeparator />
          <MenuItem shortcut="Ctrl+I" disabled={!hasDoc} onSelect={() => void importFiles()}>
            Import media…
          </MenuItem>
          <MenuItem shortcut="Ctrl+E" disabled={!hasDoc} onSelect={() => useApp.getState().openDialog('export')}>
            Export short…
          </MenuItem>
          <MenuSeparator />
          <MenuItem disabled={!hasDoc} onSelect={closeProject}>
            Close project
          </MenuItem>
        </MenuContent>
      </Menu>
      {doc && (
        <>
          <IconButton
            label={history.undoLabel ? `Undo ${history.undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
            size="sm"
            disabled={!history.canUndo}
            onClick={undo}
          >
            <Undo2 size={15} />
          </IconButton>
          <IconButton
            label={history.redoLabel ? `Redo ${history.redoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
            size="sm"
            disabled={!history.canRedo}
            onClick={redo}
          >
            <Redo2 size={15} />
          </IconButton>
          <span className="ml-2 flex min-w-0 items-center gap-1.5 text-xs text-muted" title={doc.path ?? 'Not saved yet'}>
            <span className="truncate">{doc.project.name}</span>
            {dirty && <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-label="Unsaved changes" />}
          </span>
        </>
      )}
    </div>
  );
}

function ExportButton() {
  const hasContent = useEditor((s) => !!s.doc?.project.shorts.some((sh) => sh.tracks.some((t) => t.items.length > 0)));
  const hasDoc = useEditor((s) => s.doc !== null);
  if (!hasDoc) return null;
  return (
    <Button
      size="sm"
      variant="primary"
      icon={<Share size={13} />}
      disabled={!hasContent}
      className="mr-1"
      onClick={() => useApp.getState().openDialog('export')}
    >
      Export
    </Button>
  );
}

function UpdateChip() {
  const status = useApp((s) => s.updater);
  if (!status) return null;
  switch (status.state) {
    case 'downloading':
      return (
        <Badge tone="accent" className="gap-1">
          <RefreshCw size={11} className="animate-spin" />
          Downloading update {status.percent ? `${Math.round(status.percent)}%` : ''}
        </Badge>
      );
    case 'downloaded':
      return (
        <Button size="sm" variant="primary" icon={<Download size={13} />} onClick={() => void window.clipper.updater.install()}>
          Restart to update to {status.version}
        </Button>
      );
    case 'error':
      return (
        <Tooltip content={status.message ?? 'Update check failed'}>
          <Badge tone="warning">Update check failed</Badge>
        </Tooltip>
      );
    case 'disabled':
      return (
        <Tooltip content={status.message ?? 'Automatic updates are off'}>
          <Badge>v{status.currentVersion}</Badge>
        </Tooltip>
      );
    default:
      return <span className="px-2 text-[11px] text-subtle">v{status.currentVersion}</span>;
  }
}

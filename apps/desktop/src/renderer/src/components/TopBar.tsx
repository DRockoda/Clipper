import { Badge, Button, cn, IconButton, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Tooltip } from '@clipper/ui';
import { ChevronDown, Download, FlaskConical, Keyboard, Monitor, Moon, RefreshCw, Scissors, Settings, Share, Sun } from 'lucide-react';
import type { ThemeSource } from '../../../shared/ipc';
import { queueSummary } from '../editor/ExportQueue';
import {
  closeProject,
  errorText,
  importFiles,
  isDirty,
  newProject,
  notify,
  openProject,
  redo,
  saveProject,
  undo,
  useEditor,
} from '../state/editor';
import { useExports } from '../state/exports';
import { applyProfile, openProfileManager, setActiveProfile, useActiveProfile, useProfiles } from '../state/profiles';
import { useApp, type View } from '../store';

/** Width reserved on the right for the native minimise/maximise/close buttons. */
const WINDOW_CONTROLS_WIDTH = 138;

const VIEWS: Array<{ id: View; label: string }> = [
  { id: 'editor', label: 'Editor' },
  { id: 'lab', label: 'Lab' },
];

const NEXT_THEME: Record<ThemeSource, ThemeSource> = { dark: 'light', light: 'system', system: 'dark' };
const THEME_LABEL: Record<ThemeSource, string> = { dark: 'Dark theme', light: 'Light theme', system: 'Match Windows theme' };

const openDialog = (d: 'settings' | 'shortcuts'): void => useApp.getState().openDialog(d);

export function TopBar() {
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);

  return (
    <header className="drag relative flex h-10 shrink-0 items-center gap-2 border-b border-border bg-surface pl-3">
      <div className="flex items-center gap-2">
        <div className="flex size-6 items-center justify-center rounded-md bg-accent text-accent-fg">
          <Scissors size={14} strokeWidth={2.5} />
        </div>
        <span className="text-[13px] font-semibold tracking-tight">The Clipper</span>
      </div>

      <div className="no-drag ml-2 flex min-w-0 items-center gap-0.5">
        {view === 'editor' && <FileAndEditMenus />}
        <ViewMenu />
        <HelpMenu />
      </div>

      <nav className="no-drag ml-1 flex items-center rounded-md bg-surface-2 p-0.5" aria-label="Views">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => setView(v.id)}
            aria-current={view === v.id ? 'page' : undefined}
            className={cn(
              'flex h-6 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors',
              view === v.id ? 'bg-surface-3 text-text shadow-sm' : 'text-muted hover:text-text',
            )}
          >
            {v.id === 'lab' && <FlaskConical size={13} />}
            {v.label}
          </button>
        ))}
      </nav>

      {view === 'editor' && <ProjectTitle />}

      <div className="flex-1" />

      <div className="no-drag flex items-center gap-1">
        {view === 'editor' && <ProfileSwitcher />}
        {view === 'editor' && <ExportButton />}
        <UpdateChip />
        <IconButton label={`${THEME_LABEL[theme]} (click to change)`} onClick={() => setTheme(NEXT_THEME[theme])}>
          {theme === 'dark' ? <Moon size={16} /> : theme === 'light' ? <Sun size={16} /> : <Monitor size={16} />}
        </IconButton>
        <IconButton label="Keyboard shortcuts (?)" onClick={() => openDialog('shortcuts')}>
          <Keyboard size={16} />
        </IconButton>
        <IconButton label="Settings (Ctrl+,)" onClick={() => openDialog('settings')}>
          <Settings size={16} />
        </IconButton>
      </div>
      <div style={{ width: WINDOW_CONTROLS_WIDTH }} className="h-full shrink-0" />
    </header>
  );
}

/** The project's name, centred in the bar, with a dot while there is unsaved work. */
function ProjectTitle() {
  const doc = useEditor((s) => s.doc);
  const dirty = useEditor(isDirty);
  if (!doc) return null;
  return (
    <div
      className="pointer-events-none absolute top-1/2 left-1/2 flex max-w-[28vw] -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 text-xs text-muted"
      title={doc.path ?? 'Not saved yet'}
    >
      <span className="truncate font-medium text-text">{doc.project.name}</span>
      {dirty && <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-label="Unsaved changes" />}
    </div>
  );
}

function MenuButton({ children }: { children: string }) {
  return (
    <MenuTrigger asChild>
      <Button size="sm" variant="ghost" className="px-2">
        {children}
      </Button>
    </MenuTrigger>
  );
}

function FileAndEditMenus() {
  const doc = useEditor((s) => s.doc);
  const history = useEditor((s) => s.history);
  const recents = useEditor((s) => s.recents);
  const hasDoc = doc !== null;

  return (
    <>
      <Menu>
        <MenuButton>File</MenuButton>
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
          <MenuItem shortcut="Ctrl+U" disabled={!hasDoc} onSelect={() => useApp.getState().openDialog('link')}>
            Import from a link…
          </MenuItem>
          <MenuItem shortcut="Ctrl+E" disabled={!hasDoc} onSelect={() => useApp.getState().openDialog('export')}>
            Export…
          </MenuItem>
          <MenuSeparator />
          <MenuItem disabled={!hasDoc} onSelect={closeProject}>
            Close project
          </MenuItem>
        </MenuContent>
      </Menu>
      <Menu>
        <MenuButton>Edit</MenuButton>
        <MenuContent>
          <MenuItem shortcut="Ctrl+Z" disabled={!history.canUndo} onSelect={undo}>
            {history.undoLabel ? `Undo ${history.undoLabel}` : 'Undo'}
          </MenuItem>
          <MenuItem shortcut="Ctrl+Y" disabled={!history.canRedo} onSelect={redo}>
            {history.redoLabel ? `Redo ${history.redoLabel}` : 'Redo'}
          </MenuItem>
          <MenuSeparator />
          <MenuItem shortcut="Ctrl+," onSelect={() => openDialog('settings')}>
            Settings…
          </MenuItem>
        </MenuContent>
      </Menu>
    </>
  );
}

function ViewMenu() {
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  return (
    <Menu>
      <MenuButton>View</MenuButton>
      <MenuContent>
        <MenuLabel>Theme</MenuLabel>
        {(['dark', 'light', 'system'] as const).map((t) => (
          <MenuItem key={t} onSelect={() => setTheme(t)}>
            {THEME_LABEL[t]}
            {theme === t ? '  ✓' : ''}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function HelpMenu() {
  return (
    <Menu>
      <MenuButton>Help</MenuButton>
      <MenuContent>
        <MenuItem shortcut="?" onSelect={() => openDialog('shortcuts')}>
          Keyboard shortcuts
        </MenuItem>
        <MenuItem onSelect={() => void window.clipper.updater.check()}>Check for updates</MenuItem>
        <MenuItem onSelect={() => void window.clipper.app.openLogs()}>Open logs folder</MenuItem>
      </MenuContent>
    </Menu>
  );
}

/** The profile new shorts start from (SPEC §6.11): pick one, edit it, or bring in a friend's file. */
function ProfileSwitcher() {
  const list = useProfiles((s) => s.list);
  const active = useActiveProfile();
  const short = useEditor((s) => (s.doc ? s.doc.project.shorts.find((x) => x.id === s.activeShortId) : undefined));
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button size="sm" variant="ghost" className="max-w-40 gap-1.5 px-2" aria-label={`Profile: ${active?.name ?? 'none'}`}>
          <span
            className="size-2.5 shrink-0 rounded-full border border-border-strong"
            style={{ background: active?.color ?? 'transparent' }}
          />
          <span className="truncate">{active?.name ?? 'No profile'}</span>
          <ChevronDown size={12} className="shrink-0 text-subtle" />
        </Button>
      </MenuTrigger>
      <MenuContent align="end">
        <MenuLabel>Profile</MenuLabel>
        <MenuItem onSelect={() => void setActiveProfile(null)}>No profile{active ? '' : '  ✓'}</MenuItem>
        {list.map((p) => (
          <MenuItem key={p.id} onSelect={() => void setActiveProfile(p.id)}>
            <span className="mr-1.5 inline-block size-2 rounded-full align-middle" style={{ background: p.color }} />
            {p.name}
            {active?.id === p.id ? '  ✓' : ''}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem disabled={!active || !short} onSelect={() => active && void applyProfile(active)}>
          Apply to this short
        </MenuItem>
        <MenuItem disabled={!active} onSelect={() => active && openProfileManager(active.id)}>
          Edit profile…
        </MenuItem>
        <MenuItem onSelect={() => openProfileManager(null)}>Manage profiles…</MenuItem>
        <MenuItem
          onSelect={() =>
            void window.clipper.profiles.importFile().then(
              (p) => {
                if (p) {
                  void setActiveProfile(p.id);
                  notify(`Imported “${p.name}”.`);
                }
              },
              (err: unknown) => notify(errorText(err), 'error'),
            )
          }
        >
          Import profile…
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

function ExportButton() {
  const hasContent = useEditor((s) => !!s.doc?.project.shorts.some((sh) => sh.tracks.some((t) => t.items.length > 0)));
  const hasDoc = useEditor((s) => s.doc !== null);
  const summary = queueSummary(useExports((s) => s.jobs));
  if (!hasDoc) return null;
  return (
    <>
      {summary && (
        <button
          type="button"
          className="no-drag tabular rounded-md px-2 text-[11px] text-muted hover:text-text"
          title="Show the export queue"
          onClick={() => useExports.setState({ collapsed: false })}
        >
          Exporting {summary.done + 1}/{summary.total} · {Math.round(summary.fraction * 100)}%
        </button>
      )}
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
    </>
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

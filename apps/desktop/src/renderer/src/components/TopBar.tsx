import { Badge, Button, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Tooltip } from '@clipper/ui';
import { Check, Download, RefreshCw, Scissors, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { queueSummary } from '../editor/ExportQueue';
import {
  closeProject,
  commitProject,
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
import { setPhonePreview } from '../state/phone-preview';
import { applyProfile, openProfileManager, setActiveProfile, useActiveProfile, useProfiles } from '../state/profiles';
import { useApp } from '../store';

/** Width reserved on the right for the native minimise/maximise/close buttons. */
const WINDOW_CONTROLS_WIDTH = 138;

const openDialog = (d: 'settings' | 'shortcuts' | 'guide' | 'system'): void => useApp.getState().openDialog(d);

export function TopBar() {
  return (
    <header className="drag relative flex h-10 shrink-0 items-center gap-2 border-b border-border bg-surface pl-3">
      <div className="flex items-center gap-2">
        <div className="flex size-6 items-center justify-center rounded-md bg-primary text-on-primary">
          <Scissors size={14} strokeWidth={2.5} />
        </div>
        <span className="font-serif text-[15px] font-medium tracking-[-0.01em]">The Clipper</span>
      </div>

      <div className="no-drag ml-2 flex min-w-0 items-center gap-0.5">
        <FileAndEditMenus />
        <ProfileSwitcher />
        <HelpMenu />
      </div>

      <ProjectTitle />

      <div className="flex-1" />

      <div className="no-drag flex items-center gap-1">
        <PreviewButton />
        <ExportProgress />
        <UpdateChip />
      </div>
      <div style={{ width: WINDOW_CONTROLS_WIDTH }} className="h-full shrink-0" />
    </header>
  );
}

/** Gives the open project a new name (one undo step); an empty name leaves it as it was. */
export function renameProject(name: string): void {
  const next = name.trim().slice(0, 120);
  if (next) commitProject('Rename project', (p) => (p.name === next ? p : { ...p, name: next }));
}

/** The project's name, centred in the bar, with a dot while there is unsaved work. Click it to rename the project. */
function ProjectTitle() {
  const doc = useEditor((s) => s.doc);
  const dirty = useEditor(isDirty);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  if (!doc) return null;
  const finish = (): void => {
    if (!cancelled.current && input.current) renameProject(input.current.value);
    cancelled.current = false;
    setEditing(false);
  };
  return (
    <div
      className="no-drag absolute top-1/2 left-1/2 flex max-w-[34vw] -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 text-xs text-muted"
      title={doc.path ?? 'Not saved yet'}
    >
      {editing ? (
        <>
          <input
            ref={input}
            autoFocus
            aria-label="Project name"
            data-project-name-input
            maxLength={120}
            defaultValue={doc.project.name}
            onBlur={finish}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              else if (e.key === 'Escape') {
                cancelled.current = true;
                (e.target as HTMLInputElement).blur();
              }
            }}
            className="h-7 w-64 max-w-full rounded-md border border-accent bg-surface px-2 text-center text-xs font-medium text-text outline-none"
          />
          <button
            type="button"
            data-project-name-confirm
            aria-label="Save the name"
            title="Save the name (Enter)"
            // Pressing it must not take focus from the box first, or the box would save and close before the click lands.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => input.current?.blur()}
            className="grid size-7 shrink-0 place-items-center rounded-md bg-accent text-accent-fg hover:bg-accent-hover"
          >
            <Check size={14} strokeWidth={2.5} />
          </button>
        </>
      ) : (
        <button
          type="button"
          data-project-name
          title="Rename the project"
          onClick={() => setEditing(true)}
          className="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 hover:bg-surface-3"
        >
          <span className="truncate font-medium text-text">{doc.project.name}</span>
          {dirty && <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-label="Unsaved changes" />}
        </button>
      )}
    </div>
  );
}

function MenuButton({ children, label }: { children: string; label?: string }) {
  return (
    <MenuTrigger asChild>
      <Button size="sm" variant="ghost" className="px-2" aria-label={label}>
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
          <MenuItem disabled={!history.canUndo} onSelect={undo}>
            {history.undoLabel ? `Undo ${history.undoLabel}` : 'Undo'}
          </MenuItem>
          <MenuItem disabled={!history.canRedo} onSelect={redo}>
            {history.redoLabel ? `Redo ${history.redoLabel}` : 'Redo'}
          </MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={() => openDialog('settings')}>Settings…</MenuItem>
        </MenuContent>
      </Menu>
    </>
  );
}

function HelpMenu() {
  const version = useApp((s) => s.updater?.currentVersion);
  return (
    <Menu>
      <MenuButton>Help</MenuButton>
      <MenuContent>
        <MenuLabel>{version ? `The Clipper v${version}` : 'The Clipper'}</MenuLabel>
        <MenuItem onSelect={() => openDialog('guide')}>Product guide</MenuItem>
        <MenuItem shortcut="?" onSelect={() => openDialog('shortcuts')}>
          Keyboard shortcuts
        </MenuItem>
        <MenuItem onSelect={() => void window.clipper.updater.check()}>Check for updates</MenuItem>
        <MenuItem onSelect={() => void window.clipper.app.openLogs()}>Open logs folder</MenuItem>
        <MenuSeparator />
        <MenuItem onSelect={() => openDialog('system')}>System info</MenuItem>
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
        <Button size="sm" variant="ghost" className="px-2" aria-label={`Profile: ${active?.name ?? 'none'}`}>
          Profile
        </Button>
      </MenuTrigger>
      <MenuContent>
        <MenuLabel>{active ? `Profile: ${active.name}` : 'Profile'}</MenuLabel>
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

/** Opens the Preview window: the short on a phone. Drawn like the buttons of the left panel: an outline icon, quiet until used. */
function PreviewButton() {
  const ready = useEditor((s) => !!s.doc?.project.shorts.some((sh) => sh.tracks.some((t) => t.items.length > 0)));
  return (
    <Button
      size="sm"
      variant="ghost"
      className="gap-1.5 px-2 text-muted hover:text-text"
      disabled={!ready}
      aria-label="Preview on a phone"
      title="Preview on a phone"
      icon={<Smartphone size={15} strokeWidth={1.75} />}
      onClick={() => setPhonePreview({ open: true })}
    >
      Preview
    </Button>
  );
}

/** While shorts export, how far along they are (a click opens the queue). Exporting itself is File → Export. */
function ExportProgress() {
  const summary = queueSummary(useExports((s) => s.jobs));
  if (!summary) return null;
  return (
    <button
      type="button"
      className="no-drag tabular rounded-md px-2 text-[11px] text-muted hover:text-text"
      title="Show the export queue"
      onClick={() => useExports.setState({ collapsed: false })}
    >
      Exporting {summary.done + 1}/{summary.total} · {Math.round(summary.fraction * 100)}%
    </button>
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
    default:
      // Nothing to show: the version lives in the Help menu.
      return null;
  }
}

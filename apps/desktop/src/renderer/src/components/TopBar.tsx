import { Badge, Button, cn, IconButton, Tooltip } from '@clipper/ui';
import { Download, FlaskConical, Monitor, Moon, RefreshCw, Scissors, Sun } from 'lucide-react';
import type { ThemeSource } from '../../../shared/ipc';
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

      <div className="flex-1" />

      <div className="no-drag flex items-center gap-1">
        <UpdateChip />
        <IconButton label={`${THEME_LABEL[theme]} (click to change)`} onClick={() => setTheme(NEXT_THEME[theme])}>
          {theme === 'dark' ? <Moon size={16} /> : theme === 'light' ? <Sun size={16} /> : <Monitor size={16} />}
        </IconButton>
      </div>
      <div style={{ width: WINDOW_CONTROLS_WIDTH }} className="h-full shrink-0" />
    </header>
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

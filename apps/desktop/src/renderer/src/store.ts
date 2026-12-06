import { create } from 'zustand';
import type { IngestEvent, IngestSummary, ThemeSource, UpdaterStatus } from '../../shared/ipc';

export type View = 'editor' | 'lab';

export interface MediaEntry {
  key: string;
  name: string;
  status: 'ingesting' | 'ready' | 'error';
  stage: string;
  fraction: number;
  summary?: IngestSummary;
  error?: string;
}

interface AppState {
  theme: ThemeSource;
  /** The theme actually shown (system resolved). */
  resolvedTheme: 'dark' | 'light';
  view: View;
  media: MediaEntry[];
  selectedKey: string | null;
  updater: UpdaterStatus | null;

  setTheme(theme: ThemeSource): void;
  setView(view: View): void;
  select(key: string | null): void;
  importMedia(): Promise<void>;
  removeMedia(key: string): void;
}

const THEME_KEY = 'clipper.theme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function readTheme(): ThemeSource {
  const saved = localStorage.getItem(THEME_KEY);
  return saved === 'dark' || saved === 'light' || saved === 'system' ? saved : 'dark';
}

function resolve(theme: ThemeSource): 'dark' | 'light' {
  if (theme === 'system') return darkQuery.matches ? 'dark' : 'light';
  return theme;
}

function applyTheme(theme: ThemeSource): 'dark' | 'light' {
  const resolved = resolve(theme);
  document.documentElement.dataset.theme = resolved;
  void window.clipper.app.setTheme(theme);
  return resolved;
}

const entryKey = (jobId: string, index: number): string => `${jobId}:${index}`;

export const useApp = create<AppState>((set) => ({
  theme: readTheme(),
  resolvedTheme: resolve(readTheme()),
  view: 'editor',
  media: [],
  selectedKey: null,
  updater: null,

  setTheme(theme) {
    localStorage.setItem(THEME_KEY, theme);
    set({ theme, resolvedTheme: applyTheme(theme) });
  },
  setView(view) {
    set({ view });
  },
  select(key) {
    set({ selectedKey: key });
  },
  async importMedia() {
    const paths = await window.clipper.media.pick();
    if (!paths.length) return;
    const jobId = await window.clipper.media.ingest(paths);
    set((s) => {
      const media = [...s.media];
      paths.forEach((p, index) => {
        const key = entryKey(jobId, index);
        // Events can arrive before the job id does; keep any entry they already created.
        if (!media.some((m) => m.key === key)) {
          media.push({ key, name: p.split(/[\\/]/).pop() ?? p, status: 'ingesting', stage: 'queued', fraction: 0 });
        }
      });
      return { media };
    });
  },
  removeMedia(key) {
    set((s) => ({ media: s.media.filter((m) => m.key !== key), selectedKey: s.selectedKey === key ? null : s.selectedKey }));
  },
}));

function onIngestEvent(e: IngestEvent): void {
  const key = entryKey(e.jobId, e.index);
  useApp.setState((s) => {
    const existing = s.media.find((m) => m.key === key) ?? {
      key,
      name: e.name,
      status: 'ingesting' as const,
      stage: 'queued',
      fraction: 0,
    };
    let next: MediaEntry;
    if (e.type === 'progress') next = { ...existing, stage: e.stage, fraction: e.fraction };
    else if (e.type === 'done') next = { ...existing, status: 'ready', stage: 'done', fraction: 1, summary: e.result };
    else next = { ...existing, status: 'error', error: e.message };
    const has = s.media.some((m) => m.key === key);
    const media = has ? s.media.map((m) => (m.key === key ? next : m)) : [...s.media, next];
    // Auto-select the first playable item.
    const selectedKey = s.selectedKey ?? (next.status === 'ready' && next.summary?.kind === 'video' ? key : null);
    return { media, selectedKey };
  });
}

/** Wires main-process events into the store. Call once at startup. */
export function initStore(): void {
  const { theme } = useApp.getState();
  useApp.setState({ resolvedTheme: applyTheme(theme) });
  darkQuery.addEventListener('change', () => {
    const current = useApp.getState().theme;
    if (current === 'system') useApp.setState({ resolvedTheme: applyTheme(current) });
  });
  window.clipper.media.onIngestEvent(onIngestEvent);
  window.clipper.updater.onStatus((updater) => useApp.setState({ updater }));
  void window.clipper.updater.getStatus().then((updater) => useApp.setState({ updater }));
}

import { create } from 'zustand';
import type { ThemeSource, UpdaterStatus } from '../../shared/ipc';
import { initEditor } from './state/editor';
import { initContent } from './state/content';
import { initExports } from './state/exports';
import { initProfiles } from './state/profiles';
import { initServices } from './state/services';
import { initTemplates } from './state/templates';

export type View = 'editor' | 'lab';
export type AppDialog = 'export' | 'link' | 'settings' | 'shortcuts' | null;

interface AppState {
  theme: ThemeSource;
  /** The theme actually shown (system resolved). */
  resolvedTheme: 'dark' | 'light';
  view: View;
  updater: UpdaterStatus | null;
  dialog: AppDialog;

  setTheme(theme: ThemeSource): void;
  setView(view: View): void;
  openDialog(dialog: AppDialog): void;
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

export const useApp = create<AppState>((set) => ({
  theme: readTheme(),
  resolvedTheme: resolve(readTheme()),
  view: 'editor',
  updater: null,
  dialog: null,

  setTheme(theme) {
    localStorage.setItem(THEME_KEY, theme);
    set({ theme, resolvedTheme: applyTheme(theme) });
  },
  setView(view) {
    set({ view });
  },
  openDialog(dialog) {
    set({ dialog });
  },
}));

/** Wires main-process events into the stores. Call once at startup. */
export function initStore(): void {
  const { theme } = useApp.getState();
  useApp.setState({ resolvedTheme: applyTheme(theme) });
  darkQuery.addEventListener('change', () => {
    const current = useApp.getState().theme;
    if (current === 'system') useApp.setState({ resolvedTheme: applyTheme(current) });
  });
  window.clipper.updater.onStatus((updater) => useApp.setState({ updater }));
  void window.clipper.updater.getStatus().then((updater) => useApp.setState({ updater }));
  initServices();
  void initContent();
  initProfiles();
  initTemplates();
  initExports();
  initEditor();
}

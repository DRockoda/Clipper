/**
 * The keyboard shortcut reference (Settings → Shortcuts and the `?` sheet). Keep it in step with
 * shortcuts.ts, which handles the keys.
 */
export interface ShortcutEntry {
  /** Alternatives, each a list of keys pressed together, e.g. [['Ctrl', 'Y'], ['Ctrl', 'Shift', 'Z']]. */
  keys: string[][];
  label: string;
  /** Set for entries with a single key combination: those can be changed in Settings. */
  id?: string;
}

export interface ShortcutGroup {
  title: string;
  entries: ShortcutEntry[];
}

const k = (...combos: string[]): string[][] => combos.map((c) => c.split('+'));

const RAW_GROUPS: readonly ShortcutGroup[] = [
  {
    title: 'Project',
    entries: [
      { keys: k('Ctrl+N'), label: 'New project' },
      { keys: k('Ctrl+O'), label: 'Open project' },
      { keys: k('Ctrl+S'), label: 'Save' },
      { keys: k('Ctrl+Shift+S'), label: 'Save as' },
      { keys: k('Ctrl+I'), label: 'Import media' },
      { keys: k('Ctrl+U'), label: 'Import from a link' },
      { keys: k('Ctrl+E'), label: 'Export' },
      { keys: k('Ctrl+,'), label: 'Settings' },
      { keys: k('?', 'F1'), label: 'This list of shortcuts' },
    ],
  },
  {
    title: 'Playback',
    entries: [
      { keys: k('Space'), label: 'Play / pause' },
      { keys: k('K'), label: 'Pause' },
      { keys: k('←', '→'), label: 'Previous / next frame' },
      { keys: k('Shift+←', 'Shift+→'), label: 'Back / forward 1 second' },
      { keys: k('↑', '↓'), label: 'Previous / next cut' },
      { keys: k('Home', 'End'), label: 'Start / end' },
    ],
  },
  {
    title: 'Source',
    entries: [
      { keys: k('Shift+1'), label: 'Source mode' },
      { keys: k('Shift+2'), label: 'Timeline mode' },
      { keys: k('I', 'O'), label: 'Mark In / Out' },
      { keys: k('Ctrl+Shift+N'), label: 'Create a short from In–Out' },
      { keys: k(','), label: 'Insert In–Out at the playhead' },
      { keys: k('.'), label: 'Overwrite at the playhead' },
    ],
  },
  {
    title: 'Editing',
    entries: [
      { keys: k('Ctrl+Z'), label: 'Undo' },
      { keys: k('Ctrl+Y', 'Ctrl+Shift+Z'), label: 'Redo' },
      { keys: k('Ctrl+K'), label: 'Split at the playhead' },
      { keys: k('Ctrl+L'), label: 'Link / unlink video and sound' },
      { keys: k('Ctrl+R'), label: 'Speed/Duration of the selected clips' },
      { keys: k('Ctrl+A'), label: 'Select all' },
      { keys: k('Ctrl+C', 'Ctrl+X', 'Ctrl+V'), label: 'Copy, cut, paste' },
      { keys: k('Ctrl+Alt+C'), label: 'Copy a clip’s effects and colour' },
      { keys: k('Ctrl+Alt+V'), label: 'Paste effects and colour onto the selection' },
      { keys: k('Delete'), label: 'Delete' },
      { keys: k('Shift+Delete'), label: 'Ripple delete (close the gap)' },
      { keys: k('Esc'), label: 'Clear the selection' },
    ],
  },
  {
    title: 'Tools',
    entries: [
      { keys: k('V'), label: 'Select' },
      { keys: k('C'), label: 'Razor' },
      { keys: k('B'), label: 'Ripple edit' },
      { keys: k('N'), label: 'Rolling edit' },
      { keys: k('S'), label: 'Snapping on / off' },
    ],
  },
  {
    title: 'Markers and transitions',
    entries: [
      { keys: k('M'), label: 'Add a marker' },
      { keys: k('Shift+M', 'Ctrl+Shift+M'), label: 'Next / previous marker' },
      { keys: k('Ctrl+D'), label: 'Cross dissolve at the playhead' },
      { keys: k('Ctrl+Shift+D'), label: 'Audio cross-fade at the playhead' },
      { keys: k('Shift+D'), label: 'Both' },
    ],
  },
  {
    title: 'Timeline view',
    entries: [
      { keys: k('=', '-'), label: 'Zoom in / out' },
      { keys: k('\\', 'Shift+Z'), label: 'Zoom to fit' },
    ],
  },
];

// Entries with one combination can be remapped (Settings has no way to split "Previous / next frame" in two).
// Ctrl+, is handled by the app shell, not the editor, so it stays put.
const FIXED_LABELS = new Set(['Settings']);
const slug = (label: string): string =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = RAW_GROUPS.map((g) => ({
  ...g,
  entries: g.entries.map((e) => (e.keys.length === 1 && !FIXED_LABELS.has(e.label) ? { ...e, id: slug(e.label) } : e)),
}));

/** Command id → default combination, for the entries that can be changed. */
export const DEFAULT_COMBOS: ReadonlyMap<string, string> = new Map(
  SHORTCUT_GROUPS.flatMap((g) => g.entries.flatMap((e) => (e.id ? [[e.id, e.keys[0]!.join('+')] as [string, string]] : []))),
);

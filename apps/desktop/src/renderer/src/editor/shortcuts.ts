import { adjacentMarker, findItem, snapTargets } from '@clipper/core';
import {
  activeShort,
  addDefaultTransitionsAt,
  addMarkerAt,
  addSourceToShort,
  copyEffects,
  copySelection,
  pasteEffects,
  createShortFromSource,
  cutSelection,
  deleteSelection,
  importFiles,
  mediaAsset,
  newProject,
  openProject,
  paste,
  redo,
  saveProject,
  select,
  selectAll,
  selectMarker,
  setMode,
  setAnchorToPlayhead,
  setSourceRange,
  splitAtTime,
  toggleLinkSelection,
  undo,
  useEditor,
} from '../state/editor';
import { currentTime, pause, seek, shortTime, stepFrames, togglePlay } from '../state/playback';
import { sourceShort } from '../engine/source-short';
import { useApp } from '../store';
import { settings } from '../state/services';
import { isTyping } from './common';
import { buildRemap, remapEvent, type Combo, type Remap } from './shortcut-map';
import { DEFAULT_COMBOS } from './shortcut-list';
import { zoomBy, zoomToFit } from './timeline/Timeline';
import { hasSpeed, openSpeedDialog } from './SpeedDialog';

/** Opens the export dialog (registered by the editor view). */
let openExport: (() => void) | null = null;
export function registerExportShortcut(fn: (() => void) | null): void {
  openExport = fn;
}

/**
 * Global keyboard shortcuts (SPEC §6.3). Premiere-like where it matters: Space, I/O, Ctrl+K, V/C/B/N
 * tools, S for snapping, Ctrl+L to link/unlink, M for markers, Ctrl+D for the default transition.
 */
export function handleShortcut(pressed: KeyboardEvent): void {
  if (isTyping(pressed.target) || pressed.defaultPrevented) return;
  const e = translate(pressed);
  if (!e) return;
  // A dialog is open: it handles its own keys.
  if (document.querySelector('[aria-modal="true"]')) return;
  const s = useEditor.getState();
  if (!s.doc) {
    if (e.ctrlKey && e.code === 'KeyN') act(e, newProject);
    else if (e.ctrlKey && e.code === 'KeyO') act(e, () => openProject());
    return;
  }
  const ctrl = e.ctrlKey || e.metaKey;
  const short = activeShort(s);
  const source = s.mode === 'source' ? mediaAsset(s.selectedMediaId, s) : null;
  const fps = (source ? sourceShort(source) : short)?.canvas.fps ?? { num: 30, den: 1 };
  const inTimeline = s.mode === 'timeline';

  if (ctrl) {
    switch (e.code) {
      case 'KeyZ':
        return act(e, e.shiftKey ? redo : undo);
      case 'KeyY':
        return act(e, redo);
      case 'KeyS':
        return act(e, () => void saveProject(e.shiftKey));
      case 'KeyO':
        return act(e, () => openProject());
      case 'KeyN':
        if (e.shiftKey && s.mode === 'source' && s.selectedMediaId) return act(e, () => createShortFromSource(s.selectedMediaId!));
        return act(e, newProject);
      case 'KeyI':
        return act(e, () => void importFiles());
      case 'KeyU':
        return act(e, () => useApp.getState().openDialog('link'));
      case 'KeyE':
        return act(e, () => openExport?.());
      case 'KeyK':
        if (short) return act(e, () => splitAtTime(shortTime(short.id)));
        return;
      case 'KeyL':
        return act(e, toggleLinkSelection);
      case 'KeyR':
        // Speed/Duration for the selected clips (the same as the right-click menu).
        if (
          inTimeline &&
          short &&
          s.selection.some((id) => {
            const it = findItem(short, id)?.item;
            return !!it && hasSpeed(it);
          })
        )
          return act(e, () => openSpeedDialog(s.selection));
        return;
      case 'KeyA':
        if (inTimeline) return act(e, selectAll);
        return;
      case 'KeyC':
        // Ctrl+Alt+C copies the clip's effects and colour instead of the clip.
        if (inTimeline) return act(e, () => void (e.altKey ? copyEffects() : copySelection()));
        return;
      case 'KeyX':
        if (inTimeline) return act(e, cutSelection);
        return;
      case 'KeyV':
        if (inTimeline && short) return act(e, () => (e.altKey ? pasteEffects() : paste(shortTime(short.id))));
        return;
      case 'KeyD':
        // Ctrl+D: video transition; Ctrl+Shift+D: audio cross-fade.
        if (short) return act(e, () => addDefaultTransitionsAt(shortTime(short.id), e.shiftKey ? ['audio'] : ['video']));
        return;
      case 'KeyM':
        if (e.shiftKey && short) return act(e, () => jumpToMarker(-1));
        return;
    }
    return;
  }

  switch (e.code) {
    case 'Space':
      return act(e, togglePlay);
    case 'KeyK':
      return act(e, pause);
    case 'ArrowLeft':
      return act(e, () => (e.shiftKey ? stepSeconds(-1) : stepFrames(-1, fps)));
    case 'ArrowRight':
      return act(e, () => (e.shiftKey ? stepSeconds(1) : stepFrames(1, fps)));
    case 'ArrowUp':
    case 'ArrowDown':
      if (inTimeline && short) return act(e, () => jumpToEdit(e.code === 'ArrowUp' ? -1 : 1));
      return;
    case 'Home':
      return act(e, () => seek(0));
    case 'End':
      return act(e, () => seek(Number.MAX_SAFE_INTEGER));
    case 'KeyI':
      if (s.mode === 'source' && s.selectedMediaId) return act(e, () => setSourceRange(s.selectedMediaId!, { in: currentTime() }));
      if (s.mode === 'timeline' && short) return act(e, () => setAnchorToPlayhead('in', shortTime(short.id)));
      return;
    case 'KeyO':
      if (s.mode === 'source' && s.selectedMediaId) return act(e, () => setSourceRange(s.selectedMediaId!, { out: currentTime() }));
      if (s.mode === 'timeline' && short) return act(e, () => setAnchorToPlayhead('out', shortTime(short.id)));
      return;
    case 'Comma':
    case 'Period':
      if (s.selectedMediaId && short) {
        // , inserts (pushes later clips), . overwrites, at the timeline playhead.
        const insert = e.code === 'Comma';
        return act(e, () => {
          const prev = useEditor.getState().insertMode;
          useEditor.setState({ insertMode: insert });
          addSourceToShort(s.selectedMediaId!, shortTime(short.id));
          useEditor.setState({ insertMode: prev });
        });
      }
      return;
    case 'Digit1':
      if (e.shiftKey) return act(e, () => setMode('source'));
      return;
    case 'Digit2':
      if (e.shiftKey) return act(e, () => setMode('timeline'));
      return;
    case 'KeyV':
      return act(e, () => useEditor.setState({ tool: 'select' }));
    case 'KeyC':
      return act(e, () => useEditor.setState({ tool: 'razor' }));
    case 'KeyB':
      return act(e, () => useEditor.setState({ tool: 'ripple' }));
    case 'KeyN':
      return act(e, () => useEditor.setState({ tool: 'roll' }));
    case 'KeyM':
      // M adds a marker at the playhead; Shift+M jumps to the next one (Ctrl+Shift+M: previous).
      if (short) return act(e, () => (e.shiftKey ? jumpToMarker(1) : addMarkerAt(shortTime(short.id))));
      return;
    case 'KeyD':
      if (e.shiftKey && short) return act(e, () => addDefaultTransitionsAt(shortTime(short.id), ['video', 'audio']));
      return;
    case 'KeyS':
      return act(e, () => useEditor.setState((st) => ({ snapping: !st.snapping })));
    case 'Delete':
    case 'Backspace':
      if (inTimeline) return act(e, () => deleteSelection(e.shiftKey));
      return;
    case 'Equal':
    case 'NumpadAdd':
      return act(e, () => zoomBy(1.5));
    case 'Minus':
    case 'NumpadSubtract':
      return act(e, () => zoomBy(1 / 1.5));
    case 'Backslash':
      return act(e, zoomToFit);
    case 'KeyZ':
      if (e.shiftKey) return act(e, zoomToFit);
      return;
    case 'Escape':
      if (inTimeline) return act(e, () => (s.selectedMarkerId ? selectMarker(null) : select([])));
      return;
  }
}

let remapCache: { source: Record<string, string>; remap: Remap } | null = null;

/**
 * Keys the user changed in Settings: a key bound to a command is handled as that command's default
 * key, and the default key of a moved command does nothing. Null = ignore this key press.
 */
function translate(e: KeyboardEvent): KeyboardEvent | null {
  const overrides = settings().shortcuts;
  if (Object.keys(overrides).length === 0) return e;
  if (remapCache?.source !== overrides) remapCache = { source: overrides, remap: buildRemap(overrides, DEFAULT_COMBOS) };
  const hit = remapEvent(remapCache.remap, e);
  if (hit === null) return e;
  if (hit === 'ignore') return null;
  return asKey(e, hit.combo);
}

/** The same event, seen as if the default combination had been pressed. */
function asKey(e: KeyboardEvent, c: Combo): KeyboardEvent {
  const over: Record<string, unknown> = { code: c.code, ctrlKey: c.ctrl, metaKey: false, altKey: c.alt, shiftKey: c.shift };
  return new Proxy(e, {
    get(target, prop) {
      if (typeof prop === 'string' && prop in over) return over[prop];
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

function act(e: KeyboardEvent, fn: () => void): void {
  e.preventDefault();
  fn();
}

function stepSeconds(n: number): void {
  pause();
  seek(currentTime() + n * 1e6);
}

/** Moves the playhead to the previous/next marker and selects it. */
function jumpToMarker(direction: -1 | 1): void {
  const short = activeShort();
  if (!short) return;
  const marker = adjacentMarker(short, currentTime(), direction);
  if (!marker) return;
  pause();
  seek(marker.time);
  selectMarker(marker.id);
}

/** Moves the playhead to the previous/next clip edge. */
function jumpToEdit(direction: -1 | 1): void {
  const short = activeShort();
  if (!short) return;
  const now = currentTime();
  const edges = [...new Set(snapTargets(short).map((t) => t.time))].sort((a, b) => a - b);
  const target = direction > 0 ? edges.find((t) => t > now + 1) : [...edges].reverse().find((t) => t < now - 1);
  if (target !== undefined) {
    pause();
    seek(target);
  }
}

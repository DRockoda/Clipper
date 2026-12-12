import {
  type AudioItem,
  addDefaultTransitions,
  addEffect,
  updateEffect,
  addMarker,
  applyEffectStack,
  cleanupKey,
  cleanupSteps,
  isColourTool,
  type CleanupStep,
  applySpeedRamp,
  closeGaps,
  copyItems,
  createId,
  cropToRange,
  freshTracks,
  hasRange,
  placeShort,
  shortDuration,
  shortRange,
  withRange,
  createProject,
  createShort,
  DEFAULT_CANVAS,
  defaultParams,
  effectDef,
  expandLinked,
  findItem,
  findTransition,
  MARKER_COLORS,
  mediaFilePath,
  normalizeTransitions,
  hasLinks,
  History,
  insertClip,
  insertText,
  mapItems,
  newEffect,
  linkItems,
  nextShortName,
  pasteItems,
  removeItems,
  removeMarkers,
  removeTransitions,
  rippleDelete,
  secondsToMicros,
  SHORT_COLORS,
  splitAt,
  graphicItem,
  headlineItem,
  textItemFromPreset,
  unlinkItems,
  updateMarker,
  type Canvas,
  type ClipboardData,
  type EffectStackPreset,
  type GraphicPreset,
  type HeadlinePreset,
  type Marker,
  type MediaAsset,
  type MediaOrigin,
  type Project,
  type Short,
  type TextItem,
  type TextPreset,
  frameDurationMicros,
  type Effect,
} from '@clipper/core';
import { create } from 'zustand';
import type {
  DerivedEvent,
  IngestEvent,
  IngestSummary,
  LinkJob,
  OpenedProject,
  RecentProject,
  RecoverableProject,
} from '../../../shared/ipc';
import { onLinkJobs, settings } from './services';
import { saveThumbnail } from './thumbnails';

/**
 * The document being edited, its undo history, selection, and the runtime state of its media
 * (import progress, decodable files, thumbnails). Changes go through commit*(), which records
 * undo history; drags use begin/preview/endGesture so a whole drag is one undo step.
 */

export interface MediaRuntime {
  status: 'importing' | 'ready' | 'offline' | 'error';
  stage: string;
  fraction: number;
  summary: IngestSummary | null;
  error: string | null;
  /** 0..1 while the seek-friendly copy is being made in the background. */
  seekFraction: number | null;
  /** Cleaned copies of the sound, by the clean-up steps that made them: URL when ready, a fraction while being made. */
  cleaned?: Record<string, CleanedCopy>;
}

export interface CleanedCopy {
  url: string | null;
  fraction: number;
  error?: string;
}

/** A file being imported that isn't in the project yet. */
export interface PendingImport {
  key: string;
  /** The import this file belongs to, and its place in it (what cancelling needs). */
  jobId: string;
  index: number;
  name: string;
  stage: string;
  fraction: number;
  /** How far the whole import of this file has got, 0..1. */
  overall: number;
  /** Cancel was pressed and the import is stopping. */
  cancelling: boolean;
  error: string | null;
}

export interface Doc {
  project: Project;
  path: string | null;
  /** The version last opened or saved; the document is dirty when it differs. */
  saved: Project | null;
}

export type EditorMode = 'source' | 'timeline';
/** Select (V), razor (C), ripple edit (B), rolling edit (N). */
export type TimelineTool = 'select' | 'razor' | 'ripple' | 'roll';

export interface SourceRange {
  in: number | null;
  out: number | null;
}

export interface Notice {
  id: number;
  kind: 'error' | 'info';
  text: string;
}

interface HistoryInfo {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
}

export interface EditorState {
  doc: Doc | null;
  history: HistoryInfo;
  activeShortId: string | null;
  /** Selected items and transitions (by id). */
  selection: string[];
  /** Selected marker on the ruler (selecting clips clears it, and the other way round). */
  selectedMarkerId: string | null;
  media: Record<string, MediaRuntime>;
  pending: PendingImport[];
  selectedMediaId: string | null;
  mode: EditorMode;
  sourceRanges: Record<string, SourceRange>;
  tool: TimelineTool;
  snapping: boolean;
  insertMode: boolean;
  /** Timeline zoom, pixels per second. */
  pxPerSec: number;
  notices: Notice[];
  /** A clip the timeline should scroll into view without selecting it (one just added from the Music tab). */
  revealItemId: string | null;
  recents: RecentProject[];
  /** Projects removed from the home screen, which can still be brought back. */
  bin: RecentProject[];
  recoverable: RecoverableProject[];
  /** Set while the "save changes?" dialog is open. */
  unsavedPrompt: { title: string } | null;
  missingMediaIds: string[];
}

const history = new History<Project>();
let gestureBase: Project | null = null;
let pendingAfterPrompt: (() => void | Promise<void>) | null = null;
let clipboard: ClipboardData | null = null;
/** Effects, colour and blend mode copied from a clip, ready to put on others. */
let effectClipboard: { picture: Effect[] | null; sound: Effect[] | null } = { picture: null, sound: null };
let noticeId = 0;

const historyInfo = (): HistoryInfo => ({
  canUndo: history.canUndo,
  canRedo: history.canRedo,
  undoLabel: history.undoLabel,
  redoLabel: history.redoLabel,
});

export const useEditor = create<EditorState>(() => ({
  doc: null,
  history: historyInfo(),
  activeShortId: null,
  selection: [],
  selectedMarkerId: null,
  media: {},
  pending: [],
  selectedMediaId: null,
  mode: 'timeline',
  sourceRanges: {},
  tool: 'select',
  snapping: true,
  insertMode: false,
  pxPerSec: 40,
  notices: [],
  revealItemId: null,
  recents: [],
  bin: [],
  recoverable: [],
  unsavedPrompt: null,
  missingMediaIds: [],
}));

const get = useEditor.getState;
const set = useEditor.setState;

// ------------------------------------------------------------------ selectors

export const isDirty = (s: EditorState): boolean => !!s.doc && s.doc.project !== s.doc.saved;

export function activeShort(s: EditorState = get()): Short | null {
  const shorts = s.doc?.project.shorts ?? [];
  return shorts.find((x) => x.id === s.activeShortId) ?? shorts[0] ?? null;
}

export function mediaAsset(id: string | null, s: EditorState = get()): MediaAsset | null {
  return (id && s.doc?.project.media.find((m) => m.id === id)) || null;
}

/** Media length for trimming (stills can be stretched indefinitely). */
export function mediaDurationLookup(s: EditorState = get()): (id: string) => number {
  const byId = new Map((s.doc?.project.media ?? []).map((m) => [m.id, m]));
  return (id) => {
    const m = byId.get(id);
    if (!m) return Infinity;
    return m.kind === 'image' ? Infinity : m.durationMicros;
  };
}

export function notify(text: string, kind: Notice['kind'] = 'info'): void {
  const id = ++noticeId;
  set((s) => ({ notices: [...s.notices.slice(-3), { id, kind, text }] }));
  setTimeout(() => dismissNotice(id), kind === 'error' ? 9000 : 4000);
}

export function dismissNotice(id: number): void {
  set((s) => ({ notices: s.notices.filter((n) => n.id !== id) }));
}

// ------------------------------------------------------------------ editing core

/** Applies an undoable change to the project. */
export function commitProject(label: string, fn: (p: Project) => Project, after?: Partial<EditorState>): void {
  const doc = get().doc;
  if (!doc) return;
  const next = fn(doc.project);
  if (next === doc.project) return;
  history.record(doc.project, label);
  set({ doc: { ...doc, project: next }, history: historyInfo(), ...after });
}

/** Applies an undoable change to the active short. Return a selection with the short to select new items. */
export function commitShort(label: string, fn: (s: Short) => Short | { short: Short; select?: string[] }): void {
  const short = activeShort();
  if (!short) return;
  const result = fn(short);
  const next = 'tracks' in result ? result : result.short;
  const select = 'tracks' in result ? undefined : result.select;
  if (next === short) return;
  commitProject(label, (p) => replaceShort(p, next), select ? { selection: select } : undefined);
}

let shortFinisher: ((short: Short) => Short) | null = null;

/** A step every changed short goes through (the templates use it to frame a video that was added to a short with a template on it). */
export function setShortFinisher(fn: (short: Short) => Short): void {
  shortFinisher = fn;
}

/** Puts a changed short into the project. Transitions are re-checked here, so every edit keeps them on valid cuts. */
export function replaceShort(project: Project, short: Short): Project {
  const next = normalizeTransitions(shortFinisher ? shortFinisher(short) : short);
  return { ...project, shorts: project.shorts.map((s) => (s.id === next.id ? next : s)) };
}

/** Starts a drag: changes previewed until endGesture() become one undo step. */
export function beginGesture(): void {
  gestureBase = get().doc?.project ?? null;
}

/** Shows the drag's result. `fn` always receives the project as it was when the drag began. */
export function previewGesture(fn: (base: Project) => Project): void {
  const doc = get().doc;
  if (!doc || !gestureBase) return;
  set({ doc: { ...doc, project: fn(gestureBase) } });
}

export function previewShortGesture(fn: (base: Short) => Short): void {
  const base = gestureBase;
  const id = activeShort()?.id;
  if (!base || !id) return;
  previewGesture((p) => {
    const short = p.shorts.find((s) => s.id === id);
    return short ? replaceShort(p, fn(short)) : p;
  });
}

export function endGesture(label: string): void {
  const doc = get().doc;
  const base = gestureBase;
  gestureBase = null;
  if (!doc || !base || doc.project === base) return;
  history.record(base, label);
  set({ history: historyInfo() });
}

export function cancelGesture(): void {
  const doc = get().doc;
  if (doc && gestureBase) set({ doc: { ...doc, project: gestureBase } });
  gestureBase = null;
}

export function undo(): void {
  const doc = get().doc;
  if (!doc || gestureBase) return;
  const entry = history.undo(doc.project);
  if (!entry) return;
  restore(entry.state);
  notify(`Undid ${entry.label}`);
}

export function redo(): void {
  const doc = get().doc;
  if (!doc || gestureBase) return;
  const entry = history.redo(doc.project);
  if (!entry) return;
  restore(entry.state);
  notify(`Redid ${entry.label}`);
}

function restore(project: Project): void {
  const s = get();
  const active = project.shorts.some((x) => x.id === s.activeShortId) ? s.activeShortId : (project.shorts[0]?.id ?? null);
  const short = project.shorts.find((x) => x.id === active);
  const ids = new Set(short ? short.tracks.flatMap((t) => t.items.map((i) => i.id)) : []);
  set({
    doc: { ...s.doc!, project },
    history: historyInfo(),
    activeShortId: active,
    selection: s.selection.filter((id) => ids.has(id)),
  });
}

// ------------------------------------------------------------------ selection & view

export function select(ids: string[], options: { additive?: boolean; linked?: boolean } = {}): void {
  const short = activeShort();
  if (!short) return;
  const expanded = options.linked === false ? new Set(ids) : expandLinked(short, ids);
  if (options.additive) {
    const current = new Set(get().selection);
    const allIn = [...expanded].every((id) => current.has(id));
    for (const id of expanded) {
      if (allIn) current.delete(id);
      else current.add(id);
    }
    set({ selection: [...current], selectedMarkerId: null });
  } else {
    set({ selection: [...expanded], selectedMarkerId: null });
  }
}

export function selectAll(): void {
  const short = activeShort();
  if (short) set({ selection: short.tracks.flatMap((t) => (t.locked ? [] : t.items.map((i) => i.id))) });
}

export function setMode(mode: EditorMode): void {
  set({ mode });
}

export function selectMedia(id: string | null, openInSource = true): void {
  set({ selectedMediaId: id, ...(openInSource && id ? { mode: 'source' as const } : {}) });
}

export function setSourceRange(mediaId: string, range: Partial<SourceRange>): void {
  set((s) => {
    const current = s.sourceRanges[mediaId] ?? { in: null, out: null };
    let next = { ...current, ...range };
    // Keep In before Out: setting one past the other clears the other.
    if (next.in !== null && next.out !== null && next.in >= next.out) next = 'in' in range ? { ...next, out: null } : { ...next, in: null };
    return { sourceRanges: { ...s.sourceRanges, [mediaId]: next } };
  });
}

export function setActiveShort(id: string): void {
  set({ activeShortId: id, selection: [], selectedMarkerId: null, mode: 'timeline' });
}

// ------------------------------------------------------------------ shorts

export function addShort(canvas?: Canvas): string | null {
  const doc = get().doc;
  if (!doc) return null;
  const base = activeShort()?.canvas ?? DEFAULT_CANVAS;
  const short = createShort(nextShortName(doc.project), canvas ?? base, SHORT_COLORS[doc.project.shorts.length % SHORT_COLORS.length]);
  commitProject('New short', (p) => ({ ...p, shorts: [...p.shorts, short] }), {
    activeShortId: short.id,
    selection: [],
    selectedMarkerId: null,
    mode: 'timeline',
  });
  return short.id;
}

export function duplicateShort(id: string): void {
  const doc = get().doc;
  const src = doc?.project.shorts.find((s) => s.id === id);
  if (!doc || !src) return;
  const copy: Short = {
    ...src,
    id: createId('short'),
    name: `${src.name} copy`,
    tracks: freshTracks(src.tracks),
    markers: src.markers.map((m) => ({ ...m, id: createId('mk') })),
  };
  const at = doc.project.shorts.findIndex((s) => s.id === id);
  commitProject('Duplicate short', (p) => ({ ...p, shorts: [...p.shorts.slice(0, at + 1), copy, ...p.shorts.slice(at + 1)] }), {
    activeShortId: copy.id,
    selection: [],
    selectedMarkerId: null,
    mode: 'timeline',
  });
}

/**
 * "Create short from the selected region": a new short holding what lies between the start and end anchors, effects and
 * all. You stay on the short you were working on, with its anchors where they were.
 */
export function createShortFromRegion(id?: string): void {
  const doc = get().doc;
  const src = id ? doc?.project.shorts.find((s) => s.id === id) : activeShort();
  if (!doc || !src) return;
  if (!hasRange(src)) {
    notify('Drag the amber anchors on the ruler to pick the part you want, then make a short from it.');
    return;
  }
  const cropped = cropToRange(src);
  const name = nextShortName(doc.project);
  const copy: Short = {
    ...cropped,
    id: createId('short'),
    name,
    color: SHORT_COLORS[doc.project.shorts.length % SHORT_COLORS.length]!,
    tracks: freshTracks(cropped.tracks),
    markers: cropped.markers.map((m) => ({ ...m, id: createId('mk') })),
  };
  const at = doc.project.shorts.findIndex((s) => s.id === src.id);
  commitProject('Create short from region', (p) => ({ ...p, shorts: [...p.shorts.slice(0, at + 1), copy, ...p.shorts.slice(at + 1)] }));
  notify(`Made ${name} from the part between the anchors.`);
}

/** In and Out in the editor: the start (or end) anchor moves to the playhead. */
export function setAnchorToPlayhead(which: 'in' | 'out', time: number): void {
  const short = activeShort();
  if (!short) return;
  const total = shortDuration(short);
  if (total < 2) return;
  const r = shortRange(short);
  const t = Math.round(time);
  commitShort(which === 'in' ? 'Move the start anchor' : 'Move the end anchor', (s) =>
    which === 'in' ? withRange(s, t, t >= r.end ? total : r.end) : withRange(s, t <= r.start ? 0 : r.start, t),
  );
}

/** A short dragged onto the timeline: its clips come as they are (the part between its anchors, if it has them) from `at`. */
export function addShortToTimeline(sourceId: string, at: number): void {
  const doc = get().doc;
  const src = doc?.project.shorts.find((s) => s.id === sourceId);
  const target = activeShort();
  if (!doc || !src || !target) return;
  if (src.id === target.id) {
    notify('That is the short you are working on. Open another short, then drag this one onto it.');
    return;
  }
  const part = hasRange(src) ? cropToRange(src) : src;
  if (!part.tracks.some((t) => t.items.length)) {
    notify(`${src.name} is empty.`);
    return;
  }
  commitShort(`Add ${src.name}`, (short) => {
    const r = placeShort(short, part, Math.max(0, at));
    return { short: r.short, select: r.ids };
  });
}

export function deleteShort(id: string): void {
  const doc = get().doc;
  if (!doc || doc.project.shorts.length <= 1) {
    notify('A project keeps at least one short.');
    return;
  }
  const remaining = doc.project.shorts.filter((s) => s.id !== id);
  const active = get().activeShortId === id ? remaining[0]!.id : get().activeShortId;
  commitProject('Delete short', (p) => ({ ...p, shorts: p.shorts.filter((s) => s.id !== id) }), {
    activeShortId: active,
    selection: [],
    selectedMarkerId: null,
  });
}

export function updateShort(id: string, label: string, fn: (s: Short) => Short): void {
  commitProject(label, (p) => {
    const short = p.shorts.find((s) => s.id === id);
    return short ? replaceShort(p, fn(short)) : p;
  });
}

// ------------------------------------------------------------------ source → timeline

/** The marked range of a source clip (the whole clip when nothing is marked). */
export function sourceSelection(mediaId: string): { sourceIn: number; sourceOut: number } | null {
  const s = get();
  const media = mediaAsset(mediaId, s);
  if (!media) return null;
  const range = s.sourceRanges[mediaId] ?? { in: null, out: null };
  const length = media.kind === 'image' ? secondsToMicros(5) : media.durationMicros;
  const sourceIn = Math.max(0, range.in ?? 0);
  const sourceOut = Math.min(length, range.out ?? length);
  return sourceOut > sourceIn ? { sourceIn, sourceOut } : null;
}

/** "Create short from selection": a new short holding the marked range. */
export function createShortFromSource(mediaId: string): void {
  const doc = get().doc;
  const media = mediaAsset(mediaId);
  const range = sourceSelection(mediaId);
  if (!doc || !media || !range) return;
  const current = activeShort();
  // An untouched empty short (like the one a new project starts with) is filled instead of left behind.
  const reuse = current && current.tracks.every((t) => t.items.length === 0) ? current : null;
  const base = current?.canvas ?? DEFAULT_CANVAS;
  const empty = reuse ?? createShort(nextShortName(doc.project), base, SHORT_COLORS[doc.project.shorts.length % SHORT_COLORS.length]);
  const { short, ids } = insertClip(empty, { media, ...range, at: 0 });
  const shorts = (p: Project): Short[] => (reuse ? p.shorts.map((s) => (s.id === reuse.id ? short : s)) : [...p.shorts, short]);
  commitProject('Create short from selection', (p) => ({ ...p, shorts: shorts(p) }), {
    activeShortId: short.id,
    selection: ids,
    mode: 'timeline',
  });
}

/** "Add to current short": places the marked range at the timeline playhead. */
export function addSourceToShort(mediaId: string, at: number): void {
  const media = mediaAsset(mediaId);
  const range = sourceSelection(mediaId);
  if (!media || !range) return;
  if (!activeShort()) {
    createShortFromSource(mediaId);
    return;
  }
  const mode = get().insertMode ? 'insert' : 'overwrite';
  commitShort('Add to short', (short) => {
    const r = insertClip(short, { media, ...range, at, mode });
    return { short: r.short, select: r.ids };
  });
}

// ------------------------------------------------------------------ timeline commands

export function splitAtTime(time: number): void {
  const sel = get().selection;
  commitShort('Split', (short) => {
    const r = splitAt(short, time, sel.length ? expandLinked(short, sel) : undefined);
    return { short: r.short, select: sel.length ? r.rightIds : undefined };
  });
}

export function deleteSelection(ripple: boolean): void {
  const { selection: sel, selectedMarkerId } = get();
  if (selectedMarkerId) {
    commitShort('Delete marker', (short) => removeMarkers(short, [selectedMarkerId]));
    set({ selectedMarkerId: null });
    return;
  }
  if (!sel.length) return;
  commitShort(ripple ? 'Ripple delete' : 'Delete', (short) => {
    const transitions = sel.filter((id) => findTransition(short, id));
    const items = sel.filter((id) => !transitions.includes(id));
    let next = removeTransitions(short, transitions);
    if (items.length) next = ripple ? rippleDelete(next, items) : removeItems(next, items);
    return { short: next, select: [] };
  });
}

// ------------------------------------------------------------------ library: text, effects, transitions

/** The item with its centre moved to where it was dropped on the frame (fractions of the frame), when it was dropped on one. */
function placedAt<T extends TextItem>(item: T, at?: { x?: number; y?: number }): T {
  if (at?.x === undefined || at.y === undefined) return item;
  const clamp = (v: number): number => Math.min(1, Math.max(0, Math.round(v * 1000) / 1000));
  return { ...item, transform: { ...item.transform, x: clamp(at.x), y: clamp(at.y) } };
}

/** Adds a text item from a library preset at `time`, on a free track above the picture, and selects it. */
export function addTextFromPreset(
  preset: Pick<TextPreset, 'content' | 'style' | 'animation' | 'placement' | 'rotation' | 'duration'>,
  time: number,
  at?: { x?: number; y?: number },
): void {
  setMode('timeline');
  commitShort('Add text', (s) => {
    const r = insertText(s, placedAt(textItemFromPreset(preset, { start: time, canvas: s.canvas }), at));
    return { short: r.short, select: [r.id] };
  });
}

/** Puts a headline (up to three lines in their own sizes) on the timeline at `time`. */
export function addHeadline(preset: HeadlinePreset, time: number, at?: { x?: number; y?: number }): void {
  setMode('timeline');
  commitShort('Add headline', (s) => {
    const r = insertText(s, placedAt(headlineItem(preset, { start: time, canvas: s.canvas }), at));
    return { short: r.short, select: [r.id] };
  });
}

/** Puts a graphic (a follow card, a review, a number that counts up) on the timeline at `time`. */
export function addGraphic(preset: GraphicPreset, time: number, at?: { x?: number; y?: number }): void {
  setMode('timeline');
  commitShort('Add graphic', (s) => {
    const r = insertText(s, placedAt(graphicItem(preset, { start: time, canvas: s.canvas }), at));
    return { short: r.short, select: [r.id] };
  });
}

/** Selected clips an effect can go on (video and text, not sound). */
function selectedVisualIds(type: string | null): Set<string> {
  const short = activeShort();
  const sel = new Set(get().selection);
  const def = type ? effectDef(type) : null;
  const out = new Set<string>();
  if (!short) return out;
  for (const t of short.tracks)
    for (const i of t.items)
      if (sel.has(i.id) && i.type !== 'audio' && !t.locked && (!def || def.appliesTo.includes(i.type))) out.add(i.id);
  return out;
}

/**
 * The picture clips an effect goes on: the one dropped on, or those picked, or else the footage under the playhead (the lowest
 * video track that has a clip there).
 */
function pictureTargets(type: string | null, at: number, itemId?: string): Set<string> {
  if (itemId) return new Set([itemId]);
  const picked = selectedVisualIds(type);
  if (picked.size) return picked;
  const under = activeShort()
    ?.tracks.filter((t) => t.kind === 'video' && !t.locked && !t.hidden)
    .flatMap((t) => t.items.filter((i) => i.type === 'video' && at >= i.start && at < i.start + i.duration))[0];
  return new Set(under ? [under.id] : []);
}

/**
 * Puts a colour filter on the picture clips picked (or the one dropped on, or the footage at `at`), in place of the filter they
 * had.
 */
export function applyLook(look: string, at: number, itemId?: string): void {
  const short = activeShort();
  if (!short) return;
  const ids = pictureTargets('filter', at, itemId);
  if (!ids.size) {
    notify('Put a video on the timeline first, then pick a filter.');
    return;
  }
  const def = effectDef('filter')!;
  commitShort('Add filter', (s) =>
    mapItems(s, (i) => {
      if (!ids.has(i.id) || i.type !== 'video') return i;
      const had = i.effects.find((e) => e.type === 'filter');
      if (!had) return addEffect(i, newEffect('filter', { ...defaultParams(def.params), preset: look }));
      return {
        ...i,
        effects: i.effects.map((e) => (e.id === had.id ? { ...e, enabled: true, params: { ...e.params, preset: look } } : e)),
      };
    }),
  );
}

/**
 * The sound clips a sound effect goes on: the one dropped on, or those picked (a picked picture brings its own sound), or else
 * the sound at `at`.
 */
function soundTargets(at: number, itemId?: string): Set<string> {
  const short = activeShort();
  if (!short) return new Set();
  const picked = new Set(itemId ? [itemId] : get().selection);
  const open = short.tracks.filter((t) => !t.locked);
  const all = open.flatMap((t) => t.items);
  const linked = new Set(all.flatMap((i) => (picked.has(i.id) && i.linkGroupId ? [i.linkGroupId] : [])));
  let sound = all.filter((i) => i.type === 'audio' && (picked.has(i.id) || (!!i.linkGroupId && linked.has(i.linkGroupId))));
  if (!sound.length && !itemId) {
    const under = open
      .filter((t) => t.kind === 'audio' && !t.muted)
      .flatMap((t) => t.items.filter((i) => at >= i.start && at < i.start + i.duration));
    sound = under.slice(0, 1);
  }
  return new Set(sound.map((i) => i.id));
}

function changeSound(label: string, at: number, itemId: string | undefined, change: (item: AudioItem) => AudioItem): void {
  const ids = soundTargets(at, itemId);
  if (!ids.size) {
    notify('Put a clip with sound on the timeline first.');
    return;
  }
  commitShort(label, (s) => mapItems(s, (i) => (ids.has(i.id) && i.type === 'audio' ? change(i) : i)));
}

/** The advanced tools have controls of their own: the clip they go on is selected, so those are in front of you. */
function selectForControls(type: string, ids: Set<string>): void {
  if (effectDef(type)?.category !== 'advanced' || get().selection.some((id) => ids.has(id))) return;
  set({ selection: [...ids] });
}

/** Adds a sound effect (echo, robot voice…). */
export function addSoundEffect(type: string, at: number, itemId?: string): void {
  const ids = soundTargets(at, itemId);
  changeSound(`Add ${effectDef(type)?.name ?? 'sound effect'}`, at, itemId, (i) => addEffect(i, newEffect(type)));
  selectForControls(type, ids);
}

/** Puts a tone filter on the sound, in place of the one it had. */
export function applySoundFilter(preset: string, at: number, itemId?: string): void {
  changeSound('Add sound filter', at, itemId, (i) => {
    const had = i.effects.find((e) => e.type === 'audio-filter');
    if (!had) return addEffect(i, newEffect('audio-filter', { preset }));
    return updateEffect(i, had.id, (e) => ({ ...e, enabled: true, params: { ...e.params, preset } }));
  });
}

/** Adds an effect to one clip (dropped on it), to every selected picture clip, or else to the footage at `at`. */
export function addEffectTo(type: string, at: number, itemId?: string): void {
  const ids = pictureTargets(type, at, itemId);
  if (!ids.size) {
    notify('Put a video on the timeline first, then pick an effect.');
    return;
  }
  const def = effectDef(type);
  commitShort(`Add ${def?.name ?? 'effect'}`, (s) =>
    mapItems(s, (i) =>
      ids.has(i.id) && i.type !== 'audio' && (!def || def.appliesTo.includes(i.type))
        ? addEffect(i, newEffect(type, def ? defaultParams(def.params) : {}))
        : i,
    ),
  );
  selectForControls(type, ids);
}

export function applyEffectPresetTo(preset: EffectStackPreset, at: number, itemId?: string): void {
  const ids = pictureTargets(null, at, itemId);
  if (!ids.size) {
    notify('Put a video on the timeline first, then pick a preset.');
    return;
  }
  commitShort(`Apply ${preset.name}`, (s) =>
    mapItems(s, (i) => (ids.has(i.id) && i.type !== 'audio' ? applyEffectStack(i, preset.effects, true) : i)),
  );
}

/** True when Paste effects has something to put down. */
export function hasCopiedEffects(): boolean {
  return !!(effectClipboard.picture || effectClipboard.sound);
}

/** Remembers the effects, colour and blend mode of the selected clip (and its sound's effects). */
export function copyEffects(itemId?: string): void {
  const short = activeShort();
  if (!short) return;
  const ids = new Set(itemId ? [itemId] : get().selection);
  const items = short.tracks.flatMap((t) => t.items).filter((i) => ids.has(i.id));
  const picture = items.find((i) => i.type !== 'audio' && i.effects.length) ?? items.find((i) => i.type !== 'audio');
  const sound = items.find((i) => i.type === 'audio' && i.effects.length);
  if (!picture?.effects.length && !sound) {
    notify('That clip has no effects or colour changes to copy.');
    return;
  }
  effectClipboard = { picture: picture?.effects.length ? picture.effects : null, sound: sound ? sound.effects : null };
  notify('Effects copied. Select other clips and paste them.');
}

/** Gives the selected clips the copied effects in place of their own. */
export function pasteEffects(itemId?: string): void {
  const short = activeShort();
  if (!short) return;
  if (!hasCopiedEffects()) {
    notify('Copy the effects of a clip first.');
    return;
  }
  const ids = new Set(itemId ? [itemId] : get().selection);
  if (!ids.size) {
    notify('Select the clips to paste the effects onto.');
    return;
  }
  commitShort('Paste effects', (s) =>
    mapItems(s, (i) => {
      if (!ids.has(i.id)) return i;
      const stack = i.type === 'audio' ? effectClipboard.sound : effectClipboard.picture;
      if (!stack) return i;
      return applyEffectStack(
        i,
        stack.filter((e) => effectDef(e.type)?.appliesTo.includes(i.type) ?? true),
      );
    }),
  );
}

/** Every other picture clip gets this clip's effects, colour and blend mode. */
export function applyEffectsToAll(itemId: string): void {
  const short = activeShort();
  const from = short && findItem(short, itemId)?.item;
  if (!from || from.type === 'audio') return;
  commitShort('Effects on every clip', (s) =>
    mapItems(s, (i) => (i.id !== itemId && i.type === from.type ? applyEffectStack(i, from.effects) : i)),
  );
  notify('Every clip has these effects now.');
}

/** Every other video clip gets this clip's colour effects (or loses its own, when this one has none). */
export function applyGradeToAll(itemId: string): void {
  const short = activeShort();
  const from = short && findItem(short, itemId)?.item;
  if (!from || from.type !== 'video') return;
  const colour = from.effects.filter((e) => isColourTool(e.type));
  commitShort('Colour on every clip', (s) =>
    mapItems(s, (i) => {
      if (i.id === itemId || i.type !== 'video') return i;
      const rest = i.effects.filter((e) => !isColourTool(e.type));
      return { ...i, effects: [...colour.map((e) => ({ ...newEffect(e.type), enabled: e.enabled, params: { ...e.params } })), ...rest] };
    }),
  );
  notify(colour.length ? 'Every clip has this colour now.' : 'Colour changes removed from every clip.');
}

/** Cuts a clip into pieces and gives each its speed from the ramp. */
export function applySpeedRampTo(itemId: string, rampId: string): void {
  const short = activeShort();
  if (!short) return;
  const result = applySpeedRamp(short, itemId, rampId, frameDurationMicros(short.canvas.fps));
  if (result.short === short) {
    notify('That clip is too short for a speed ramp. Use one at least a second or two long.');
    return;
  }
  commitShort('Speed ramp', () => ({ short: result.short, select: result.ids }));
}

// ------------------------------------------------------------------ markers and transitions

/** Adds a marker at `time` (M), cycling colours, and selects it. An existing marker there is selected instead. */
export function addMarkerAt(time: number): void {
  const short = activeShort();
  if (!short) return;
  const existing = short.markers.find((m) => m.time === time);
  if (existing) {
    set({ selectedMarkerId: existing.id, selection: [] });
    return;
  }
  const color = MARKER_COLORS[short.markers.length % MARKER_COLORS.length]!;
  let id = '';
  commitShort('Add marker', (s) => {
    const r = addMarker(s, time, { color });
    id = r.id;
    return r.short;
  });
  if (id) set({ selectedMarkerId: id, selection: [] });
}

export function selectMarker(id: string | null): void {
  set({ selectedMarkerId: id, selection: id ? [] : get().selection });
}

export function editMarker(id: string, label: string, patch: Partial<Omit<Marker, 'id'>>): void {
  commitShort(label, (s) => updateMarker(s, id, patch));
}

/**
 * Ctrl+D (video), Ctrl+Shift+D (audio), Shift+D (both): the default transition at the cut nearest
 * the playhead, on the tracks of the selected clips (all tracks when nothing is selected).
 */
export function addDefaultTransitionsAt(time: number, kinds: Array<'video' | 'audio'>): void {
  const short = activeShort();
  if (!short) return;
  const sel = new Set(get().selection);
  const selectedTracks = new Set(short.tracks.flatMap((t, i) => (t.items.some((it) => sel.has(it.id)) ? [i] : [])));
  const indexes = short.tracks.flatMap((t, i) => (kinds.includes(t.kind) && (!selectedTracks.size || selectedTracks.has(i)) ? [i] : []));
  let added: string[] = [];
  commitShort('Add transition', (s) => {
    const r = addDefaultTransitions(s, time, indexes, 2_000_000);
    added = r.ids;
    return r.short;
  });
  if (!added.length) notify('No cut near the playhead to put a transition on.');
}

export function toggleLinkSelection(): void {
  const sel = get().selection;
  if (sel.length === 0) return;
  const short = activeShort();
  if (!short) return;
  if (hasLinks(short, sel)) commitShort('Unlink', (s) => unlinkItems(s, sel));
  else if (sel.length > 1) commitShort('Link', (s) => linkItems(s, sel));
}

/** True when something has been copied that Paste can put on the timeline. */
export function hasClipboard(): boolean {
  return clipboard !== null;
}

export function copySelection(): boolean {
  const short = activeShort();
  const sel = get().selection;
  if (!short || !sel.length) return false;
  clipboard = copyItems(short, sel);
  return !!clipboard;
}

export function cutSelection(): void {
  if (copySelection()) deleteSelection(false);
}

export function paste(at: number): void {
  const data = clipboard;
  if (!data) return;
  commitShort('Paste', (short) => {
    const r = pasteItems(short, data, at);
    return { short: r.short, select: r.ids };
  });
}

export function closeAllGaps(): void {
  commitShort('Close gaps', (short) => closeGaps(short));
}

export function itemExists(id: string): boolean {
  const short = activeShort();
  return !!short && !!findItem(short, id);
}

// ------------------------------------------------------------------ project files

function setDoc(opened: { project: Project; path: string | null; saved: Project | null }, missing: string[] = []): void {
  history.clear();
  gestureBase = null;
  const media: Record<string, MediaRuntime> = {};
  for (const m of opened.project.media) {
    media[m.id] = {
      status: missing.includes(m.id) ? 'offline' : 'importing',
      stage: 'queued',
      fraction: 0,
      summary: null,
      error: missing.includes(m.id) ? 'File not found' : null,
      seekFraction: null,
    };
  }
  set({
    doc: opened,
    history: historyInfo(),
    activeShortId: opened.project.shorts[0]?.id ?? null,
    selection: [],
    selectedMarkerId: null,
    media,
    pending: [],
    selectedMediaId: null,
    mode: 'timeline',
    sourceRanges: {},
    missingMediaIds: missing,
  });
  // Re-import present media (cached results come back in milliseconds).
  const present = opened.project.media.flatMap((m) => {
    const path = mediaFilePath(m.origin);
    return path && !missing.includes(m.id) ? [{ type: 'existing' as const, mediaId: m.id, path }] : [];
  });
  if (present.length) void startIngest(present);
}

/** Runs `action` now, or after the user saves/discards unsaved changes. */
export function guardUnsaved(title: string, action: () => void | Promise<void>): void {
  if (!isDirty(get())) {
    void action();
    return;
  }
  pendingAfterPrompt = action;
  set({ unsavedPrompt: { title } });
}

export async function resolveUnsavedPrompt(choice: 'save' | 'discard' | 'cancel'): Promise<void> {
  const action = pendingAfterPrompt;
  if (choice === 'cancel') {
    pendingAfterPrompt = null;
    set({ unsavedPrompt: null });
    return;
  }
  if (choice === 'save') {
    const saved = await saveProject(false);
    if (!saved) return; // save dialog cancelled: keep the prompt open
  } else {
    const doc = get().doc;
    if (doc) await window.clipper.project.discard(doc.project.id);
  }
  pendingAfterPrompt = null;
  set({ unsavedPrompt: null });
  await action?.();
}

export function newProject(): void {
  guardUnsaved('Start a new project?', () => {
    const project = createProject('Untitled project');
    setDoc({ project, path: null, saved: project });
  });
}

/** Back to the welcome screen. */
export function closeProject(): void {
  guardUnsaved('Close this project?', () => {
    const { doc, media } = get();
    // The home screen shows how the project looked when it was left.
    if (doc?.path) {
      void saveThumbnail(doc.saved ?? doc.project, doc.path, media).then((made) => {
        if (made) void refreshRecents();
      });
    }
    history.clear();
    gestureBase = null;
    set({
      doc: null,
      history: historyInfo(),
      activeShortId: null,
      selection: [],
      selectedMarkerId: null,
      media: {},
      pending: [],
      selectedMediaId: null,
      sourceRanges: {},
      missingMediaIds: [],
    });
    void refreshRecents();
  });
}

export function openProject(path?: string): void {
  guardUnsaved('Open another project?', async () => {
    try {
      const opened = await window.clipper.project.open(path);
      if (opened) applyOpened(opened);
    } catch (err) {
      notify(errorText(err), 'error');
      void refreshRecents();
    }
  });
}

function applyOpened(opened: OpenedProject): void {
  setDoc({ project: opened.project, path: opened.path, saved: opened.recovered ? null : opened.project }, opened.missingMediaIds);
  if (opened.missingMediaIds.length) {
    notify(`${opened.missingMediaIds.length} media file(s) couldn't be found. Relink them from My library.`, 'error');
  }
  void refreshRecents();
}

export async function saveProject(saveAs: boolean): Promise<boolean> {
  const doc = get().doc;
  if (!doc) return false;
  try {
    const project = { ...doc.project, updatedAt: new Date().toISOString() };
    const result = await window.clipper.project.save({ project, path: doc.path, saveAs });
    if (!result) return false;
    const current = get().doc;
    if (!current) return false;
    // Edits made while the file was being written stay unsaved.
    const unchanged = current.project === doc.project;
    const savedProject = { ...project, name: result.name };
    set({
      doc: {
        project: unchanged ? savedProject : { ...current.project, name: result.name },
        path: result.path,
        saved: savedProject,
      },
    });
    notify(`Saved ${result.name}`);
    void refreshRecents();
    void saveThumbnail(savedProject, result.path, get().media);
    return true;
  } catch (err) {
    notify(`Couldn't save: ${errorText(err)}`, 'error');
    return false;
  }
}

export async function refreshRecents(): Promise<void> {
  const all = await window.clipper.project.recent();
  set({ recents: all.filter((r) => !r.removedAt), bin: all.filter((r) => r.removedAt) });
}

export async function restoreRecents(paths: string[]): Promise<void> {
  await window.clipper.project.restoreRecent(paths);
  await refreshRecents();
}

export async function deleteRecents(paths: string[]): Promise<void> {
  await window.clipper.project.deleteRecent(paths);
  await refreshRecents();
}

export async function removeRecent(path: string): Promise<void> {
  await window.clipper.project.removeRecent(path);
  await refreshRecents();
}

export async function recoverProject(projectId: string): Promise<void> {
  try {
    applyOpened(await window.clipper.project.recover(projectId));
    set((s) => ({ recoverable: s.recoverable.filter((r) => r.projectId !== projectId) }));
    notify('Recovered unsaved changes. Save to keep them.');
  } catch (err) {
    notify(`Couldn't recover: ${errorText(err)}`, 'error');
  }
}

export async function discardRecovery(projectId: string): Promise<void> {
  await window.clipper.project.discard(projectId);
  set((s) => ({ recoverable: s.recoverable.filter((r) => r.projectId !== projectId) }));
}

// ------------------------------------------------------------------ media import

type JobEntry = { type: 'new'; key: string; path: string; link?: LinkJob } | { type: 'existing'; mediaId: string; path: string };

const jobs = new Map<string, JobEntry[]>();
/** Which files of each job have reported a result (done, failed or cancelled); a job is forgotten once all have. */
const finishedInJob = new Map<string, Set<number>>();
/** Events that arrived before ingest() returned their job id. */
const earlyEvents = new Map<string, IngestEvent[]>();

export async function importFiles(paths?: string[]): Promise<void> {
  if (!get().doc) return;
  const picked = paths ?? (await window.clipper.media.pick());
  if (!picked.length) return;
  await startIngest(picked.map((path) => ({ type: 'new', key: '', path })));
}

const normPath = (p: string): string => p.replaceAll('\\', '/').toLowerCase();
const samePath = (a: string, b: string): boolean => normPath(a) === normPath(b);

/** Files that turned out to be copies of media already in a project (same fingerprint): path → that media's id. */
const pathAliases = new Map<string, string>();

/** The project's asset for a file on disk, if it was imported. */
export function assetForPath(path: string, s: EditorState = get()): MediaAsset | null {
  const media = s.doc?.project.media ?? [];
  const alias = pathAliases.get(normPath(path));
  return (
    media.find((m) => {
      const file = mediaFilePath(m.origin);
      return !!file && samePath(file, path);
    }) ??
    media.find((m) => m.id === alias) ??
    null
  );
}

/**
 * Imports files and resolves once they are in the project (or failed). Files already imported are
 * reused. Used for a profile's logo, intro, outro and music, which must be project media before
 * they can go on the timeline.
 */
export async function importPaths(paths: string[]): Promise<MediaAsset[]> {
  if (!get().doc) return [];
  const missing = paths.filter((p) => !assetForPath(p));
  if (missing.length) {
    await startIngest(missing.map((path) => ({ type: 'new', key: '', path })));
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let unsub: () => void = () => undefined;
      const finish = (): void => {
        if (timer) clearTimeout(timer);
        unsub();
        resolve();
      };
      const check = (): void => {
        if (missing.every((p) => assetForPath(p))) return finish();
        // Nothing left importing but a file is still missing: it failed. Give a last update a moment to land.
        if (!get().pending.length) setTimeout(() => finish(), 150);
      };
      unsub = useEditor.subscribe(check);
      timer = setTimeout(finish, 180_000);
      check();
    });
  }
  return paths.flatMap((p) => {
    const a = assetForPath(p);
    return a ? [a] : [];
  });
}

/** Adds a ready-made short (from a template) to the project and opens it. */
export function addBuiltShort(short: Short, label: string): void {
  commitProject(label, (p) => ({ ...p, shorts: [...p.shorts, short] }), {
    activeShortId: short.id,
    selection: [],
    selectedMarkerId: null,
    mode: 'timeline',
  });
}

/** Finished link downloads already added to a project this session. */
const importedDownloads = new Set<string>();

/** Adds a finished link download to the open project, with its link, section, chapters and heatmap. */
export async function importDownloaded(job: LinkJob): Promise<void> {
  if (!get().doc || !job.path || job.state !== 'done') return;
  importedDownloads.add(job.id);
  await startIngest([{ type: 'new', key: '', path: job.path, link: job }]);
}

export function isDownloadImported(jobId: string): boolean {
  return importedDownloads.has(jobId);
}

export async function relinkMedia(mediaId: string): Promise<void> {
  const media = mediaAsset(mediaId);
  if (!media) return;
  const [path] = await window.clipper.media.pick();
  if (!path) return;
  commitProject('Relink media', (p) => ({
    ...p,
    // A downloaded link keeps its link details; only the file moves.
    media: p.media.map((m) =>
      m.id === mediaId ? { ...m, origin: m.origin.type === 'url' ? { ...m.origin, path, relPath: undefined } : { type: 'file', path } } : m,
    ),
  }));
  set((s) => ({ missingMediaIds: s.missingMediaIds.filter((id) => id !== mediaId) }));
  updateRuntime(mediaId, { status: 'importing', stage: 'queued', fraction: 0, error: null });
  await startIngest([{ type: 'existing', mediaId, path }]);
}

async function startIngest(entries: JobEntry[]): Promise<void> {
  let jobId: string;
  try {
    jobId = await window.clipper.media.ingest(entries.map((e) => e.path));
  } catch (err) {
    notify(`Import failed: ${errorText(err)}`, 'error');
    for (const e of entries) if (e.type === 'existing') updateRuntime(e.mediaId, { status: 'error', error: errorText(err) });
    return;
  }
  const keyed = entries.map((e, i) => (e.type === 'new' ? { ...e, key: `${jobId}:${i}` } : e));
  jobs.set(jobId, keyed);
  const newOnes = keyed.filter((e): e is Extract<JobEntry, { type: 'new' }> => e.type === 'new');
  if (newOnes.length) {
    set((s) => ({
      pending: [
        ...s.pending,
        ...newOnes.map((e) => ({
          key: e.key,
          jobId,
          index: Number(e.key.split(':')[1]),
          name: baseName(e.path),
          stage: 'queued',
          fraction: 0,
          overall: 0,
          cancelling: false,
          error: null,
        })),
      ],
    }));
  }
  for (const e of earlyEvents.get(jobId) ?? []) onIngestEvent(e);
  earlyEvents.delete(jobId);
}

function onIngestEvent(e: IngestEvent): void {
  const entries = jobs.get(e.jobId);
  if (!entries) {
    earlyEvents.set(e.jobId, [...(earlyEvents.get(e.jobId) ?? []), e]);
    return;
  }
  const entry = entries[e.index];
  if (!entry) return;
  if (entry.type === 'existing') {
    if (e.type === 'progress') updateRuntime(entry.mediaId, { stage: e.stage, fraction: e.fraction });
    else if (e.type === 'error') updateRuntime(entry.mediaId, { status: 'error', error: e.message });
    else if (e.type === 'cancelled') updateRuntime(entry.mediaId, { status: 'error', error: 'Import cancelled' });
    else {
      const asset = mediaAsset(entry.mediaId);
      if (asset && asset.fingerprint !== e.result.fingerprint) notify(`${asset.name} changed on disk since it was added.`);
      updateRuntime(entry.mediaId, readyRuntime(e.result));
    }
  } else if (e.type === 'progress') {
    set((s) => ({
      pending: s.pending.map((p) =>
        p.key === entry.key ? { ...p, stage: e.stage, fraction: e.fraction, overall: Math.max(p.overall, e.overall) } : p,
      ),
    }));
  } else if (e.type === 'cancelled') {
    set((s) => ({ pending: s.pending.filter((p) => p.key !== entry.key) }));
    notify(`Cancelled importing ${baseName(entry.path)}.`);
  } else if (e.type === 'error') {
    set((s) => ({ pending: s.pending.map((p) => (p.key === entry.key ? { ...p, error: e.message } : p)) }));
  } else {
    set((s) => ({ pending: s.pending.filter((p) => p.key !== entry.key) }));
    addImportedMedia(e.result, entry.path, entry.link);
  }
  if (e.type !== 'progress') {
    const finished = finishedInJob.get(e.jobId) ?? new Set<number>();
    finished.add(e.index);
    finishedInJob.set(e.jobId, finished);
    if (finished.size >= entries.length) {
      jobs.delete(e.jobId);
      finishedInJob.delete(e.jobId);
    }
  }
}

/** Where an imported file came from: a local file, or a link download with its details. */
function originFor(path: string, link?: LinkJob): MediaOrigin {
  if (!link) return { type: 'file', path };
  return {
    type: 'url',
    url: link.url,
    site: link.site,
    path,
    title: link.title,
    ...(link.section ? { section: link.section } : {}),
    ...(link.meta.uploader ? { uploader: link.meta.uploader } : {}),
    ...(link.meta.chapters.length ? { chapters: link.meta.chapters.slice(0, 500) } : {}),
    ...(link.meta.heatmap.length
      ? { heatmap: link.meta.heatmap.slice(0, 2000).map((h) => ({ ...h, value: Math.min(1, Math.max(0, h.value)) })) }
      : {}),
  };
}

function addImportedMedia(summary: IngestSummary, path: string, link?: LinkJob): void {
  const doc = get().doc;
  if (!doc) return;
  if (summary.kind === 'unsupported') {
    notify(`${baseName(path)} has no audio or video the editor can use.`, 'error');
    return;
  }
  const existing = doc.project.media.find((m) => m.fingerprint === summary.fingerprint);
  if (existing) {
    pathAliases.set(normPath(path), existing.id);
    updateRuntime(existing.id, readyRuntime(summary));
    if (!get().selectedMediaId) selectMedia(existing.id);
    return;
  }
  const asset: MediaAsset = {
    id: createId('media'),
    kind: summary.kind,
    name: link ? link.title : baseName(path),
    origin: originFor(path, link),
    fingerprint: summary.fingerprint,
    durationMicros: summary.kind === 'image' ? 0 : secondsToMicros(summary.durationSec ?? 0),
    width: summary.width ?? 0,
    height: summary.height ?? 0,
    ...(summary.fps ? { fps: summary.fps } : {}),
    hasVideo: summary.hasVideo,
    hasAudio: summary.hasAudio,
  };
  set((s) => ({ media: { ...s.media, [asset.id]: readyRuntime(summary) } }));
  commitProject('Import media', (p) => ({ ...p, media: [...p.media, asset] }));
  if (!get().selectedMediaId) selectMedia(asset.id);
}

function readyRuntime(summary: IngestSummary): MediaRuntime {
  return { status: 'ready', stage: 'done', fraction: 1, summary, error: null, seekFraction: summary.seekPending ? 0 : null };
}

function updateRuntime(mediaId: string, patch: Partial<MediaRuntime>): void {
  set((s) => {
    const current = s.media[mediaId] ?? {
      status: 'importing',
      stage: 'queued',
      fraction: 0,
      summary: null,
      error: null,
      seekFraction: null,
    };
    return { media: { ...s.media, [mediaId]: { ...current, ...patch } } };
  });
}

/**
 * Stops importing a file (or, with no key, every file still being imported). The row shows "Cancelling…" until the
 * main process has stopped the work and deleted what it had made, which takes a moment for a big conversion.
 */
export function cancelImport(key?: string): void {
  const targets = get().pending.filter((p) => !p.error && !p.cancelling && (key === undefined || p.key === key));
  if (!targets.length) return;
  const keys = new Set(targets.map((p) => p.key));
  set((s) => ({ pending: s.pending.map((p) => (keys.has(p.key) ? { ...p, cancelling: true } : p)) }));
  // One request per file, so cancelling a file does not touch the others of its import.
  for (const p of targets) void window.clipper.media.cancelIngest(p.jobId, p.index).catch(() => undefined);
}

export function dismissPending(key: string): void {
  set((s) => ({ pending: s.pending.filter((p) => p.key !== key) }));
}

/** Removes media from the project (and every clip that uses it). */
export function removeMedia(mediaId: string): void {
  commitProject(
    'Remove media',
    (p) => ({
      ...p,
      media: p.media.filter((m) => m.id !== mediaId),
      // Clips of removed media go too, even on locked tracks (they'd have nothing to show).
      shorts: p.shorts.map((s) =>
        s.tracks.some((t) => t.items.some((i) => i.type !== 'text' && i.mediaId === mediaId))
          ? { ...s, tracks: s.tracks.map((t) => ({ ...t, items: t.items.filter((i) => i.type === 'text' || i.mediaId !== mediaId) })) }
          : s,
      ),
    }),
    { selectedMediaId: get().selectedMediaId === mediaId ? null : get().selectedMediaId, selection: [] },
  );
}

function onDerivedEvent(e: DerivedEvent): void {
  const s = get();
  const id = s.doc?.project.media.find((m) => m.fingerprint === e.fingerprint)?.id;
  const rt = id ? s.media[id] : undefined;
  if (!id || !rt) return;
  switch (e.type) {
    case 'seek-progress':
      updateRuntime(id, { seekFraction: e.fraction });
      break;
    case 'seek-ready':
      if (rt.summary) updateRuntime(id, { seekFraction: null, summary: { ...rt.summary, seek: e.seek, seekPending: false } });
      break;
    case 'seek-error':
      updateRuntime(id, { seekFraction: null, summary: rt.summary ? { ...rt.summary, seekPending: false } : null });
      break;
    case 'clean-progress':
      setCleaned(id, e.key, { url: null, fraction: e.fraction });
      break;
    case 'clean-ready':
      setCleaned(id, e.key, { url: e.audio.url, fraction: 1 });
      break;
    case 'clean-error':
      setCleaned(id, e.key, { url: null, fraction: 0, error: e.message });
      notify(`Cleaning the sound of ${mediaAsset(id)?.name ?? 'a file'} failed: ${e.message}`, 'error');
      break;
  }
}

// ------------------------------------------------------------------ audio clean-up

function setCleaned(mediaId: string, key: string, copy: CleanedCopy): void {
  const rt = get().media[mediaId];
  if (rt) updateRuntime(mediaId, { cleaned: { ...rt.cleaned, [key]: copy } });
}

/**
 * Asks main for the cleaned copies the project's audio clips use and don't have yet (after a clean-up effect is added, or
 * when a project opens). Until a copy is ready the clip plays its original sound.
 */
function requestCleanedCopies(): void {
  const s = get();
  if (!s.doc) return;
  const wanted = new Map<string, { mediaId: string; steps: CleanupStep[] }>();
  for (const short of s.doc.project.shorts)
    for (const track of short.tracks)
      for (const item of track.items) {
        if (item.type !== 'audio') continue;
        const steps = cleanupSteps(item.effects);
        if (steps.length) wanted.set(`${item.mediaId}|${cleanupKey(steps)}`, { mediaId: item.mediaId, steps });
      }
  for (const { mediaId, steps } of wanted.values()) {
    const key = cleanupKey(steps);
    const rt = get().media[mediaId];
    if (rt?.status !== 'ready' || !rt.summary?.hasAudio || rt.cleaned?.[key]) continue;
    setCleaned(mediaId, key, { url: null, fraction: 0 });
    window.clipper.media.cleanAudio(rt.summary.fingerprint, steps).catch((err: unknown) => {
      setCleaned(mediaId, key, { url: null, fraction: 0, error: errorText(err) });
    });
  }
}

/** Media whose cleaned copy a short still waits for (export holds until these are ready). */
export function pendingCleanup(short: Short, media: EditorState['media'] = get().media): Array<{ mediaId: string; fraction: number }> {
  const out = new Map<string, number>();
  for (const track of short.tracks)
    for (const item of track.items) {
      if (item.type !== 'audio') continue;
      const copy = media[item.mediaId]?.cleaned?.[cleanupKey(cleanupSteps(item.effects))];
      if (copy && !copy.url && !copy.error) out.set(item.mediaId, copy.fraction);
    }
  return [...out].map(([mediaId, fraction]) => ({ mediaId, fraction }));
}

// ------------------------------------------------------------------ startup wiring

const AUTOSAVE_MS = 30_000;

export function initEditor(): void {
  window.clipper.media.onIngestEvent(onIngestEvent);
  window.clipper.media.onDerivedEvent(onDerivedEvent);
  useEditor.subscribe((s, prev) => {
    if (s.doc?.project !== prev.doc?.project || s.media !== prev.media) requestCleanedCopies();
  });
  window.clipper.project.onCloseRequest(() => {
    guardUnsaved('Close The Clipper?', () => window.clipper.project.confirmClose());
  });

  // Window title + close guard follow the document.
  let last = '';
  useEditor.subscribe((s) => {
    const state = s.doc ? { projectId: s.doc.project.id, name: s.doc.project.name, dirty: isDirty(s) } : null;
    const key = JSON.stringify(state);
    if (key === last) return;
    last = key;
    void window.clipper.project.setState(state);
  });

  // Autosave unsaved work (every 30 s unless changed in Settings).
  let lastAutosaved: Project | null = null;
  const autosave = (): void => {
    const s = get();
    if (s.doc && isDirty(s) && s.doc.project !== lastAutosaved && !gestureBase) {
      lastAutosaved = s.doc.project;
      window.clipper.project.autosave(s.doc.project, s.doc.path).catch((err: unknown) => console.warn('autosave failed', err));
    }
    setTimeout(autosave, (settings().autosaveSeconds || AUTOSAVE_MS / 1000) * 1000);
  };
  setTimeout(autosave, AUTOSAVE_MS);

  // A link download that just finished goes straight into the open project.
  onLinkJobs((jobs, previous) => {
    for (const job of jobs) {
      const before = previous.find((p) => p.id === job.id);
      if (job.state === 'done' && before && before.state !== 'done' && !importedDownloads.has(job.id)) void importDownloaded(job);
    }
  });

  void refreshRecents();
  void window.clipper.project.recoverable().then((recoverable) => set({ recoverable }));
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** An error as plain text, without the prefix Electron adds to errors from main. */
export function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  // Electron prefixes errors thrown in main handlers.
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

import {
  closeGaps,
  copyItems,
  createId,
  createProject,
  createShort,
  DEFAULT_CANVAS,
  expandLinked,
  findItem,
  hasLinks,
  History,
  insertClip,
  linkItems,
  nextShortName,
  pasteItems,
  removeItems,
  rippleDelete,
  secondsToMicros,
  SHORT_COLORS,
  splitAt,
  unlinkItems,
  type Canvas,
  type ClipboardData,
  type MediaAsset,
  type Project,
  type Short,
} from '@clipper/core';
import { create } from 'zustand';
import type { DerivedEvent, IngestEvent, IngestSummary, OpenedProject, RecentProject, RecoverableProject } from '../../../shared/ipc';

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
}

/** A file being imported that isn't in the project yet. */
export interface PendingImport {
  key: string;
  name: string;
  stage: string;
  fraction: number;
  error: string | null;
}

export interface Doc {
  project: Project;
  path: string | null;
  /** The version last opened or saved; the document is dirty when it differs. */
  saved: Project | null;
}

export type EditorMode = 'source' | 'timeline';
export type TimelineTool = 'select' | 'razor';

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
  selection: string[];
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
  recents: RecentProject[];
  recoverable: RecoverableProject[];
  /** Set while the "save changes?" dialog is open. */
  unsavedPrompt: { title: string } | null;
  missingMediaIds: string[];
}

const history = new History<Project>();
let gestureBase: Project | null = null;
let pendingAfterPrompt: (() => void | Promise<void>) | null = null;
let clipboard: ClipboardData | null = null;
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
  recents: [],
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

export function replaceShort(project: Project, short: Short): Project {
  return { ...project, shorts: project.shorts.map((s) => (s.id === short.id ? short : s)) };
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
    set({ selection: [...current] });
  } else {
    set({ selection: [...expanded] });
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
  set({ activeShortId: id, selection: [], mode: 'timeline' });
}

// ------------------------------------------------------------------ shorts

export function addShort(canvas?: Canvas): string | null {
  const doc = get().doc;
  if (!doc) return null;
  const base = activeShort()?.canvas ?? DEFAULT_CANVAS;
  const short = createShort(nextShortName(doc.project), canvas ?? base, SHORT_COLORS[doc.project.shorts.length % SHORT_COLORS.length]);
  commitProject('New short', (p) => ({ ...p, shorts: [...p.shorts, short] }), { activeShortId: short.id, selection: [], mode: 'timeline' });
  return short.id;
}

export function duplicateShort(id: string): void {
  const doc = get().doc;
  const src = doc?.project.shorts.find((s) => s.id === id);
  if (!doc || !src) return;
  const links = new Map<string, string>();
  const copy: Short = {
    ...src,
    id: createId('short'),
    name: `${src.name} copy`,
    tracks: src.tracks.map((t) => ({
      ...t,
      id: createId('trk'),
      items: t.items.map((i) => {
        let link: string | undefined;
        if (i.linkGroupId) {
          link = links.get(i.linkGroupId) ?? createId('link');
          links.set(i.linkGroupId, link);
        }
        return { ...i, id: createId('item'), linkGroupId: link };
      }),
    })),
    markers: src.markers.map((m) => ({ ...m, id: createId('mk') })),
  };
  const at = doc.project.shorts.findIndex((s) => s.id === id);
  commitProject('Duplicate short', (p) => ({ ...p, shorts: [...p.shorts.slice(0, at + 1), copy, ...p.shorts.slice(at + 1)] }), {
    activeShortId: copy.id,
    selection: [],
    mode: 'timeline',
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
  commitProject('Delete short', (p) => ({ ...p, shorts: p.shorts.filter((s) => s.id !== id) }), { activeShortId: active, selection: [] });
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
  const sel = get().selection;
  if (!sel.length) return;
  commitShort(ripple ? 'Ripple delete' : 'Delete', (short) => ({
    short: ripple ? rippleDelete(short, sel) : removeItems(short, sel),
    select: [],
  }));
}

export function toggleLinkSelection(): void {
  const sel = get().selection;
  if (sel.length === 0) return;
  const short = activeShort();
  if (!short) return;
  if (hasLinks(short, sel)) commitShort('Unlink', (s) => unlinkItems(s, sel));
  else if (sel.length > 1) commitShort('Link', (s) => linkItems(s, sel));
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
    media,
    pending: [],
    selectedMediaId: null,
    mode: 'timeline',
    sourceRanges: {},
    missingMediaIds: missing,
  });
  // Re-import present media (cached results come back in milliseconds).
  const present = opened.project.media.filter(
    (m): m is MediaAsset & { origin: { type: 'file'; path: string } } => m.origin.type === 'file' && !missing.includes(m.id),
  );
  if (present.length) void startIngest(present.map((m) => ({ type: 'existing', mediaId: m.id, path: m.origin.path })));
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
    history.clear();
    gestureBase = null;
    set({
      doc: null,
      history: historyInfo(),
      activeShortId: null,
      selection: [],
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
    notify(`${opened.missingMediaIds.length} media file(s) couldn't be found. Relink them from the Media panel.`, 'error');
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
    return true;
  } catch (err) {
    notify(`Couldn't save: ${errorText(err)}`, 'error');
    return false;
  }
}

export async function refreshRecents(): Promise<void> {
  set({ recents: await window.clipper.project.recent() });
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

type JobEntry = { type: 'new'; key: string; path: string } | { type: 'existing'; mediaId: string; path: string };

const jobs = new Map<string, JobEntry[]>();
/** Events that arrived before ingest() returned their job id. */
const earlyEvents = new Map<string, IngestEvent[]>();

export async function importFiles(paths?: string[]): Promise<void> {
  if (!get().doc) return;
  const picked = paths ?? (await window.clipper.media.pick());
  if (!picked.length) return;
  await startIngest(picked.map((path) => ({ type: 'new', key: '', path })));
}

export async function relinkMedia(mediaId: string): Promise<void> {
  const media = mediaAsset(mediaId);
  if (!media) return;
  const [path] = await window.clipper.media.pick();
  if (!path) return;
  commitProject('Relink media', (p) => ({
    ...p,
    media: p.media.map((m) => (m.id === mediaId ? { ...m, origin: { type: 'file', path } } : m)),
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
      pending: [...s.pending, ...newOnes.map((e) => ({ key: e.key, name: baseName(e.path), stage: 'queued', fraction: 0, error: null }))],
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
    else {
      const asset = mediaAsset(entry.mediaId);
      if (asset && asset.fingerprint !== e.result.fingerprint) notify(`${asset.name} changed on disk since it was added.`);
      updateRuntime(entry.mediaId, readyRuntime(e.result));
    }
  } else if (e.type === 'progress') {
    set((s) => ({ pending: s.pending.map((p) => (p.key === entry.key ? { ...p, stage: e.stage, fraction: e.fraction } : p)) }));
  } else if (e.type === 'error') {
    set((s) => ({ pending: s.pending.map((p) => (p.key === entry.key ? { ...p, error: e.message } : p)) }));
  } else {
    set((s) => ({ pending: s.pending.filter((p) => p.key !== entry.key) }));
    addImportedMedia(e.result, entry.path);
  }
  if (e.type !== 'progress' && e.index === entries.length - 1) jobs.delete(e.jobId);
}

function addImportedMedia(summary: IngestSummary, path: string): void {
  const doc = get().doc;
  if (!doc) return;
  if (summary.kind === 'unsupported') {
    notify(`${baseName(path)} has no audio or video the editor can use.`, 'error');
    return;
  }
  const existing = doc.project.media.find((m) => m.fingerprint === summary.fingerprint);
  if (existing) {
    updateRuntime(existing.id, readyRuntime(summary));
    if (!get().selectedMediaId) selectMedia(existing.id);
    return;
  }
  const asset: MediaAsset = {
    id: createId('media'),
    kind: summary.kind,
    name: baseName(path),
    origin: { type: 'file', path },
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
  if (e.type === 'seek-progress') updateRuntime(id, { seekFraction: e.fraction });
  else if (e.type === 'seek-ready' && rt.summary)
    updateRuntime(id, { seekFraction: null, summary: { ...rt.summary, seek: e.seek, seekPending: false } });
  else updateRuntime(id, { seekFraction: null, summary: rt.summary ? { ...rt.summary, seekPending: false } : null });
}

// ------------------------------------------------------------------ startup wiring

const AUTOSAVE_MS = 30_000;

export function initEditor(): void {
  window.clipper.media.onIngestEvent(onIngestEvent);
  window.clipper.media.onDerivedEvent(onDerivedEvent);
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

  // Autosave unsaved work every 30 s.
  let lastAutosaved: Project | null = null;
  setInterval(() => {
    const s = get();
    if (!s.doc || !isDirty(s) || s.doc.project === lastAutosaved || gestureBase) return;
    lastAutosaved = s.doc.project;
    window.clipper.project.autosave(s.doc.project, s.doc.path).catch((err: unknown) => console.warn('autosave failed', err));
  }, AUTOSAVE_MS);

  void refreshRecents();
  void window.clipper.project.recoverable().then((recoverable) => set({ recoverable }));
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  // Electron prefixes errors thrown in main handlers.
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

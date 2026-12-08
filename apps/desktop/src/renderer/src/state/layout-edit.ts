import {
  clearLayout,
  findItem,
  growMainPicture,
  isFramed,
  rearrange,
  reflowLayout,
  refitLayout,
  resetLayout,
  resetRegion,
  setLayoutMode,
  unframeTemplate,
  updateItem,
  type LayoutMode,
  type Short,
  type VideoItem,
} from '@clipper/core';
import { activeShort, commitShort, mediaAsset, useEditor } from './editor';
import { getPlayer } from './playback';
import { create } from 'zustand';

/**
 * Speaker-layout editing state (SPEC §6.6). While `sourceItemId` is set the preview shows that
 * clip's whole source frame and the overlay draws one rectangle per speaker; `regionId` is the
 * window being worked on, in the Inspector and on the canvas.
 */
interface LayoutEditState {
  /** The layout clip whose source rectangles are being drawn (null = the preview shows the canvas). */
  sourceItemId: string | null;
  regionId: string | null;
  /**
   * The layout clip whose frames are being edited on the canvas (opened by double-clicking a window): its windows can be moved,
   * resized and shaped. Otherwise a drag on a window only moves the picture inside it and the frames stay as they are.
   */
  frameEditItemId: string | null;
}

export const useLayoutEdit = create<LayoutEditState>(() => ({ sourceItemId: null, regionId: null, frameEditItemId: null }));

/** Starts editing the frames of a clip on the canvas (double-click on a window). */
export function startFrameEdit(itemId: string, regionId: string): void {
  useLayoutEdit.setState({ frameEditItemId: itemId, regionId });
}

/** The frames are final: a drag on a window moves the picture inside it again. */
export function endFrameEdit(): void {
  useLayoutEdit.setState({ frameEditItemId: null });
}

/** Switches the preview to the clip's source frame so a rectangle can be drawn round each speaker. */
export function editSourceRects(itemId: string, regionId?: string): void {
  useLayoutEdit.setState((s) => ({ sourceItemId: itemId, regionId: regionId ?? s.regionId }));
}

/** Back to the canvas. */
export function doneEditingSource(): void {
  useLayoutEdit.setState({ sourceItemId: null });
}

export function selectRegion(regionId: string | null): void {
  useLayoutEdit.setState({ regionId });
}

/** The two halves of the Layouts tab of the library: the looks that frame the whole video, and the arrangements of its windows. */
export type LibraryHalf = 'presets' | 'layouts';

export const useLibraryHalf = create<{ half: LibraryHalf }>(() => ({ half: 'presets' }));

export function showLibraryHalf(half: LibraryHalf): void {
  useLibraryHalf.setState({ half });
}

// ---------------------------------------------------------------------------------------------
// Which clips a layout goes on, and the size of their source
// ---------------------------------------------------------------------------------------------

const sourceOf = (item: VideoItem): { width: number; height: number } => {
  const media = mediaAsset(item.mediaId, useEditor.getState());
  return { width: media?.width || 1920, height: media?.height || 1080 };
};

/**
 * The clips a layout is put on: the video clips that are selected, or when none is, the video clips of the short. Clips that
 * belong to a preset's frame (slots) count too: the preset is taken off first.
 */
export function layoutTargets(short: Short | null | undefined, selection: readonly string[]): VideoItem[] {
  if (!short) return [];
  const all = short.tracks.flatMap((t) => (t.kind === 'video' ? t.items.filter((i): i is VideoItem => i.type === 'video') : []));
  const picked = all.filter((i) => selection.includes(i.id));
  return picked.length ? picked : all;
}

/** The layout the clips share (null when they have none or differ). A custom layout counts as the preset it came from. */
export function layoutModeOf(targets: readonly VideoItem[]): LayoutMode | null {
  const modes = new Set(targets.map((t) => (t.layout ? (t.layout.mode === 'custom' ? (t.layout.base ?? 'custom') : t.layout.mode) : null)));
  return modes.size === 1 ? ([...modes][0] ?? null) : null;
}

/**
 * Puts a layout on the clips (or takes it off with 'normal'). A preset on the short is taken off first: a preset frames the
 * whole video and a layout splits it into windows, so only one of them is on at a time.
 */
export function applyShortLayout(mode: LayoutMode | 'normal'): void {
  const state = useEditor.getState();
  const short = activeShort(state);
  if (!short) return;
  const ids = new Set(layoutTargets(short, state.selection).map((t) => t.id));
  if (!ids.size) return;
  doneEditingSource();
  endFrameEdit();
  commitShort(mode === 'normal' ? 'Normal layout' : 'Layout', (s) => {
    const base = isFramed(s) ? unframeTemplate(s) : s;
    const picked: string[] = [];
    const tracks = base.tracks.map((t) => ({
      ...t,
      items: t.items.map((it) => {
        if (it.type !== 'video' || !ids.has(it.id)) return it;
        picked.push(it.id);
        if (mode === 'normal') return clearLayout(it);
        // A clip that has a layout keeps its source rectangles; a plain one starts on the whole picture.
        return setLayoutMode(it, mode, base.canvas, sourceOf(it));
      }),
    }));
    const next: Short = { ...base, tracks };
    // A layout opens the clip's own options; Normal goes back to the preset options (nothing selected).
    return { short: next, select: mode === 'normal' ? [] : picked.slice(0, 1) };
  });
  const after = activeShort();
  const clip = after ? layoutTargets(after, useEditor.getState().selection)[0] : undefined;
  if (mode !== 'normal' && clip?.layout) {
    // The preview shows the whole picture with a frame round each speaker, to be placed there and then.
    selectRegion(clip.layout.regions[0]!.id);
    if (mode !== 'pip') editSourceRects(clip.id, clip.layout.regions[0]!.id);
  }
  getPlayer()?.invalidate();
}

/** Draws the windows of a clip again for the picture and frame it has now: a preset is arranged from its settings, a custom layout re-fitted. */
export function redrawLayoutFrames(itemId: string): void {
  const short = activeShort();
  const ref = short ? findItem(short, itemId) : undefined;
  if (!short || ref?.item.type !== 'video' || !ref.item.layout) return;
  const source = sourceOf(ref.item);
  commitShort('Redraw frames', (s) =>
    updateItem<VideoItem>(s, itemId, (it) => {
      if (!it.layout) return it;
      return it.layout.mode === 'custom' ? refitLayout(it, s.canvas, source) : { ...it, layout: rearrange(it.layout, s.canvas, source) };
    }),
  );
  getPlayer()?.invalidate();
}

/** Puts one frame (window) of a clip back to where its preset has it. */
export function resetFrame(itemId: string, regionId: string): void {
  const short = activeShort();
  const ref = short ? findItem(short, itemId) : undefined;
  if (!short || ref?.item.type !== 'video' || !ref.item.layout) return;
  const source = sourceOf(ref.item);
  commitShort('Reset frame', (s) => updateItem<VideoItem>(s, itemId, (it) => resetRegion(it, regionId, s.canvas, source)));
  getPlayer()?.invalidate();
}

/** Puts every frame of a clip back to its preset. */
export function resetAllFrames(itemId: string): void {
  const short = activeShort();
  const ref = short ? findItem(short, itemId) : undefined;
  if (!short || ref?.item.type !== 'video' || !ref.item.layout) return;
  const source = sourceOf(ref.item);
  commitShort('Reset layout', (s) => updateItem<VideoItem>(s, itemId, (it) => resetLayout(it, s.canvas, source)));
  getPlayer()?.invalidate();
}

/** The clips of a short with their layouts made for a frame of another shape (the format changed). */
export function relayoutForCanvas(short: Short, from: { width: number; height: number }): Short {
  if (!short.tracks.some((t) => t.items.some((i) => i.type === 'video' && i.layout))) return short;
  return {
    ...short,
    tracks: short.tracks.map((t) => ({
      ...t,
      items: t.items.map((it) => {
        if (it.type !== 'video' || !it.layout) return it;
        const source = sourceOf(it);
        // A picture-in-picture's main picture shows as much of the video as fits the new shape.
        if (it.layout.mode !== 'custom')
          return { ...it, layout: growMainPicture(rearrange(it.layout, short.canvas, source), short.canvas, source) };
        const refit = refitLayout({ ...it, layout: reflowLayout(it.layout, from, short.canvas) }, short.canvas, source);
        return refit.layout ? { ...refit, layout: growMainPicture(refit.layout, short.canvas, source) } : refit;
      }),
    })),
  };
}

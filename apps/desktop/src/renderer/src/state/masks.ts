import {
  addMask,
  copyMask,
  duplicateMask,
  findItem,
  MAX_MASKS,
  newMask,
  nextMaskName,
  pasteMask,
  popOutMask,
  removeMask,
  updateItem,
  type Mask,
  type MaskClipboard,
  type MaskPoint,
  type MaskShape,
  type Short,
  type VideoItem,
} from '@clipper/core';
import { create } from 'zustand';
import { activeShort, commitShort, notify, select, useEditor } from './editor';
import { shortTime } from './playback';

/**
 * Mask editing state (SPEC §6.7): which drawing tool is armed, which mask of the selected clip is being
 * edited (and which of its points), and the mask copied for pasting. The masks themselves live on the
 * clips; every change goes through commitShort so it is undoable.
 */

interface MaskUi {
  /** The drawing tool that is armed, or null. */
  tool: MaskShape | null;
  /** The mask being edited on the selected clip. */
  maskId: string | null;
  /** The selected point of that mask. */
  point: number | null;
  clipboard: MaskClipboard | null;
  /** Pop-out zoom, percent. */
  popZoom: number;
}

export const useMaskUi = create<MaskUi>(() => ({ tool: null, maskId: null, point: null, clipboard: null, popZoom: 110 }));

/** True while the preview shows mask handles instead of the clip's own. */
export const isMaskEditing = (s: MaskUi): boolean => s.tool !== null || s.maskId !== null;

export function armMaskTool(tool: MaskShape | null): void {
  useMaskUi.setState({ tool, point: null });
}

export function editMask(maskId: string | null): void {
  useMaskUi.setState({ maskId, point: null, tool: null });
}

export function selectMaskPoint(point: number | null): void {
  useMaskUi.setState({ point });
}

export function stopMaskEditing(): void {
  useMaskUi.setState({ tool: null, maskId: null, point: null });
}

/** The first selected video clip of a short. */
export function selectedVideo(short: Short | null, selection: readonly string[]): VideoItem | null {
  if (!short) return null;
  for (const id of selection) {
    const ref = findItem(short, id);
    if (ref?.item.type === 'video') return ref.item;
  }
  return null;
}

/** The selected video clip of the active short (for places that read the store directly). */
export function currentVideo(): VideoItem | null {
  const s = useEditor.getState();
  return selectedVideo(activeShort(s), s.selection);
}

/** The playhead as time since the clip's start. */
export function localTime(item: VideoItem): number {
  const short = activeShort();
  return short ? shortTime(short.id) - item.start : 0;
}

/** The playhead as time since the clip's start, kept inside the clip. */
export function clampedLocal(item: VideoItem): number {
  return Math.max(0, Math.min(item.duration, localTime(item)));
}

/** Adds a mask on `points` to a clip and starts editing it. */
export function createMask(itemId: string, shape: MaskShape, points: MaskPoint[]): string | null {
  const short = activeShort();
  const ref = short ? findItem(short, itemId) : undefined;
  if (!ref || ref.item.type !== 'video') return null;
  if (ref.item.masks.length >= MAX_MASKS) {
    notify(`A clip can have up to ${MAX_MASKS} masks.`, 'error');
    return null;
  }
  const mask: Mask = newMask(shape, points, { name: nextMaskName(ref.item, shape) });
  commitShort('Add mask', (s) => updateItem<VideoItem>(s, itemId, (it) => addMask(it, mask)));
  useMaskUi.setState({ maskId: mask.id, tool: null, point: null });
  return mask.id;
}

export function deleteMask(itemId: string, maskId: string): void {
  commitShort('Delete mask', (s) => updateItem<VideoItem>(s, itemId, (it) => removeMask(it, maskId)));
  const ui = useMaskUi.getState();
  if (ui.maskId === maskId) useMaskUi.setState({ maskId: null, point: null });
}

export function copyMaskShape(itemId: string, maskId: string, withKeyframes: boolean): void {
  const short = activeShort();
  const ref = short ? findItem(short, itemId) : undefined;
  if (!ref || ref.item.type !== 'video') return;
  const clipboard = copyMask(ref.item, maskId, clampedLocal(ref.item), withKeyframes);
  if (!clipboard) return;
  useMaskUi.setState({ clipboard });
  notify(withKeyframes ? 'Mask copied with its keyframes.' : 'Mask copied.');
}

/** Pastes the copied mask onto a clip at the playhead. */
export function pasteMaskShape(itemId: string): void {
  const clipboard = useMaskUi.getState().clipboard;
  const short = activeShort();
  const ref = short ? findItem(short, itemId) : undefined;
  if (!clipboard || !ref || ref.item.type !== 'video') return;
  if (ref.item.masks.length >= MAX_MASKS) return notify(`A clip can have up to ${MAX_MASKS} masks.`, 'error');
  let id: string | null = null;
  commitShort('Paste mask', (s) =>
    updateItem<VideoItem>(s, itemId, (it) => {
      const r = pasteMask(it, clipboard, clampedLocal(it));
      id = r.id;
      return r.item;
    }),
  );
  if (id) useMaskUi.setState({ maskId: id, point: null, tool: null });
}

export function duplicateMaskShape(itemId: string, maskId: string): void {
  let id: string | null = null;
  commitShort('Duplicate mask', (s) =>
    updateItem<VideoItem>(s, itemId, (it) => {
      const r = duplicateMask(it, maskId);
      id = r.id;
      return r.item;
    }),
  );
  if (id) useMaskUi.setState({ maskId: id, point: null });
}

/** "Copy masked area to new layer": the mask moves to a new clip above, with a pop-out style. */
export function popOutMaskArea(itemId: string, maskId: string): void {
  const zoom = Math.max(1, useMaskUi.getState().popZoom / 100);
  let newId: string | null = null;
  commitShort('Copy masked area to new layer', (s) => {
    const r = popOutMask(s, itemId, maskId, { zoom });
    newId = r.id;
    return r.id ? { short: r.short, select: [r.id] } : s;
  });
  if (newId) {
    stopMaskEditing();
    select([newId], { linked: false });
    notify('The masked area is on a new layer above, with a zoom, outline and shadow. Change them in Effects.');
  } else notify("Couldn't copy the area (is the track locked?).", 'error');
}

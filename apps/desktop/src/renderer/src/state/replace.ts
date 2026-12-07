import { canReplaceWith, findItem, replaceMedia, type MediaAsset } from '@clipper/core';
import { create } from 'zustand';
import { activeShort, commitShort, errorText, importPaths, notify, useEditor } from './editor';

/**
 * Replace media (SPEC §6.11): a clip gets another file and keeps its crop, layout windows, effects,
 * keyframes, speed and the text on top. Reached from the right-click menu on a clip, the Inspector,
 * and by dropping a file onto a clip with Alt held.
 */

interface ReplaceState {
  /** The clip being replaced (the dialog is open), or null. */
  itemId: string | null;
}

export const useReplace = create<ReplaceState>(() => ({ itemId: null }));

export function openReplaceMedia(itemId: string): void {
  useReplace.setState({ itemId });
}

export function closeReplaceMedia(): void {
  useReplace.setState({ itemId: null });
}

/** Can the clip be replaced at all (video and sound clips can)? */
export function canReplaceClip(itemId: string): boolean {
  const short = activeShort();
  const ref = short ? findItem(short, itemId) : undefined;
  return !!ref && (ref.item.type === 'video' || ref.item.type === 'audio') && !ref.track.locked;
}

/** Puts `asset` in the clip (and its linked partner), starting `sourceIn` into the file. */
export function replaceClipMedia(itemId: string, asset: MediaAsset, sourceIn = 0): boolean {
  const short = activeShort();
  const ref = short ? findItem(short, itemId) : undefined;
  if (!short || !ref) return false;
  if (!canReplaceWith(ref.item, asset)) {
    notify(ref.item.type === 'audio' ? 'That file has no sound.' : 'That file has no picture.', 'error');
    return false;
  }
  let removed = 0;
  commitShort('Replace media', (s) => {
    const r = replaceMedia(s, itemId, asset, sourceIn);
    removed = r.removed.length;
    return r.short;
  });
  notify(removed ? `Replaced with ${asset.name}. It has no sound, so the linked audio was removed.` : `Replaced with ${asset.name}.`);
  return true;
}

/** Asks for a file, brings it into the project and puts it in the clip. */
export async function replaceClipWithFile(itemId: string): Promise<void> {
  try {
    const picked = await window.clipper.media.pick();
    if (!picked.length) return;
    const [asset] = await importPaths(picked.slice(0, 1));
    if (!asset) return notify("That file couldn't be imported.", 'error');
    if (replaceClipMedia(itemId, asset)) closeReplaceMedia();
  } catch (err) {
    notify(errorText(err), 'error');
  }
}

/** Project media that could replace the clip. */
export function replacementsFor(itemId: string): MediaAsset[] {
  const s = useEditor.getState();
  const short = activeShort(s);
  const ref = short ? findItem(short, itemId) : undefined;
  if (!ref) return [];
  const current = ref.item.type === 'text' ? null : ref.item.mediaId;
  return (s.doc?.project.media ?? []).filter((m) => m.id !== current && canReplaceWith(ref.item, m));
}

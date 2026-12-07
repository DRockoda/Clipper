import { refitLayout } from './template';
import type { Item, MediaAsset, Short, VideoItem } from './schema/project';

/**
 * Replace media (SPEC §6.11): a clip gets another file and keeps everything else about it — crop,
 * layout windows, effects, keyframes, speed, text on top. Used by the right-click menu, by dropping
 * a file onto a clip, and when a profile's template is filled again with new footage.
 */

/** Can this clip show the asset? Video clips take video or stills, audio clips need sound. */
export function canReplaceWith(item: Item, asset: MediaAsset): boolean {
  if (item.type === 'video') return asset.kind === 'image' || asset.hasVideo;
  if (item.type === 'audio') return asset.hasAudio;
  return false;
}

export interface ReplaceResult {
  short: Short;
  /** Ids of clips that now show the new file. */
  changed: string[];
  /** Linked sound that was removed because the new file has none. */
  removed: string[];
}

/**
 * Swaps the file of a clip and of its linked partner. The new clip starts at `sourceIn` (default
 * the start of the file) and is cut short if the file is shorter; a longer file doesn't lengthen it.
 */
export function replaceMedia(short: Short, itemId: string, asset: MediaAsset, sourceIn = 0): ReplaceResult {
  let group: string | undefined;
  let target: Item | undefined;
  for (const t of short.tracks)
    for (const it of t.items)
      if (it.id === itemId) {
        target = it;
        group = it.linkGroupId;
      }
  if (!target || !canReplaceWith(target, asset)) return { short, changed: [], removed: [] };
  const changed: string[] = [];
  const removed: string[] = [];
  const isTarget = (it: Item): boolean => it.id === itemId || (!!group && it.linkGroupId === group);
  const next: Short = {
    ...short,
    tracks: short.tracks.map((track) => ({
      ...track,
      items: track.items.flatMap((it): Item[] => {
        if (!isTarget(it) || (it.type !== 'video' && it.type !== 'audio')) return [it];
        if (!canReplaceWith(it, asset)) {
          // A linked clip the new file can't fill (sound for a silent video) goes.
          removed.push(it.id);
          return [];
        }
        const speed = it.type === 'video' && it.freeze ? 1 : it.speed || 1;
        const room =
          asset.kind === 'image' || asset.durationMicros <= 0
            ? it.duration
            : Math.max(1, Math.floor((asset.durationMicros - sourceIn) / speed));
        let updated: Item = { ...it, mediaId: asset.id, sourceIn, duration: Math.min(it.duration, room) };
        if (updated.type === 'video' && updated.layout) {
          updated = refitLayout(updated as VideoItem, short.canvas, { width: asset.width, height: asset.height });
        }
        changed.push(it.id);
        return [updated];
      }),
      transitions: track.transitions,
    })),
  };
  // Transitions that pointed at a removed clip go with it.
  const gone = new Set(removed);
  return {
    short: gone.size
      ? {
          ...next,
          tracks: next.tracks.map((t) => ({ ...t, transitions: t.transitions.filter((tr) => !gone.has(tr.fromId) && !gone.has(tr.toId)) })),
        }
      : next,
    changed,
    removed,
  };
}

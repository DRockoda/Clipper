import { createId } from './ids';
import type { Canvas, Item, Short, Track, VideoItem } from './schema/project';
import {
  instantiateTemplate,
  isMediaSlot,
  refitLayout,
  slotTargets,
  type MediaLookup,
  type MediaSlot,
  type SlotValues,
  type Template,
} from './template';
import { shortDuration } from './timeline';

/**
 * A template put on the short you are editing, instead of making a new short from it: the clips that are there are
 * re-framed the way the template frames its main video (a window on a post card, the top half of a split, ...), and the
 * rest of the template (the card, a background, a second clip, music) is added around them. Nothing of the clips is
 * lost: what was changed is kept in `templateRef.applied`, so taking the template off puts the short back.
 */

/** The media slot a clip of the short fills: the one that sets the length, or the first required video slot. */
export function mainSlotOf(template: Template): MediaSlot | undefined {
  const slots = template.slots.filter(isMediaSlot);
  const timing = template.timing;
  const timed = timing.mode === 'media' ? slots.find((s) => s.id === timing.slot) : undefined;
  const slot = timed ?? slots.find((s) => !s.optional && (s.accept === 'video' || s.accept === 'visual'));
  return slot && (slot.accept === 'video' || slot.accept === 'visual') ? slot : undefined;
}

/** True when the template can be put on a short that already has a clip. */
export function canFrame(template: Template): boolean {
  return mainSlotOf(template) !== undefined;
}

/** Required media the template needs besides the clip that is already there (a second clip, a voice-over). */
export function extraMediaSlots(template: Template): MediaSlot[] {
  const main = mainSlotOf(template);
  return template.slots.filter(isMediaSlot).filter((s) => !s.optional && s.id !== main?.id);
}

export const isFramed = (short: Short | null | undefined): boolean => !!short?.templateRef?.applied;

const videoClips = (short: Short): VideoItem[] =>
  short.tracks
    .filter((t) => t.kind === 'video')
    .flatMap((t) => t.items)
    .filter((it): it is VideoItem => it.type === 'video')
    .sort((a, b) => a.start - b.start);

function renumber(tracks: Track[]): Track[] {
  let v = 0;
  let a = 0;
  return tracks.map((t) => ({ ...t, name: t.kind === 'video' ? `V${++v}` : `A${++a}` }));
}

/** Takes a template off: its added tracks go and the clips and the canvas are as they were. */
export function unframeTemplate(short: Short): Short {
  const applied = short.templateRef?.applied;
  if (!applied) return short;
  const added = new Set(applied.trackIds);
  const original = new Map(applied.clips.map((c) => [c.id, c]));
  const tracks = short.tracks.flatMap((t): Track[] => {
    if (added.has(t.id)) {
      // Whatever you put on such a track yourself stays; the template's own items go.
      const items = t.items.filter((it) => !it.slotId);
      return items.length ? [{ ...t, items, transitions: t.transitions.filter((tr) => items.some((i) => i.id === tr.fromId)) }] : [];
    }
    return [
      {
        ...t,
        items: t.items.map((it): Item => {
          const o = it.type === 'video' ? original.get(it.id) : undefined;
          return o && it.type === 'video' ? { ...it, layout: o.layout, fit: o.fit, transform: o.transform, effects: o.effects } : it;
        }),
      },
    ];
  });
  const { templateRef: _gone, ...rest } = short;
  void _gone;
  return { ...rest, canvas: { ...applied.canvas, fps: short.canvas.fps }, tracks: renumber(tracks) };
}

export interface FrameOptions {
  media: MediaLookup;
}

/**
 * Puts `template` on the short. `values` are the template's slot values (text, colours, the second clip, ...); the main
 * slot is filled with the clips that are already there. Calling it again with another template or other values first
 * takes the earlier one off. A short without a video clip is returned as it is.
 */
export function frameWithTemplate(short: Short, template: Template, values: SlotValues, opts: FrameOptions): Short {
  const base = unframeTemplate(short);
  const slot = mainSlotOf(template);
  const clips = videoClips(base);
  const length = shortDuration(base);
  if (!slot || !clips.length || length <= 0) return base;
  const first = clips[0]!;
  const handles = new Set(slotTargets(slot).map((t) => t.item));
  const built = instantiateTemplate(template, { ...values, [slot.id]: { mediaId: first.mediaId, sourceIn: first.sourceIn } }, opts);
  const builtItems = built.tracks.flatMap((t) => t.items);
  const frame = builtItems.find((it): it is VideoItem => it.type === 'video' && !!it.slotId && handles.has(it.slotId));
  if (!frame) return base;
  const isMain = (it: Item): boolean => !!it.slotId && handles.has(it.slotId);

  // The clips: framed like the template frames its video.
  const canvas: Canvas = { ...built.canvas, fps: base.canvas.fps };
  const originals: NonNullable<Short['templateRef']>['applied'] = { trackIds: [], clips: [], canvas: base.canvas };
  const framed = new Map<string, VideoItem>();
  for (const c of clips) {
    originals.clips.push({ id: c.id, layout: c.layout, fit: c.fit, transform: c.transform, effects: c.effects });
    let next: VideoItem = {
      ...c,
      layout: frame.layout,
      fit: frame.fit,
      transform: frame.transform,
      effects: [...c.effects, ...frame.effects.map((e) => ({ ...e, id: createId() }))],
    };
    const info = opts.media(c.mediaId);
    if (next.layout && info) next = refitLayout(next, canvas, info);
    framed.set(c.id, next);
  }

  // The rest of the template, fitted to this short's length.
  const stretch = new Set([...template.timing.stretch, ...handles]);
  const tail = new Set(template.timing.tail);
  const fitItem = (it: Item): Item[] => {
    let item = it;
    const h = item.slotId;
    if (h && stretch.has(h)) item = { ...item, start: 0, duration: length };
    else if (h && tail.has(h) && item.start < length) item = { ...item, duration: length - item.start };
    if (item.start >= length) return [];
    if (item.start + item.duration > length) item = { ...item, duration: length - item.start };
    if (item.type === 'video' || item.type === 'audio') {
      const info = opts.media(item.mediaId);
      if (info && info.kind !== 'image' && info.durationMicros > 0) {
        const speed = item.type === 'video' && item.freeze ? 1 : item.speed || 1;
        item = { ...item, duration: Math.max(1, Math.min(item.duration, Math.floor((info.durationMicros - item.sourceIn) / speed))) };
      }
    }
    return [item];
  };
  const mainTrack = built.tracks.findIndex((t) => t.items.some(isMain));
  const added = built.tracks
    .map((t, i) => ({ track: { ...t, items: t.items.filter((it) => !isMain(it)).flatMap(fitItem) }, i }))
    .filter((x) => x.track.items.length);
  const below = added.filter((x) => x.track.kind === 'video' && x.i < mainTrack).map((x) => x.track);
  const above = added.filter((x) => x.track.kind === 'video' && x.i > mainTrack).map((x) => x.track);
  const sound = added.filter((x) => x.track.kind === 'audio').map((x) => x.track);
  originals.trackIds = [...below, ...above, ...sound].map((t) => t.id);

  const own = base.tracks.map((t) => ({
    ...t,
    items: t.items.map((it) => (it.type === 'video' && framed.has(it.id) ? framed.get(it.id)! : it)),
  }));
  const tracks = renumber([
    ...below,
    ...own.filter((t) => t.kind === 'video'),
    ...above,
    ...own.filter((t) => t.kind === 'audio'),
    ...sound,
  ]);
  return { ...base, canvas, tracks, templateRef: { id: template.id, version: template.version, values, applied: originals } };
}

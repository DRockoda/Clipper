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
import { isPostKind, postGeometry, POST_CARD_WIDTH } from './post-cards';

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

type OriginalClip = NonNullable<NonNullable<Short['templateRef']>['applied']>['clips'][number];

/**
 * What the clips of a framed short were before the frame. A clip cut out of a framed one (split, duplicated, pasted) is a copy
 * of its frame, so it has no record of its own: it gets the record of the framed clip of the same video it is a copy of (the
 * nearest one that is framed exactly the same way), or it would keep the frame's window, fill and effects when the frame goes.
 */
function originalsOf(short: Short, clips: readonly OriginalClip[]): Map<string, OriginalClip> {
  const original = new Map(clips.map((c) => [c.id, c]));
  const items = short.tracks.flatMap((t) => (t.kind === 'video' ? t.items : [])).filter((it): it is VideoItem => it.type === 'video');
  const known = items.filter((it) => original.has(it.id));
  const framing = (it: VideoItem): string => JSON.stringify([it.layout, it.fit, it.transform]);
  for (const it of items) {
    if (original.has(it.id) || it.slotId) continue;
    const key = framing(it);
    let parent: VideoItem | undefined;
    for (const k of known) {
      if (k.mediaId !== it.mediaId || framing(k) !== key) continue;
      if (!parent || Math.abs(k.start - it.start) < Math.abs(parent.start - it.start)) parent = k;
    }
    const record = parent && original.get(parent.id);
    if (record) original.set(it.id, { ...record, id: it.id });
  }
  return original;
}

/** Takes a template off: its added tracks go and the clips and the canvas are as they were. */
export function unframeTemplate(short: Short): Short {
  const applied = short.templateRef?.applied;
  if (!applied) return short;
  const added = new Set(applied.trackIds);
  const original = originalsOf(short, applied.clips);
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

/** Where the template's picture is in its own (portrait, 1080 × 1920) design: its card, if it has one that has a known size. */
function designBox(short: Short): { cx: number; cy: number; width: number; height: number } {
  for (const track of short.tracks) {
    for (const it of track.items) {
      if (it.type !== 'text' || !it.card || !isPostKind(it.card.kind)) continue;
      const data = it.card.data;
      const geo = postGeometry(it.card.kind, Number(data.textLines) || 1, data.flat === true);
      const k = it.transform.scale;
      return { cx: it.transform.x * 1080, cy: it.transform.y * 1920, width: POST_CARD_WIDTH * k, height: geo.height * k };
    }
  }
  return { cx: 540, cy: 960, width: 1080, height: 1920 };
}

/**
 * A template is designed on a portrait frame. On another frame (landscape, square) its picture (the card and the video
 * windows on it) is made smaller, never larger, so it fits with a margin all round, and is centred; the background
 * still fills the whole frame. A portrait frame is left as it is. Sizes in pixels follow the picture's scale.
 */
export function fitToCanvas(short: Short, canvas: { width: number; height: number }, margin?: number): Short {
  const u = canvas.width / 1080;
  const unitsH = canvas.height / u; // the frame's height in 1080-wide pixels
  const box = designBox(short);
  // The template's own margin is what its picture leaves beside it on a portrait frame; a chosen one resizes the picture to leave that much.
  const m = margin ?? Math.max(0, (1080 - box.width) / 2);
  const f = Math.min((1080 - 2 * m) / box.width, (unitsH - 2 * m) / box.height);
  const same = Math.abs(unitsH - 1920) < 0.5 && f >= 0.9999;
  if (same) return { ...short, canvas: { ...short.canvas, width: canvas.width, height: canvas.height } };
  const x = (v: number): number => 0.5 + (v - 0.5) * f;
  const y = (v: number): number => 0.5 + ((v * 1920 - 960) * f) / unitsH;
  const tracks = short.tracks.map((t) => ({
    ...t,
    items: t.items.map((it): Item => {
      if (it.type === 'video' && it.layout) {
        const regions = it.layout.regions.map((r) => ({
          ...r,
          dst: { x: x(r.dst.x), y: y(r.dst.y), width: r.dst.width * f, height: (r.dst.height * 1920 * f) / unitsH },
          radius: r.radius * f,
          border: r.border ? { ...r.border, width: r.border.width * f } : r.border,
        }));
        return { ...it, layout: { ...it.layout, regions } };
      }
      if (it.type === 'text' && it.card) {
        const tr = it.transform;
        return { ...it, transform: { ...tr, x: x(tr.x), y: y(tr.y), scale: tr.scale * f } };
      }
      return it;
    }),
  }));
  return { ...short, canvas: { ...short.canvas, width: canvas.width, height: canvas.height }, tracks };
}

export interface FrameOptions {
  media: MediaLookup;
  /** Space round the picture (pixels on a 1080-wide frame); the one the short has now, else the template's own. */
  margin?: number;
}

/**
 * Puts `template` on the short. `values` are the template's slot values (text, colours, the second clip, ...); the main
 * slot is filled with the clips that are already there. Calling it again with another template or other values first
 * takes the earlier one off. A short without a video clip is returned as it is.
 */
export function frameWithTemplate(short: Short, template: Template, values: SlotValues, opts: FrameOptions): Short {
  const margin = opts.margin ?? short.templateRef?.margin;
  const base = unframeTemplate(short);
  const slot = mainSlotOf(template);
  const clips = videoClips(base);
  const length = shortDuration(base);
  if (!slot) return base;
  // No video yet: the canvas is put on all the same, with the space for the video left blank; the video is framed when it is added.
  if (!clips.length) return frameEmpty(base, template, slot, values, opts, margin);
  if (length <= 0) return base;
  const first = clips[0]!;
  const handles = new Set(slotTargets(slot).map((t) => t.item));
  // Built for a portrait frame, then fitted to the frame the short has (it keeps its size: the format is the user's choice).
  const built = fitToCanvas(
    instantiateTemplate(template, { ...values, [slot.id]: { mediaId: first.mediaId, sourceIn: first.sourceIn } }, opts),
    base.canvas,
    margin,
  );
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
  return {
    ...base,
    canvas,
    tracks,
    templateRef: { id: template.id, version: template.version, values, applied: originals, ...(margin !== undefined ? { margin } : {}) },
  };
}

/**
 * A template on a short that has no video yet: its card, background and extras are added at the template's own length, and
 * the space for the video stays blank (the card draws an empty picture area). The short is marked as framed, so a video
 * added later is framed like the template frames its video (see `needsFraming`).
 */
function frameEmpty(
  base: Short,
  template: Template,
  slot: MediaSlot,
  values: SlotValues,
  opts: FrameOptions,
  margin: number | undefined,
): Short {
  const handles = new Set(slotTargets(slot).map((t) => t.item));
  const built = fitToCanvas(instantiateTemplate(template, values, opts), base.canvas, margin);
  const mainAt = template.short.tracks.findIndex((t) => t.items.some((it) => it.slotId && handles.has(it.slotId)));
  const added = built.tracks.map((track, i) => ({ track, i })).filter((x) => x.track.items.length);
  const below = added.filter((x) => x.track.kind === 'video' && x.i < mainAt).map((x) => x.track);
  const above = added.filter((x) => x.track.kind === 'video' && x.i >= mainAt).map((x) => x.track);
  const sound = added.filter((x) => x.track.kind === 'audio').map((x) => x.track);
  const canvas: Canvas = { ...built.canvas, fps: base.canvas.fps };
  const own = base.tracks;
  const tracks = renumber([
    ...below,
    ...own.filter((t) => t.kind === 'video'),
    ...above,
    ...own.filter((t) => t.kind === 'audio'),
    ...sound,
  ]);
  return {
    ...base,
    canvas,
    tracks,
    templateRef: {
      id: template.id,
      version: template.version,
      values,
      applied: { trackIds: [...below, ...above, ...sound].map((t) => t.id), clips: [], canvas: base.canvas },
      ...(margin !== undefined ? { margin } : {}),
    },
  };
}

/** True when a short has a template on it and a video clip that is not framed by it yet (one added after the template was). */
export function needsFraming(short: Short): boolean {
  const applied = short.templateRef?.applied;
  if (!applied) return false;
  const known = new Set(applied.clips.map((c) => c.id));
  return short.tracks.some((t) => t.kind === 'video' && t.items.some((it) => it.type === 'video' && !it.slotId && !known.has(it.id)));
}

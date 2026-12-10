import { z } from 'zod';
import { createId } from './ids';
import { cardData, cardDef, cardSummary } from './cards';
import { fitSrcToDst } from './speaker-layout';
import {
  ShortSchema,
  type Item,
  type MediaAsset,
  type Short,
  type SlotValue,
  type Track,
  type TextItem,
  type VideoItem,
} from './schema/project';
import { secondsToMicros } from './time';

/**
 * Templates (SPEC §6.10): a template is a normal short plus slot metadata. Items carry a handle
 * (`slotId`); a slot has targets that say which handle and which property it fills. Filling the
 * slots turns the template into a short, and the same targets let the slots be edited later
 * without rebuilding the short. Everything here is pure data work; the gallery and the fill dialog
 * live in the app.
 */

export const TEMPLATE_FORMAT = 1;

const Id = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'lower-case letters, digits and dashes');

export const TEMPLATE_CATEGORIES = [
  { id: 'social', name: 'Social posts' },
  { id: 'hooks', name: 'Viral hooks' },
  { id: 'talking', name: 'Podcasts' },
  { id: 'broadcast', name: 'Broadcast' },
  { id: 'aesthetic', name: 'Aesthetic & tech' },
  { id: 'gameplay', name: 'Gameplay & streamer' },
  { id: 'text', name: 'Text-driven' },
  { id: 'custom', name: 'My templates' },
] as const;
export const TemplateCategorySchema = z.enum(['social', 'hooks', 'broadcast', 'aesthetic', 'gameplay', 'talking', 'text', 'custom']);

/** One property a slot fills: `item` is a handle (an item's slotId), `path` a property of the item. */
export const SlotTargetSchema = z.object({
  item: z.string().min(1).max(60),
  /**
   * Dotted path into the item ('content', 'style.color', 'card.data.text', 'layout.regions.0.dst.height').
   * 'media' sets the clip's file. For numbers, the value is first multiplied by `mul` and `add` is added.
   */
  path: z.string().min(1).max(120),
  mul: z.number().optional(),
  add: z.number().optional(),
});

const SlotBase = {
  id: Id,
  label: z.string().trim().min(1).max(60),
  hint: z.string().max(200).optional(),
  /** Heading the slot is listed under in the fill form. */
  group: z.string().max(40).optional(),
  /** Without a value an optional slot's items are left out. */
  optional: z.boolean().default(false),
  targets: z.array(SlotTargetSchema).max(24).default([]),
};

export const SlotSchema = z.discriminatedUnion('type', [
  z.object({
    ...SlotBase,
    type: z.literal('media'),
    accept: z.enum(['video', 'image', 'audio', 'visual']).default('video'),
  }),
  z.object({
    ...SlotBase,
    type: z.literal('text'),
    default: z.string().max(2000).default(''),
    multiline: z.boolean().default(false),
    maxLength: z.number().int().positive().max(2000).default(280),
  }),
  z.object({
    ...SlotBase,
    type: z.literal('lines'),
    default: z.array(z.string()).max(40).default([]),
    maxLines: z.number().int().positive().max(40).default(12),
  }),
  z.object({
    ...SlotBase,
    type: z.literal('number'),
    default: z.number(),
    min: z.number().default(0),
    max: z.number().default(100),
    step: z.number().positive().default(1),
    unit: z.string().max(8).optional(),
  }),
  z.object({
    ...SlotBase,
    type: z.literal('select'),
    default: z.string(),
    options: z
      .array(z.object({ value: z.string(), label: z.string() }))
      .min(1)
      .max(20),
  }),
  z.object({
    ...SlotBase,
    type: z.literal('color'),
    default: z.string().default('#ffffff'),
    /** Takes the profile's brand colour of this number (0 = first) when it has one. */
    brand: z.number().int().min(0).max(3).optional(),
  }),
  z.object({ ...SlotBase, type: z.literal('toggle'), default: z.boolean().default(false) }),
]);

/** How long the short is: fixed, or as long as the media in a slot (within limits). */
export const TemplateTimingSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('fixed'),
    duration: z.number().int().positive(),
    stretch: z.array(z.string()).default([]),
    tail: z.array(z.string()).default([]),
  }),
  z.object({
    mode: z.literal('media'),
    /** The media slot whose length sets the length. */
    slot: z.string().min(1),
    min: z.number().int().positive().default(3_000_000),
    max: z.number().int().positive().default(60_000_000),
    /** Handles of items that always span the whole short (backgrounds, music beds, cards). */
    stretch: z.array(z.string()).default([]),
    /** Handles of items that keep their start and run to the end (a story that follows a title card). */
    tail: z.array(z.string()).default([]),
  }),
]);

export const TemplateSchema = z.object({
  id: Id,
  name: z.string().trim().min(1).max(60),
  category: TemplateCategorySchema,
  description: z.string().max(240).default(''),
  tags: z.array(z.string().max(30)).max(12).default([]),
  version: z.number().int().min(1).default(1),
  /** Works from typed text for now; AI voice and captions arrive in a later stage. */
  needsVoice: z.boolean().default(false),
  /** Time shown on the gallery still, microseconds. */
  thumbnailAt: z.number().int().nonnegative().default(0),
  timing: TemplateTimingSchema,
  short: ShortSchema,
  slots: z.array(SlotSchema).max(40),
});

/** A template saved by the user: one file, versioned. */
export const USER_TEMPLATE_FILE_VERSION = 1;
export const UserTemplateFileSchema = z.object({
  schemaVersion: z.literal(USER_TEMPLATE_FILE_VERSION),
  template: TemplateSchema,
});

export type Template = z.infer<typeof TemplateSchema>;
export type Slot = z.infer<typeof SlotSchema>;
export type SlotTarget = z.infer<typeof SlotTargetSchema>;
export type TemplateTiming = z.infer<typeof TemplateTimingSchema>;
export type TemplateCategory = z.infer<typeof TemplateCategorySchema>;
export type MediaSlot = Extract<Slot, { type: 'media' }>;

export const isMediaValue = (v: SlotValue | undefined): v is { mediaId: string; sourceIn: number } =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

// ---------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------

export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const seg of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

/** Copy of `obj` with the value at a dotted path replaced (array indices are numbers in the path). */
export function setPath<T>(obj: T, path: string, value: unknown): T {
  const segs = path.split('.');
  const rec = (cur: unknown, i: number): unknown => {
    if (i === segs.length) return value;
    const seg = segs[i]!;
    if (Array.isArray(cur)) {
      const copy = [...cur];
      const k = Number(seg);
      if (!Number.isInteger(k) || k < 0 || k > copy.length) return cur;
      copy[k] = rec(copy[k], i + 1);
      return copy;
    }
    const base = cur !== null && typeof cur === 'object' ? (cur as Record<string, unknown>) : {};
    return { ...base, [seg]: rec(base[seg], i + 1) };
  };
  return rec(obj, 0) as T;
}

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

export interface MediaInfo {
  id: string;
  kind: MediaAsset['kind'];
  durationMicros: number;
  width: number;
  height: number;
}
export type MediaLookup = (id: string) => MediaInfo | undefined;

export function mediaInfo(asset: MediaAsset): MediaInfo {
  return { id: asset.id, kind: asset.kind, durationMicros: asset.durationMicros, width: asset.width, height: asset.height };
}

/** The media targets of a slot: its explicit ones, or the item whose handle is the slot's own id. */
export function slotTargets(slot: Slot): SlotTarget[] {
  if (slot.targets.length) return slot.targets;
  return slot.type === 'media' ? [{ item: slot.id, path: 'media' }] : [];
}

export const isMediaSlot = (slot: Slot): slot is MediaSlot => slot.type === 'media';

/** True when a slot has no usable value. */
export function isEmptyValue(slot: Slot, v: SlotValue | undefined): boolean {
  if (v === undefined) return true;
  if (slot.type === 'media') return !isMediaValue(v);
  if (slot.type === 'text') return typeof v !== 'string' || !v.trim();
  if (slot.type === 'lines') return !Array.isArray(v) || v.every((x) => !x.trim());
  return false;
}

/** Slot's value cleaned to its type and limits, or undefined when it doesn't fit. */
export function cleanValue(slot: Slot, v: SlotValue | undefined): SlotValue | undefined {
  if (v === undefined) return undefined;
  switch (slot.type) {
    case 'media':
      return isMediaValue(v) ? { mediaId: v.mediaId, sourceIn: Math.max(0, Math.round(v.sourceIn ?? 0)) } : undefined;
    case 'text':
      return typeof v === 'string' ? v.slice(0, slot.maxLength) : typeof v === 'number' ? String(v) : undefined;
    case 'lines':
      return Array.isArray(v)
        ? (v as string[]).filter((x) => typeof x === 'string').slice(0, slot.maxLines)
        : typeof v === 'string'
          ? v.split('\n').slice(0, slot.maxLines)
          : undefined;
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) ? Math.min(slot.max, Math.max(slot.min, v)) : undefined;
    case 'select':
      return typeof v === 'string' && slot.options.some((o) => o.value === v) ? v : undefined;
    case 'color':
      return typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v) ? v : undefined;
    case 'toggle':
      return typeof v === 'boolean' ? v : undefined;
  }
}

export type SlotValues = Record<string, SlotValue>;

/** The slots' own defaults (media slots have none). */
export function slotDefaults(template: Template): SlotValues {
  const out: SlotValues = {};
  for (const slot of template.slots)
    if (slot.type !== 'media') out[slot.id] = Array.isArray(slot.default) ? [...slot.default] : slot.default;
  return out;
}

/** Required media slots that have no media yet. */
export function missingMedia(template: Template, values: SlotValues): MediaSlot[] {
  return template.slots.filter(isMediaSlot).filter((s) => !s.optional && !isMediaValue(values[s.id]));
}

// ---------------------------------------------------------------------------------------------
// Filling
// ---------------------------------------------------------------------------------------------

function mapTracks(short: Short, fn: (item: Item, track: Track) => Item | null): Short {
  return {
    ...short,
    tracks: short.tracks.map((t) => ({
      ...t,
      items: t.items.flatMap((it) => {
        const r = fn(it, t);
        return r ? [r] : [];
      }),
    })),
  };
}

/** Removes items (and what is tied to them: linked partners, transitions). */
function dropItems(short: Short, ids: ReadonlySet<string>): Short {
  if (!ids.size) return short;
  const groups = new Set<string>();
  for (const t of short.tracks) for (const it of t.items) if (ids.has(it.id) && it.linkGroupId) groups.add(it.linkGroupId);
  const gone = (it: Item): boolean => ids.has(it.id) || (!!it.linkGroupId && groups.has(it.linkGroupId));
  const doomed = new Set<string>();
  for (const t of short.tracks) for (const it of t.items) if (gone(it)) doomed.add(it.id);
  return {
    ...short,
    tracks: short.tracks.map((t) => ({
      ...t,
      items: t.items.filter((it) => !doomed.has(it.id)),
      transitions: t.transitions.filter((tr) => !doomed.has(tr.fromId) && !doomed.has(tr.toId)),
    })),
  };
}

/** Sets the clip's file; layouts are re-fitted to the new picture elsewhere. */
function withMedia(item: Item, v: { mediaId: string; sourceIn: number }): Item {
  if (item.type === 'video' || item.type === 'audio') return { ...item, mediaId: v.mediaId, sourceIn: v.sourceIn };
  return item;
}

function applyTarget(item: Item, target: SlotTarget, value: SlotValue): Item {
  if (target.path === 'media') return isMediaValue(value) ? withMedia(item, value) : item;
  if (target.path === '@present') return item;
  // A slot's handle can sit on a picture and on its sound; an effect's setting only goes to the item that has that effect.
  const effect = /^effects\.(\d+)\./.exec(target.path);
  if (effect && !item.effects[Number(effect[1])]) return item;
  let v: unknown = value;
  if (typeof value === 'number') v = value * (target.mul ?? 1) + (target.add ?? 0);
  let next = setPath(item, target.path, v);
  // A card's label in the timeline follows its first text.
  if (next.type === 'text' && next.card && target.path.startsWith('card.')) {
    next = { ...next, content: cardSummary({ kind: next.card.kind, data: cardData(next.card) }) };
  }
  return next;
}

/** Re-fits each window of a layout clip to the picture now in it (a new source may have another shape). */
export function refitLayout(
  item: VideoItem,
  canvas: { width: number; height: number },
  source: { width: number; height: number },
): VideoItem {
  if (!item.layout || source.width <= 0 || source.height <= 0) return item;
  const regions = item.layout.regions.map((r) => ({
    ...r,
    src: fitSrcToDst(r.src, { width: r.dst.width * canvas.width, height: r.dst.height * canvas.height }, source),
  }));
  return { ...item, layout: { ...item.layout, regions } };
}

export interface FillOptions {
  /** Pictures that stand in for media in gallery stills (their ids are looked up like real ones). */
  media: MediaLookup;
}

/** Length the short should have for these values. */
export function templateDuration(template: Template, values: SlotValues, media: MediaLookup): number {
  const t = template.timing;
  if (t.mode === 'fixed') return t.duration;
  const v = values[t.slot];
  const info = isMediaValue(v) ? media(v.mediaId) : undefined;
  if (!info) return Math.min(t.max, Math.max(t.min, 10_000_000));
  const remaining = info.kind === 'image' ? t.max : Math.max(0, info.durationMicros - (isMediaValue(v) ? v.sourceIn : 0));
  return Math.round(Math.min(t.max, Math.max(t.min, remaining || t.max)));
}

/**
 * Writes slot values into a short that came from `template` (slots find their items by handle),
 * then fits the timing and the layouts. Items the template has but the short lost are skipped, so
 * it also works on a short the user has edited since.
 */
export function applySlotValues(short: Short, template: Template, values: SlotValues, opts: FillOptions): Short {
  let out = short;
  const cleaned: SlotValues = {};
  for (const slot of template.slots) {
    const v = cleanValue(slot, values[slot.id]);
    if (v !== undefined) cleaned[slot.id] = v;
  }
  for (const slot of template.slots) {
    const v = cleaned[slot.id];
    if (v === undefined) continue;
    for (const target of slotTargets(slot)) {
      if (target.item === '@short') {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          out = setPath(out, target.path, typeof v === 'number' ? v * (target.mul ?? 1) + (target.add ?? 0) : v);
        }
        continue;
      }
      out = mapTracks(out, (it) => (it.slotId === target.item ? applyTarget(it, target, v) : it));
    }
  }

  // Timing: stretched items span the short; clips never run past the end of their file.
  const total = templateDuration(template, cleaned, opts.media);
  const stretch = new Set(template.timing.stretch);
  if (template.timing.mode === 'media') {
    const main = template.slots.find((s) => s.id === (template.timing as { slot: string }).slot);
    if (main) for (const t of slotTargets(main)) stretch.add(t.item);
  }
  const tail = new Set(template.timing.tail);
  const mediaHandles = new Set<string>();
  for (const slot of template.slots.filter(isMediaSlot))
    if (isMediaValue(cleaned[slot.id])) for (const t of slotTargets(slot)) mediaHandles.add(t.item);
  const gone = new Set<string>();
  out = mapTracks(out, (it) => {
    let item = it;
    const handle = item.slotId;
    if (handle && stretch.has(handle)) item = { ...item, start: 0, duration: total };
    else if (handle && tail.has(handle) && item.start < total) item = { ...item, duration: total - item.start };
    if (handle && mediaHandles.has(handle) && (item.type === 'video' || item.type === 'audio')) {
      const info = opts.media(item.mediaId);
      if (info && info.kind !== 'image' && info.durationMicros > 0) {
        const speed = item.type === 'video' && item.freeze ? 1 : item.speed || 1;
        const remaining = Math.max(1, Math.floor((info.durationMicros - item.sourceIn) / speed));
        item = { ...item, duration: Math.max(1, Math.min(item.duration, remaining)) };
      }
    }
    if (item.start >= total) {
      gone.add(item.id);
      return item;
    }
    if (item.start + item.duration > total) item = { ...item, duration: total - item.start };
    return item;
  });
  out = dropItems(out, gone);

  // Layouts follow the pictures in them.
  out = mapTracks(out, (it) => {
    if (it.type !== 'video' || !it.layout) return it;
    const info = opts.media(it.mediaId);
    return info ? refitLayout(it, out.canvas, info) : it;
  });
  return out;
}

function regenerateIds(short: Short): Short {
  const items = new Map<string, string>();
  const groups = new Map<string, string>();
  const tracks = short.tracks.map((t) => ({
    ...t,
    id: createId(),
    items: t.items.map((it) => {
      const id = createId();
      items.set(it.id, id);
      let linkGroupId = it.linkGroupId;
      if (linkGroupId) {
        if (!groups.has(linkGroupId)) groups.set(linkGroupId, createId());
        linkGroupId = groups.get(linkGroupId)!;
      }
      return { ...it, id, linkGroupId } as Item;
    }),
    transitions: t.transitions,
  }));
  return {
    ...short,
    id: createId(),
    tracks: tracks.map((t) => ({
      ...t,
      transitions: t.transitions.map((tr) => ({
        ...tr,
        id: createId(),
        fromId: items.get(tr.fromId) ?? tr.fromId,
        toId: items.get(tr.toId) ?? tr.toId,
      })),
    })),
    markers: short.markers.map((m) => ({ ...m, id: createId() })),
  };
}

/**
 * A new short from a template and slot values. Items of optional slots that have no value are left
 * out, as is anything that needs media a required slot doesn't have (callers check missingMedia first).
 */
export function instantiateTemplate(template: Template, values: SlotValues, opts: FillOptions & { name?: string; color?: string }): Short {
  let short = regenerateIds(ShortSchema.parse(structuredClone(template.short)));
  const cleaned: SlotValues = {};
  for (const slot of template.slots) {
    const v = cleanValue(slot, values[slot.id]);
    if (v !== undefined) cleaned[slot.id] = v;
  }
  const drop = new Set<string>();
  for (const slot of template.slots) {
    if (isEmptyValue(slot, cleaned[slot.id]) && (slot.optional || slot.type === 'media')) {
      // An empty field of a card (an optional heading) leaves the card be; an empty text, line or clip leaves its item out.
      const handles = new Set(
        slotTargets(slot)
          .filter((t) => !t.path.startsWith('card.'))
          .map((t) => t.item),
      );
      for (const t of short.tracks) for (const it of t.items) if (it.slotId && handles.has(it.slotId)) drop.add(it.id);
    }
  }
  short = dropItems(short, drop);
  short = applySlotValues(short, template, cleaned, opts);
  short = { ...short, name: opts.name ?? template.name, templateRef: { id: template.id, version: template.version, values: cleaned } };
  if (opts.color) short = { ...short, color: opts.color };
  return short;
}

/**
 * The text and cards of a template without its pictures and sound: what can be dropped on any timeline,
 * over whatever is there (no media is asked for). Slots take their starting values. Times are those of the
 * template, the earliest at 0; each item is new (own id, no slot handle) so it can be moved and edited freely.
 */
export function templateOverlay(template: Template, values: SlotValues, opts: FillOptions): TextItem[] {
  const short = instantiateTemplate(template, values, opts);
  const items = short.tracks
    .flatMap((t) => t.items)
    .filter((it): it is TextItem => it.type === 'text')
    .sort((a, b) => a.start - b.start);
  const first = items[0]?.start ?? 0;
  return items.map((it) => {
    const { slotId: _slot, ...rest } = it;
    return { ...rest, id: createId(), start: it.start - first } as TextItem;
  });
}

/** Does the template have anything that can be dropped on its own (text or a card)? */
export const hasOverlay = (template: Template): boolean => template.short.tracks.some((t) => t.items.some((it) => it.type === 'text'));

/** Slots whose items are still in the short (the ones that can be edited again). */
export function liveSlots(short: Short, template: Template): Slot[] {
  const handles = new Set<string>();
  for (const t of short.tracks) for (const it of t.items) if (it.slotId) handles.add(it.slotId);
  return template.slots.filter((s) => slotTargets(s).some((t) => t.item === '@short' || handles.has(t.item)));
}

// ---------------------------------------------------------------------------------------------
// Short → template
// ---------------------------------------------------------------------------------------------

export interface SaveTemplateOptions {
  id: string;
  name: string;
  description?: string;
  media: MediaLookup;
}

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'item';

/** A template from a short the user made: media become slots, and so do texts and card fields. */
export function shortToTemplate(short: Short, opts: SaveTemplateOptions): Template {
  let source = structuredClone(short) as Short;
  delete source.templateRef;
  delete source.profileRef;
  const slots: Slot[] = [];
  const stretch: string[] = [];
  const total = Math.max(1, ...source.tracks.flatMap((t) => t.items.map((it) => it.start + it.duration)));
  const mediaHandles = new Map<string, string>(); // linkGroupId or item id → handle
  let nVideo = 0;
  let nAudio = 0;
  let nImage = 0;
  let nText = 0;
  let nCard = 0;
  let mainSlot: string | null = null;
  let mainLen = 0;
  source = mapTracks(source, (it) => {
    if (it.type === 'video' || it.type === 'audio') {
      const key = it.linkGroupId ?? it.id;
      let handle = it.slotId ?? mediaHandles.get(key);
      const info = opts.media(it.mediaId);
      const kind = info?.kind ?? it.type;
      if (!handle) {
        handle =
          kind === 'image'
            ? `image-${nImage + 1}`
            : kind === 'audio' || (it.type === 'audio' && !it.linkGroupId)
              ? `audio-${nAudio + 1}`
              : `video-${nVideo + 1}`;
        mediaHandles.set(key, handle);
      }
      if (!slots.some((x) => x.id === handle)) {
        const isImage = kind === 'image';
        const isAudio = !isImage && (kind === 'audio' || (it.type === 'audio' && !it.linkGroupId));
        const label = isImage ? `Image ${++nImage}` : isAudio ? `Audio ${++nAudio}` : `Video ${++nVideo}`;
        slots.push({
          id: handle,
          label,
          type: 'media',
          accept: isImage ? 'image' : isAudio ? 'audio' : 'video',
          optional: false,
          group: 'Media',
          targets: [],
        });
        if (!isImage && !isAudio && it.duration > mainLen) {
          mainLen = it.duration;
          mainSlot = handle;
        }
      }
      if (it.start === 0 && it.duration >= total * 0.95 && !stretch.includes(handle)) stretch.push(handle);
      return { ...it, slotId: handle, mediaId: `slot:${handle}`, sourceIn: 0 };
    }
    if (it.type === 'text') {
      if (it.card) {
        const handle = it.slotId ?? `card-${++nCard}`;
        const def = cardDef(it.card.kind);
        const data = cardData(it.card);
        for (const field of def?.fields ?? []) {
          const base = {
            id: `${handle}-${slug(field.key)}`,
            label: `${def?.name ?? 'Card'}: ${field.label}`,
            optional: false,
            group: def?.name,
            hint: field.hint,
          };
          const targets = [{ item: handle, path: `card.data.${field.key}` }];
          const v = data[field.key];
          if (field.type === 'text' || field.type === 'longtext')
            slots.push({ ...base, type: 'text', default: String(v ?? ''), multiline: field.type === 'longtext', maxLength: 400, targets });
          else if (field.type === 'lines')
            slots.push({ ...base, type: 'lines', default: Array.isArray(v) ? (v as string[]) : [], maxLines: 20, targets });
          else if (field.type === 'number')
            slots.push({
              ...base,
              type: 'number',
              default: Number(v),
              min: field.min ?? 0,
              max: field.max ?? 100,
              step: field.step ?? 1,
              targets,
            });
          else if (field.type === 'select')
            slots.push({ ...base, type: 'select', default: String(v), options: [...(field.options ?? [])], targets });
          else if (field.type === 'color') slots.push({ ...base, type: 'color', default: String(v), targets });
          else if (field.type === 'toggle') slots.push({ ...base, type: 'toggle', default: Boolean(v), targets });
        }
        if (it.start === 0 && it.duration >= total * 0.95) stretch.push(handle);
        return { ...it, slotId: handle };
      }
      const handle = it.slotId ?? `text-${++nText}`;
      const snippet = it.content.replace(/\s+/g, ' ').trim().slice(0, 24);
      slots.push({
        id: handle,
        label: `Text ${nText || 1}${snippet ? `: ${snippet}` : ''}`.slice(0, 60),
        type: 'text',
        default: it.content,
        multiline: it.content.includes('\n') || it.content.length > 40,
        maxLength: 400,
        optional: false,
        targets: [{ item: handle, path: 'content' }],
      });
      return { ...it, slotId: handle };
    }
    return it;
  });
  const timing: TemplateTiming = mainSlot
    ? { mode: 'media', slot: mainSlot, min: Math.min(3_000_000, total), max: Math.max(secondsToMicros(180), total), stretch, tail: [] }
    : { mode: 'fixed', duration: total, stretch, tail: [] };
  // Slot ids must be unique.
  const seen = new Set<string>();
  const unique = slots.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
  return TemplateSchema.parse({
    id: opts.id,
    name: opts.name,
    category: 'custom',
    description: opts.description ?? '',
    tags: ['custom'],
    version: 1,
    timing,
    short: { ...source, name: opts.name },
    slots: unique,
  });
}

/** Does a text item draw a card? */
export const isCardItem = (item: Item): item is TextItem & { card: NonNullable<TextItem['card']> } => item.type === 'text' && !!item.card;

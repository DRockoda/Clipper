import { z } from 'zod';
import { defaultCardData } from './cards';
import { createId } from './ids';
import { createTrack, newTextItem } from './project';
import {
  EffectSchema,
  TextAnimationSchema,
  TextStyleSchema,
  type Canvas,
  type CardValue,
  type Short,
  type TextAnimation,
  type TextItem,
  type TextStyle,
} from './schema/project';
import type { Micros } from './time';
import { itemEnd, withTracks } from './timeline';

// ---------------------------------------------------------------------------------------------
// Safe areas and placement presets
// ---------------------------------------------------------------------------------------------

/** Margins (fractions of the frame) that app buttons and captions cover. */
export interface SafeArea {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * Vertical shorts: TikTok, Reels and Shorts put the caption and account name in the bottom fifth
 * and the like/comment/share column on the right. Other shapes only keep a small margin.
 */
export const SAFE_AREA_VERTICAL: SafeArea = { top: 0.08, bottom: 0.2, left: 0.06, right: 0.14 };
export const SAFE_AREA_OTHER: SafeArea = { top: 0.05, bottom: 0.05, left: 0.05, right: 0.05 };

export function safeArea(canvas: Pick<Canvas, 'width' | 'height'>): SafeArea {
  return canvas.height / canvas.width > 1.5 ? SAFE_AREA_VERTICAL : SAFE_AREA_OTHER;
}

export type PlacementId = 'top' | 'upper-third' | 'center' | 'lower-third' | 'bottom';

export const PLACEMENTS: ReadonlyArray<{ id: PlacementId; label: string; hint: string }> = [
  { id: 'top', label: 'Top', hint: 'Hook titles, under the status bar' },
  { id: 'upper-third', label: 'Upper third', hint: 'Above faces' },
  { id: 'center', label: 'Centre', hint: 'Big statements' },
  { id: 'lower-third', label: 'Lower third', hint: 'Names and labels' },
  { id: 'bottom', label: 'Bottom', hint: 'Subtitles, just above the app caption' },
];

/**
 * Where a placement puts a text block's centre (fractions of the frame). Inside the safe area,
 * horizontally centred on the frame (the right-hand button column only narrows the wrap width).
 */
export function placementFor(id: PlacementId, canvas: Pick<Canvas, 'width' | 'height'>): { x: number; y: number } {
  const s = safeArea(canvas);
  const top = s.top;
  const bottom = 1 - s.bottom;
  const span = bottom - top;
  const y = {
    top: top + span * 0.1,
    'upper-third': top + span * 0.28,
    center: 0.5,
    'lower-third': top + span * 0.74,
    bottom: top + span * 0.92,
  }[id];
  return { x: 0.5, y: Math.round(y * 1000) / 1000 };
}

/** Widest a centred text block may wrap and stay clear of the side margins. */
export function safeMaxWidth(canvas: Pick<Canvas, 'width' | 'height'>): number {
  const s = safeArea(canvas);
  return Math.round((1 - 2 * Math.max(s.left, s.right)) * 100) / 100;
}

// ---------------------------------------------------------------------------------------------
// Text library
// ---------------------------------------------------------------------------------------------

export type TextCategory = 'hook' | 'subtitle' | 'lower-third' | 'callout' | 'animated' | 'editorial' | 'impact';

export const TEXT_CATEGORIES: ReadonlyArray<{ id: TextCategory; label: string }> = [
  { id: 'hook', label: 'Hook titles' },
  { id: 'subtitle', label: 'Subtitles' },
  { id: 'lower-third', label: 'Lower thirds' },
  { id: 'callout', label: 'Callouts' },
  { id: 'animated', label: 'Animated' },
  { id: 'editorial', label: 'Serif and editorial' },
  { id: 'impact', label: 'Impact and glow' },
];

export interface TextPreset {
  id: string;
  name: string;
  category: TextCategory;
  /** Sample words shown in the library and used for the new item. */
  content: string;
  style: Partial<TextStyle>;
  animation?: Partial<TextAnimation>;
  placement: PlacementId;
  rotation?: number;
  duration: Micros;
}

const anim = (type: string, duration: Micros) => ({ type, duration });

export const TEXT_PRESETS: readonly TextPreset[] = [
  // Hook titles
  {
    id: 'hook-bold',
    name: 'Bold hook',
    category: 'hook',
    content: 'WAIT FOR IT',
    style: { font: 'Montserrat', weight: 900, size: 112, uppercase: true, strokes: [{ color: '#000000', width: 10 }], highlightWords: [2] },
    animation: { in: anim('pop', 350_000) },
    placement: 'top',
    duration: 3_000_000,
  },
  {
    id: 'hook-boxed',
    name: 'Boxed hook',
    category: 'hook',
    content: 'Nobody tells you this',
    style: { font: 'Poppins', weight: 800, size: 80, color: '#111111', box: { color: '#ffffff', opacity: 1, padding: 26, radius: 18 } },
    animation: { in: anim('slide', 400_000) },
    placement: 'upper-third',
    duration: 3_000_000,
  },
  {
    id: 'hook-gradient',
    name: 'Gradient hook',
    category: 'hook',
    content: 'THIS CHANGED EVERYTHING',
    style: {
      font: 'Anton',
      weight: 400,
      size: 124,
      uppercase: true,
      gradient: { from: '#ffe259', to: '#ff7a18', angle: 90 },
      shadow: { color: '#000000', blur: 18, x: 0, y: 6 },
      lineHeight: 1,
    },
    animation: { in: anim('scale-up', 400_000) },
    placement: 'top',
    duration: 3_000_000,
  },
  {
    id: 'hook-condensed',
    name: 'Condensed',
    category: 'hook',
    content: 'THE 3 SECOND RULE',
    style: {
      font: 'Bebas Neue',
      weight: 400,
      size: 140,
      letterSpacing: 0.04,
      strokes: [{ color: '#000000', width: 8 }],
      highlightWords: [1, 2],
    },
    animation: { in: anim('word-by-word', 600_000) },
    placement: 'top',
    duration: 3_000_000,
  },
  // Subtitles
  {
    id: 'sub-clean',
    name: 'Clean',
    category: 'subtitle',
    content: 'and that is why it works',
    style: { font: 'Inter', weight: 700, size: 62, strokes: [{ color: '#000000', width: 7 }] },
    placement: 'bottom',
    duration: 2_000_000,
  },
  {
    id: 'sub-boxed',
    name: 'Boxed',
    category: 'subtitle',
    content: 'and that is why it works',
    style: { font: 'Inter', weight: 600, size: 56, box: { color: '#000000', opacity: 0.62, padding: 18, radius: 12 } },
    placement: 'bottom',
    duration: 2_000_000,
  },
  {
    id: 'sub-highlight',
    name: 'Highlight',
    category: 'subtitle',
    content: 'THIS IS THE PART',
    style: { font: 'Montserrat', weight: 900, size: 76, uppercase: true, strokes: [{ color: '#000000', width: 9 }], highlightWords: [3] },
    placement: 'bottom',
    duration: 2_000_000,
  },
  {
    id: 'sub-pill',
    name: 'Highlight box',
    category: 'subtitle',
    content: 'you need to see this',
    style: {
      font: 'Poppins',
      weight: 800,
      size: 64,
      strokes: [{ color: '#000000', width: 6 }],
      highlightWords: [4],
      highlight: { color: '#ffffff', box: '#6e4fff' },
    },
    placement: 'bottom',
    duration: 2_000_000,
  },
  // Lower thirds
  {
    id: 'lt-name',
    name: 'Name tag',
    category: 'lower-third',
    content: 'Alex Rivera · Chef',
    style: { font: 'Poppins', weight: 700, size: 54, box: { color: '#6e4fff', opacity: 1, padding: 20, radius: 10 } },
    animation: { in: anim('slide', 400_000), out: anim('fade', 300_000) },
    placement: 'lower-third',
    duration: 4_000_000,
  },
  {
    id: 'lt-label',
    name: 'Label',
    category: 'lower-third',
    content: 'STEP 1',
    style: { font: 'Archivo Black', weight: 400, size: 58, box: { color: '#f05252', opacity: 1, padding: 16, radius: 6 } },
    animation: { in: anim('pop', 300_000) },
    placement: 'lower-third',
    duration: 3_000_000,
  },
  // Callouts
  {
    id: 'callout-sticker',
    name: 'Sticker',
    category: 'callout',
    content: 'NO WAY',
    style: { font: 'Luckiest Guy', weight: 400, size: 104, color: '#ffd400', strokes: [{ color: '#000000', width: 14 }] },
    animation: { in: anim('pop', 300_000), loop: { type: 'pop', speed: 1 } },
    placement: 'center',
    rotation: -6,
    duration: 2_000_000,
  },
  {
    id: 'callout-comic',
    name: 'Comic',
    category: 'callout',
    content: 'BOOM!',
    style: {
      font: 'Bangers',
      weight: 400,
      size: 130,
      letterSpacing: 0.03,
      strokes: [{ color: '#000000', width: 12 }],
      shadow: { color: '#f05252', blur: 0, x: 8, y: 8 },
    },
    animation: { in: anim('bounce', 600_000) },
    placement: 'center',
    rotation: 4,
    duration: 2_000_000,
  },
  {
    id: 'callout-emoji',
    name: 'Emoji note',
    category: 'callout',
    content: '👉 watch this',
    style: {
      font: 'Lilita One',
      weight: 400,
      size: 78,
      box: { color: '#ffffff', opacity: 0.95, padding: 18, radius: 40 },
      color: '#111111',
    },
    animation: { in: anim('scale-up', 300_000) },
    placement: 'upper-third',
    duration: 2_500_000,
  },
  // Animated
  {
    id: 'anim-typewriter',
    name: 'Typewriter',
    category: 'animated',
    content: 'Let me explain…',
    style: { font: 'Inter', weight: 700, size: 72 },
    animation: { in: anim('typewriter', 1_000_000) },
    placement: 'center',
    duration: 3_000_000,
  },
  {
    id: 'anim-words',
    name: 'Word by word',
    category: 'animated',
    content: 'One word at a time',
    style: { font: 'Montserrat', weight: 900, size: 88, strokes: [{ color: '#000000', width: 8 }] },
    animation: { in: anim('word-by-word', 800_000) },
    placement: 'center',
    duration: 3_000_000,
  },
  {
    id: 'anim-wave',
    name: 'Wave',
    category: 'animated',
    content: 'SO SMOOTH',
    style: { font: 'Oswald', weight: 700, size: 110, color: '#7cf7ff', strokes: [{ color: '#002b36', width: 8 }] },
    animation: { in: anim('wave', 700_000), loop: { type: 'wave', speed: 1 } },
    placement: 'center',
    duration: 3_000_000,
  },
  {
    id: 'anim-bounce',
    name: 'Bounce',
    category: 'animated',
    content: 'Hello!',
    style: { font: 'Lilita One', weight: 400, size: 120, color: '#ff8fd8', strokes: [{ color: '#3b0a2a', width: 10 }] },
    animation: { in: anim('bounce', 600_000), loop: { type: 'bounce', speed: 0.8 } },
    placement: 'center',
    duration: 3_000_000,
  },
  // Serif and editorial
  {
    id: 'ed-serif-colour',
    name: 'Serif and colour',
    category: 'editorial',
    content: 'absolutely gold',
    style: {
      font: 'Playfair Display',
      weight: 700,
      italic: true,
      size: 112,
      highlightWords: [1],
      highlight: { color: '#ff8a3d', box: null },
      shadow: { color: '#000000', blur: 14, x: 0, y: 3 },
    },
    animation: { in: anim('squeeze', 500_000), out: anim('fade', 300_000) },
    placement: 'center',
    duration: 3_000_000,
  },
  {
    id: 'ed-quote-card',
    name: 'Quote card',
    category: 'editorial',
    content: '“Done is better than perfect.”',
    style: {
      font: 'Playfair Display',
      weight: 500,
      size: 72,
      lineHeight: 1.2,
      color: '#141414',
      box: { color: '#ffffff', opacity: 1, padding: 44, radius: 6 },
      maxWidth: 0.74,
    },
    animation: { in: anim('fade', 500_000), out: anim('fade', 350_000) },
    placement: 'center',
    duration: 3_500_000,
  },
  {
    id: 'ed-script',
    name: 'Script',
    category: 'editorial',
    content: 'meet dreamers',
    style: {
      font: 'Dancing Script',
      weight: 700,
      size: 140,
      highlightWords: [1],
      highlight: { color: '#ffb36b', box: null },
      shadow: { color: '#000000', blur: 14, x: 0, y: 4 },
    },
    animation: { in: anim('cascade', 800_000), out: anim('fade', 300_000) },
    placement: 'center',
    duration: 3_000_000,
  },
  // Impact and glow
  {
    id: 'im-big-word',
    name: 'Big word',
    category: 'impact',
    content: 'BUILD',
    style: { font: 'Montserrat', weight: 900, size: 230, shadow: { color: '#ffffff', blur: 26, x: 0, y: 0 } },
    animation: { in: anim('zoom-slam', 300_000), out: anim('fade', 250_000) },
    placement: 'center',
    duration: 2_500_000,
  },
  {
    id: 'im-quoted',
    name: 'Quoted',
    category: 'impact',
    content: '“WAIT”',
    style: { font: 'Archivo Black', weight: 400, size: 150, shadow: { color: '#000000', blur: 18, x: 0, y: 5 } },
    animation: { in: anim('rise', 600_000), out: anim('fade', 250_000) },
    placement: 'center',
    duration: 2_500_000,
  },
  {
    id: 'im-underlined',
    name: 'Underlined',
    category: 'impact',
    content: 'essential',
    style: { font: 'Montserrat', weight: 800, size: 160, underline: true, shadow: { color: '#000000', blur: 14, x: 0, y: 4 } },
    animation: { in: anim('rise', 600_000), out: anim('fade', 250_000) },
    placement: 'center',
    duration: 2_500_000,
  },
  {
    id: 'im-glass',
    name: 'Glass pill',
    category: 'impact',
    content: 'a weekend away',
    style: { font: 'Poppins', weight: 600, size: 72, box: { color: '#ffffff', opacity: 0.22, padding: 28, radius: 60 } },
    animation: { in: anim('scale-up', 400_000), out: anim('fade', 250_000) },
    placement: 'center',
    duration: 3_000_000,
  },
  {
    id: 'im-two-tone',
    name: 'Two-tone stack',
    category: 'impact',
    content: 'Oak Studio',
    style: {
      font: 'Poppins',
      weight: 800,
      size: 112,
      highlightWords: [1],
      highlight: { color: '#ffd400', box: null },
      shadow: { color: '#000000', blur: 14, x: 0, y: 4 },
    },
    animation: { in: anim('word-by-word', 600_000), out: anim('fade', 250_000) },
    placement: 'center',
    duration: 3_000_000,
  },
  // Places
  {
    id: 'loc-pin',
    name: 'Pin',
    category: 'lower-third',
    content: '📍 Lisbon',
    style: { font: 'Poppins', weight: 700, size: 56, box: { color: '#0f1115', opacity: 0.92, padding: 22, radius: 44 } },
    animation: { in: anim('scale-up', 350_000), out: anim('fade', 250_000) },
    placement: 'lower-third',
    duration: 3_500_000,
  },
  // Name tags
  {
    id: 'lt-spaced',
    name: 'Spaced caps',
    category: 'lower-third',
    content: 'Priya Nair',
    style: {
      font: 'Montserrat',
      weight: 700,
      size: 48,
      uppercase: true,
      letterSpacing: 0.2,
      shadow: { color: '#000000', blur: 14, x: 0, y: 3 },
    },
    animation: { in: anim('fade', 500_000), out: anim('fade', 400_000) },
    placement: 'lower-third',
    duration: 4_000_000,
  },
  {
    id: 'lt-poster',
    name: 'Poster name',
    category: 'lower-third',
    content: 'TARA LINDQVIST',
    style: { font: 'Anton', weight: 400, size: 96, uppercase: true, lineHeight: 1, shadow: { color: '#000000', blur: 14, x: 0, y: 4 } },
    animation: { in: anim('slide', 450_000), out: anim('fade', 300_000) },
    placement: 'lower-third',
    duration: 4_000_000,
  },
];

export function textPreset(id: string): TextPreset | undefined {
  return TEXT_PRESETS.find((p) => p.id === id);
}

// ---------------------------------------------------------------------------------------------
// Headlines
// ---------------------------------------------------------------------------------------------

/** A headline (a card with up to three lines in their own sizes) as it comes in the Text tab. */
export interface HeadlinePreset {
  id: string;
  name: string;
  data: Record<string, CardValue>;
  animation: Partial<TextAnimation>;
  duration: Micros;
}

export const HEADLINE_PRESETS: readonly HeadlinePreset[] = [
  {
    id: 'headline-editorial',
    name: 'Editorial',
    data: { variant: 'editorial', line1: 'The', line2: 'beauty', line3: 'of slowing down', color: '#ffffff' },
    animation: { in: anim('fade', 600_000), out: anim('fade', 350_000) },
    duration: 3_500_000,
  },
  {
    id: 'headline-statement',
    name: 'Statement',
    data: { variant: 'statement', line1: 'Stop waiting.', line2: 'Start\ncreating.', line3: '', color: '#ffffff' },
    animation: { in: anim('slide', 450_000), out: anim('fade', 300_000) },
    duration: 3_500_000,
  },
  {
    id: 'headline-classic',
    name: 'Classic',
    data: { variant: 'classic', line1: '', line2: 'Can this turn the fight around?', line3: '', color: '#ffffff', accent: '#ff3d8b' },
    animation: { in: anim('pop', 350_000), out: anim('fade', 300_000) },
    duration: 3_500_000,
  },
  {
    id: 'headline-stack',
    name: 'Stack',
    data: {
      variant: 'stack',
      line1: 'New episode',
      line2: 'Big ideas',
      line3: 'every Thursday at nine',
      color: '#ffffff',
      accent: '#ffd400',
    },
    animation: { in: anim('zoom-slam', 320_000), out: anim('fade', 300_000) },
    duration: 3_500_000,
  },
  {
    id: 'headline-script',
    name: 'Script and bold',
    data: { variant: 'script', line1: 'meet the', line2: 'dreamers', line3: '', color: '#ffffff', accent: '#ffb36b' },
    animation: { in: anim('scale-up', 450_000), out: anim('fade', 300_000) },
    duration: 3_500_000,
  },
  {
    id: 'headline-boxed',
    name: 'Boxed',
    data: { variant: 'boxed', line1: 'The rule', line2: 'Do less, but do it well.', line3: '', color: '#101114', accent: '#ff3d8b' },
    animation: { in: anim('slide', 450_000), out: anim('fade', 300_000) },
    duration: 3_500_000,
  },
];

/** A new headline item for the short's frame, in the upper part of the picture. */
export function headlineItem(preset: HeadlinePreset, options: { start: Micros; canvas: Pick<Canvas, 'width' | 'height'> }): TextItem {
  const { x, y } = placementFor('upper-third', options.canvas);
  return newTextItem({
    start: options.start,
    duration: preset.duration,
    content: preset.name,
    card: { kind: 'headline', data: { ...defaultCardData('headline'), ...preset.data } },
    animation: TextAnimationSchema.parse(preset.animation),
    transform: { x, y, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false },
  });
}

/** A new text item from a library preset (or a saved style), placed for the short's frame. */
export function textItemFromPreset(
  preset: Pick<TextPreset, 'content' | 'style' | 'animation' | 'placement' | 'rotation' | 'duration'>,
  options: { start: Micros; canvas: Pick<Canvas, 'width' | 'height'>; content?: string },
): TextItem {
  const { x, y } = placementFor(preset.placement, options.canvas);
  const style = TextStyleSchema.parse(preset.style);
  // Keep wrapped lines clear of the side margins (the right-hand buttons on vertical frames).
  style.maxWidth = Math.min(style.maxWidth, safeMaxWidth(options.canvas));
  return newTextItem({
    start: options.start,
    duration: preset.duration,
    content: options.content ?? preset.content,
    style,
    animation: TextAnimationSchema.parse(preset.animation ?? {}),
    transform: { x, y, scale: 1, rotation: preset.rotation ?? 0, opacity: 1, flipH: false, flipV: false },
  });
}

/**
 * Puts a text item on the highest video track that is free for its whole span (text belongs on
 * top of the picture), adding a new top track when none is.
 */
export function insertText(short: Short, item: TextItem): { short: Short; id: string } {
  const end = itemEnd(item);
  const free = (i: number): boolean => {
    const t = short.tracks[i]!;
    return t.kind === 'video' && !t.locked && t.items.every((x) => itemEnd(x) <= item.start || x.start >= end);
  };
  const videoIndexes = short.tracks.flatMap((t, i) => (t.kind === 'video' ? [i] : []));
  // Higher video tracks draw on top: search from the last (topmost) down, stopping at an occupied one
  // so text never lands under a clip that covers it. V1 is left for footage.
  let target = -1;
  for (let k = videoIndexes.length - 1; k >= (videoIndexes.length > 1 ? 1 : 0); k--) {
    const i = videoIndexes[k]!;
    if (free(i)) target = i;
    else break;
  }
  const tracks = [...short.tracks];
  if (target < 0) {
    const n = videoIndexes.length + 1;
    const insertAt = (videoIndexes[videoIndexes.length - 1] ?? -1) + 1;
    tracks.splice(insertAt, 0, createTrack('video', `V${n}`));
    target = insertAt;
  }
  const track = tracks[target]!;
  tracks[target] = { ...track, items: [...track.items, item].sort((a, b) => a.start - b.start) };
  return { short: withTracks(short, tracks), id: item.id };
}

// ---------------------------------------------------------------------------------------------
// Saved presets (stored by the app, not in projects)
// ---------------------------------------------------------------------------------------------

export const EffectStackPresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  effects: z.array(EffectSchema.omit({ id: true })).max(32),
});

export const TextStylePresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  style: TextStyleSchema,
  animation: TextAnimationSchema.prefault({}),
});

export const PresetsFileSchema = z.object({
  version: z.literal(1).default(1),
  effects: z.array(EffectStackPresetSchema).default([]),
  text: z.array(TextStylePresetSchema).default([]),
});

export type EffectStackPreset = z.infer<typeof EffectStackPresetSchema>;
export type TextStylePreset = z.infer<typeof TextStylePresetSchema>;
export type PresetsFile = z.infer<typeof PresetsFileSchema>;

export function newPresetId(): string {
  return createId('preset');
}

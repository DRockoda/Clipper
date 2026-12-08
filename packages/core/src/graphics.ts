import { defaultCardData } from './cards';
import { newTextItem } from './project';
import { TextAnimationSchema, type Canvas, type CardValue, type TextAnimation, type TextItem } from './schema/project';
import type { Micros } from './time';
import { placementFor, type PlacementId } from './text-presets';

/**
 * Graphics: cards that go on the short as one item (a follow card, a subscribe button, a review, a number that counts up).
 * They are drawn by the card code in render/cards.ts, so they move, scale, animate in and out and take effects like text.
 */
export interface GraphicPreset {
  id: string;
  name: string;
  group: GraphicGroup;
  kind: string;
  data: Record<string, CardValue>;
  placement: PlacementId;
  animation: Partial<TextAnimation>;
  duration: Micros;
}

export type GraphicGroup = 'social' | 'reviews' | 'data';

/** The groups of the Graphics tab. */
export const GRAPHIC_GROUPS: ReadonlyArray<{ id: GraphicGroup; label: string }> = [
  { id: 'social', label: 'Social' },
  { id: 'reviews', label: 'Reviews and quotes' },
  { id: 'data', label: 'Data' },
];

const anim = (type: string, duration: number): { type: string; duration: number } => ({ type, duration });
const IN = { in: anim('slide', 450_000), out: anim('fade', 300_000) } as const;
const POP = { in: anim('pop', 400_000), out: anim('fade', 300_000) } as const;
const FADE = { in: anim('scale-up', 500_000), out: anim('fade', 300_000) } as const;

export const GRAPHIC_PRESETS: readonly GraphicPreset[] = [
  {
    id: 'follow-following',
    name: 'Follow card',
    group: 'social',
    kind: 'follow',
    data: { state: 'following' },
    placement: 'lower-third',
    animation: IN,
    duration: 4_000_000,
  },
  {
    id: 'follow-button',
    name: 'Follow me',
    group: 'social',
    kind: 'follow',
    data: { state: 'follow', name: 'Noor Haddad', handle: '@noor.daily', followers: '3,810 followers', theme: 'light', accent: '#f97316' },
    placement: 'lower-third',
    animation: POP,
    duration: 4_000_000,
  },
  {
    id: 'subscribe-card',
    name: 'Subscribe card',
    group: 'social',
    kind: 'subscribe',
    data: { variant: 'card' },
    placement: 'lower-third',
    animation: IN,
    duration: 4_000_000,
  },
  {
    id: 'subscribe-like',
    name: 'Like and subscribe',
    group: 'social',
    kind: 'subscribe',
    data: { variant: 'like', channel: 'Tiny Kitchen', subs: '210K subscribers', accent: '#f43f5e' },
    placement: 'lower-third',
    animation: IN,
    duration: 4_000_000,
  },
  {
    id: 'subscribe-bar',
    name: 'Action bar',
    group: 'social',
    kind: 'subscribe',
    data: { variant: 'bar' },
    placement: 'bottom',
    animation: POP,
    duration: 3_500_000,
  },
  {
    id: 'subscribe-button',
    name: 'Subscribe button',
    group: 'social',
    kind: 'subscribe',
    data: { variant: 'button', theme: 'light', label: 'FOLLOW FOR MORE', accent: '#111827' },
    placement: 'bottom',
    animation: POP,
    duration: 3_500_000,
  },
  {
    id: 'review-card',
    name: 'Testimonial',
    group: 'reviews',
    kind: 'review',
    data: { variant: 'card' },
    placement: 'center',
    animation: FADE,
    duration: 5_000_000,
  },
  {
    id: 'review-bubble',
    name: 'Review bubble',
    group: 'reviews',
    kind: 'review',
    data: {
      variant: 'bubble',
      theme: 'light',
      text: 'Fast, friendly and exactly what I asked for. Would book again.',
      name: 'Luca Moretti',
      role: '5 stars · 2 days ago',
      stars: 5,
      accent: '#f59e0b',
    },
    placement: 'center',
    animation: POP,
    duration: 5_000_000,
  },
  {
    id: 'review-glass',
    name: 'Glass review',
    group: 'reviews',
    kind: 'review',
    data: {
      variant: 'glass',
      text: 'The best change I made to my morning routine this year.',
      name: 'Imani Okoro',
      role: 'Member since 2023',
      stars: 5,
    },
    placement: 'center',
    animation: FADE,
    duration: 5_000_000,
  },
  {
    id: 'review-quote',
    name: 'Big quote',
    group: 'reviews',
    kind: 'review',
    data: {
      variant: 'quote',
      text: 'Simple enough to start today, deep enough to keep for years.',
      name: 'Henrik Solberg',
      role: 'Podcast host',
      stars: 0,
      accent: '#38bdf8',
    },
    placement: 'center',
    animation: FADE,
    duration: 5_000_000,
  },
  {
    id: 'data-number',
    name: 'Counter card',
    group: 'data',
    kind: 'bignumber',
    data: {},
    placement: 'center',
    animation: POP,
    duration: 4_000_000,
  },
  {
    id: 'data-number-clear',
    name: 'Big number',
    group: 'data',
    kind: 'bignumber',
    data: { value: 1.8, decimals: 1, prefix: '$', suffix: 'M', label: 'raised in the first year', theme: 'clear', accent: '#ffffff' },
    placement: 'center',
    animation: { in: anim('zoom-slam', 350_000), out: anim('fade', 300_000) },
    duration: 4_000_000,
  },
  {
    id: 'data-percent',
    name: 'Percent bar',
    group: 'data',
    kind: 'percent',
    data: {},
    placement: 'center',
    animation: IN,
    duration: 4_000_000,
  },
  {
    id: 'data-bars',
    name: 'Bar chart',
    group: 'data',
    kind: 'bars',
    data: {},
    placement: 'center',
    animation: FADE,
    duration: 5_000_000,
  },
  {
    id: 'data-gauge',
    name: 'Gauge',
    group: 'data',
    kind: 'gauge',
    data: {},
    placement: 'center',
    animation: POP,
    duration: 4_000_000,
  },
];

/** A new graphic item for the short's frame. */
export function graphicItem(preset: GraphicPreset, options: { start: Micros; canvas: Pick<Canvas, 'width' | 'height'> }): TextItem {
  const { x, y } = placementFor(preset.placement, options.canvas);
  return newTextItem({
    start: options.start,
    duration: preset.duration,
    content: preset.name,
    card: { kind: preset.kind, data: { ...defaultCardData(preset.kind), ...preset.data } },
    animation: TextAnimationSchema.parse(preset.animation),
    transform: { x, y, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false },
  });
}

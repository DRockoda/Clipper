/**
 * Social post cards with a picture or video area (X, Instagram, Threads, LinkedIn). The card is drawn as one picture
 * (render/cards.ts); the video goes in a window laid over its media area, so where that area is must be known without
 * drawing. It is: every card reserves a fixed number of text lines (`textLines`), so the sizes below are exact, in
 * pixels of a 1080-wide frame. The drawing code and the templates both read them from here.
 */

export const POST_KINDS = [
  'post-x',
  'post-instagram',
  'post-threads',
  'post-linkedin',
  'post-hook',
  'post-podcast',
  'post-news',
  'post-quote',
  'post-phone',
  'post-glow',
  'post-terminal',
  'post-youtube',
  'post-comment',
] as const;
export type PostKind = (typeof POST_KINDS)[number];

export const POST_CARD_WIDTH = 940;

/** The gallery looks are drawn a little larger than their natural width, so the video keeps 40 px beside it on a 1080-wide frame. */
export const POST_LOOK_SCALE = 1000 / 940;

export interface PostGeometry {
  /** Height of the card, without its shadow. */
  height: number;
  /** The picture or video area. */
  media: { x: number; y: number; width: number; height: number };
  /** Corner radius of the media area. */
  mediaRadius: number;
  /** Left edge, width and top of the block of text, and the height of one line of it. */
  bodyX: number;
  bodyWidth: number;
  bodyTop: number;
  lineHeight: number;
}

/** What the sizes are made of: `height = fixed + perLine × lines`, and the media area starts at `mediaTop + mediaPerLine × lines`. */
interface Plan {
  fixed: number;
  perLine: number;
  mediaTop: number;
  mediaPerLine: number;
  media: { x: number; width: number; height: number };
  mediaRadius: number;
  bodyX: number;
  bodyWidth: number;
  bodyTop: number;
  lineHeight: number;
}

const PLANS: Record<PostKind, Plan> = {
  // Header, the text, a 16:9 picture, the time, a rule and the likes row.
  'post-x': {
    fixed: 858,
    perLine: 60,
    mediaTop: 180,
    mediaPerLine: 60,
    media: { x: 40, width: 860, height: 484 },
    mediaRadius: 28,
    bodyX: 40,
    bodyWidth: 860,
    bodyTop: 158,
    lineHeight: 60,
  },
  // Header, a square picture edge to edge, the icons, the likes and the caption under it.
  'post-instagram': {
    fixed: 1296,
    perLine: 46,
    mediaTop: 120,
    mediaPerLine: 0,
    media: { x: 0, width: 940, height: 940 },
    mediaRadius: 0,
    bodyX: 32,
    bodyWidth: 876,
    bodyTop: 1212,
    lineHeight: 46,
  },
  // Avatar and thread line on the left, the text, a 4:3 picture and the icons.
  'post-threads': {
    fixed: 865,
    perLine: 50,
    mediaTop: 108,
    mediaPerLine: 50,
    media: { x: 136, width: 764, height: 573 },
    mediaRadius: 28,
    bodyX: 136,
    bodyWidth: 764,
    bodyTop: 88,
    lineHeight: 50,
  },
  // Header, the text, a 16:9 picture edge to edge, the reactions and the action row.
  'post-linkedin': {
    fixed: 873,
    perLine: 52,
    mediaTop: 182,
    mediaPerLine: 52,
    media: { x: 0, width: 940, height: 529 },
    mediaRadius: 0,
    bodyX: 40,
    bodyWidth: 860,
    bodyTop: 162,
    lineHeight: 52,
  },
  // A bold hook: a badge, the handle, a punchy line and a wide picture.
  'post-hook': {
    fixed: 709,
    perLine: 76,
    mediaTop: 160,
    mediaPerLine: 76,
    media: { x: 0, width: 940, height: 529 },
    mediaRadius: 24,
    bodyX: 0,
    bodyWidth: 940,
    bodyTop: 128,
    lineHeight: 76,
  },
  // Show and episode pills, the hosts, the title and a wide picture.
  'post-podcast': {
    fixed: 703,
    perLine: 70,
    mediaTop: 150,
    mediaPerLine: 70,
    media: { x: 0, width: 940, height: 529 },
    mediaRadius: 22,
    bodyX: 0,
    bodyWidth: 940,
    bodyTop: 124,
    lineHeight: 70,
  },
  // A breaking-news badge, the headline, a wide picture and the ticker bar under it.
  'post-news': {
    fixed: 713,
    perLine: 68,
    mediaTop: 100,
    mediaPerLine: 68,
    media: { x: 0, width: 940, height: 529 },
    mediaRadius: 0,
    bodyX: 0,
    bodyWidth: 940,
    bodyTop: 80,
    lineHeight: 68,
  },
  // Big quote marks, the quote, who said it and a wide picture.
  'post-quote': {
    fixed: 769,
    perLine: 72,
    mediaTop: 220,
    mediaPerLine: 72,
    media: { x: 0, width: 940, height: 529 },
    mediaRadius: 6,
    bodyX: 20,
    bodyWidth: 900,
    bodyTop: 150,
    lineHeight: 72,
  },
  // A tall phone (its height does not change with the caption): status bar and island, a caption, the picture and the home bar.
  'post-phone': {
    fixed: 1600,
    perLine: 0,
    mediaTop: 498,
    mediaPerLine: 60,
    media: { x: 40, width: 860, height: 484 },
    mediaRadius: 36,
    bodyX: 60,
    bodyWidth: 820,
    bodyTop: 460,
    lineHeight: 60,
  },
  // A glowing glass card: a tag, the text and the picture.
  'post-glow': {
    fixed: 664,
    perLine: 64,
    mediaTop: 140,
    mediaPerLine: 64,
    media: { x: 40, width: 860, height: 484 },
    mediaRadius: 28,
    bodyX: 40,
    bodyWidth: 860,
    bodyTop: 100,
    lineHeight: 64,
  },
  // A terminal window: title bar, the prompt, the text and the picture.
  'post-terminal': {
    fixed: 684,
    perLine: 54,
    mediaTop: 160,
    mediaPerLine: 54,
    media: { x: 40, width: 860, height: 484 },
    mediaRadius: 10,
    bodyX: 40,
    bodyWidth: 860,
    bodyTop: 124,
    lineHeight: 54,
  },
  // A channel header, the hook and a wide picture.
  'post-youtube': {
    fixed: 709,
    perLine: 62,
    mediaTop: 150,
    mediaPerLine: 62,
    media: { x: 0, width: 940, height: 529 },
    mediaRadius: 22,
    bodyX: 0,
    bodyWidth: 940,
    bodyTop: 130,
    lineHeight: 62,
  },
  // A comment sticker (avatar, name, likes and the comment) above a wide picture.
  'post-comment': {
    fixed: 733,
    perLine: 44,
    mediaTop: 184,
    mediaPerLine: 44,
    media: { x: 0, width: 940, height: 529 },
    mediaRadius: 24,
    bodyX: 120,
    bodyWidth: 780,
    bodyTop: 124,
    lineHeight: 44,
  },
};

/**
 * The same cards drawn flat on the background (no box, text and video running nearly edge to edge): only the three social
 * looks of the gallery have it (`flat` in the card's data).
 */
const FLAT_PLANS: Partial<Record<PostKind, Plan>> = {
  // Avatar, name and handle on one row, the text and a 16:9 video; nothing under it.
  'post-x': {
    fixed: 659,
    perLine: 60,
    mediaTop: 130,
    mediaPerLine: 60,
    media: { x: 0, width: 940, height: 529 },
    mediaRadius: 20,
    bodyX: 20,
    bodyWidth: 900,
    bodyTop: 108,
    lineHeight: 60,
  },
  // The same header as X: name with a check and "threads.net" under it.
  'post-threads': {
    fixed: 659,
    perLine: 50,
    mediaTop: 130,
    mediaPerLine: 50,
    media: { x: 0, width: 940, height: 529 },
    mediaRadius: 20,
    bodyX: 20,
    bodyWidth: 900,
    bodyTop: 108,
    lineHeight: 50,
  },
  'post-linkedin': {
    fixed: 711,
    perLine: 52,
    mediaTop: 182,
    mediaPerLine: 52,
    media: { x: 0, width: 940, height: 529 },
    mediaRadius: 20,
    bodyX: 20,
    bodyWidth: 900,
    bodyTop: 162,
    lineHeight: 52,
  },
};

export function isPostKind(kind: string): kind is PostKind {
  return (POST_KINDS as readonly string[]).includes(kind);
}

export function postGeometry(kind: PostKind, textLines: number, flat = false): PostGeometry {
  const p = (flat ? FLAT_PLANS[kind] : undefined) ?? PLANS[kind];
  const lines = Math.max(1, Math.round(textLines));
  return {
    height: p.fixed + p.perLine * lines,
    media: { x: p.media.x, y: p.mediaTop + p.mediaPerLine * lines, width: p.media.width, height: p.media.height },
    mediaRadius: p.mediaRadius,
    bodyX: p.bodyX,
    bodyWidth: p.bodyWidth,
    bodyTop: p.bodyTop,
    lineHeight: p.lineHeight,
  };
}

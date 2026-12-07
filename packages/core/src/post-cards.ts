/**
 * Social post cards with a picture or video area (X, Instagram, Threads, LinkedIn). The card is drawn as one picture
 * (render/cards.ts); the video goes in a window laid over its media area, so where that area is must be known without
 * drawing. It is: every card reserves a fixed number of text lines (`textLines`), so the sizes below are exact, in
 * pixels of a 1080-wide frame. The drawing code and the templates both read them from here.
 */

export const POST_KINDS = ['post-x', 'post-instagram', 'post-threads', 'post-linkedin'] as const;
export type PostKind = (typeof POST_KINDS)[number];

export const POST_CARD_WIDTH = 940;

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
};

export function isPostKind(kind: string): kind is PostKind {
  return (POST_KINDS as readonly string[]).includes(kind);
}

export function postGeometry(kind: PostKind, textLines: number): PostGeometry {
  const p = PLANS[kind];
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

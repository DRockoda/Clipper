import { z } from 'zod';

/**
 * Project file schema, version 5 (docs/SPEC.md §8.3). v2 added keyframes, effects, transitions,
 * text styling and audio processing; v3 added speaker layouts on video clips; v4 added slot tags,
 * card faces on text items and the template / profile a short came from; v5 adds masks on video
 * clips and the mask scope of an effect. Every new field has a default, so older files read as
 * the current version.
 *
 * Fields are added in later stages; any change old files can't satisfy needs a new schema version
 * plus a migration in `../migrations.ts`. Times are integer microseconds on the short's frame grid.
 * Machine-specific data (cache paths, thumbnails) is never stored here: it is rebuilt from the
 * media cache by fingerprint.
 */

export const CURRENT_PROJECT_SCHEMA_VERSION = 7;

export const RationalSchema = z.object({
  num: z.number().int().positive(),
  den: z.number().int().positive(),
});

export const RectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});

export const MediaOriginSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('file'),
    path: z.string().min(1),
    /** Path relative to the project file, used to relink when a project folder moves. */
    relPath: z.string().optional(),
  }),
  z.object({
    type: z.literal('url'),
    url: z.url(),
    site: z.enum(['youtube', 'twitch', 'kick']),
    /** Seconds into the original video, when only a section was downloaded. */
    section: z.object({ start: z.number().nonnegative(), end: z.number().positive() }).optional(),
    /** Where the download was saved. */
    path: z.string().optional(),
    /** Path relative to the project file (as for local files). */
    relPath: z.string().optional(),
    title: z.string().optional(),
    uploader: z.string().optional(),
    /** Chapters and YouTube's "most replayed" heatmap, re-timed to the downloaded part (seconds). */
    chapters: z
      .array(z.object({ start: z.number().nonnegative(), end: z.number().nonnegative(), title: z.string() }))
      .max(500)
      .optional(),
    heatmap: z
      .array(z.object({ start: z.number().nonnegative(), end: z.number().nonnegative(), value: z.number().min(0).max(1) }))
      .max(2000)
      .optional(),
  }),
]);

/** The file a media item reads from: a local file, or a downloaded link. Null for a link not downloaded. */
export function mediaFilePath(origin: z.infer<typeof MediaOriginSchema>): string | null {
  return origin.type === 'file' ? origin.path : (origin.path ?? null);
}

/** Who made a track from the music and sound-effect browser, and under what licence (SPEC §6.13). */
export const MusicCreditSchema = z.object({
  /** The track's id at its source (Openverse). */
  trackId: z.string().min(1).max(100),
  kind: z.enum(['music', 'sfx']),
  title: z.string().max(300),
  creator: z.string().max(300).optional(),
  creatorUrl: z.string().max(600).optional(),
  /** Licence code as Openverse gives it: cc0, pdm, by, by-sa, by-nc, by-nd, by-nc-sa, by-nc-nd. */
  licence: z.string().min(1).max(20),
  licenceVersion: z.string().max(10).optional(),
  licenceUrl: z.string().max(600).optional(),
  /** Where the track lives on the site it came from. */
  landingUrl: z.string().max(600).optional(),
  source: z.string().max(60).optional(),
});

export const MediaAssetSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['video', 'audio', 'image']),
  name: z.string(),
  origin: MediaOriginSchema,
  /** size + mtime + partial content hash; keys the media cache and helps relinking. */
  fingerprint: z.string().min(1),
  durationMicros: z.number().int().nonnegative(),
  /** Display size (after rotation). */
  width: z.number().int().nonnegative().default(0),
  height: z.number().int().nonnegative().default(0),
  fps: RationalSchema.optional(),
  hasVideo: z.boolean(),
  hasAudio: z.boolean(),
  /** Set for tracks added from the music and sound-effect browser. */
  credit: MusicCreditSchema.optional(),
});

/**
 * Where a visual layer sits. Position is the layer centre as a fraction of the canvas (0.5, 0.5 is
 * the middle), so layouts survive canvas changes. Scale 1 = the size the fit mode gives.
 */
export const TransformSchema = z.object({
  x: z.number(),
  y: z.number(),
  scale: z.number().positive(),
  /** Degrees, clockwise. */
  rotation: z.number(),
  opacity: z.number().min(0).max(1),
  flipH: z.boolean(),
  flipV: z.boolean(),
});

/** Fractions of the source trimmed from each edge. */
export const CropSchema = z.object({
  left: z.number().min(0).max(1),
  top: z.number().min(0).max(1),
  right: z.number().min(0).max(1),
  bottom: z.number().min(0).max(1),
});

export const FitModeSchema = z.enum(['fill', 'fit', 'blur-fill']);

export const DEFAULT_TRANSFORM = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false } as const;
export const DEFAULT_CROP = { left: 0, top: 0, right: 0, bottom: 0 } as const;

// ---------------------------------------------------------------------------------------------
// Keyframes, effects, transitions
// ---------------------------------------------------------------------------------------------

/** How a value travels from one keyframe to the next. */
export const EaseSchema = z.enum(['linear', 'hold', 'ease-in', 'ease-out', 'ease-in-out']);

export const KeyframeSchema = z.object({
  /**
   * Microseconds from the item's start. Keyframes stay with the picture they were set on: trimming
   * the start shifts them, so some can sit before 0 or after the end (out of view until untrimmed).
   */
  t: z.number().int(),
  v: z.number(),
  ease: EaseSchema.default('linear'),
});

/**
 * Keyframes per animated property, keyed by property path: 'transform.x', 'crop.left',
 * 'volumeDb', 'pan', 'effects.<effectId>.<param>'. A property with keyframes ignores its static
 * value; one with none uses it.
 */
export const KeyframesSchema = z.record(z.string(), z.array(KeyframeSchema));

export const ParamValueSchema = z.union([z.number(), z.string(), z.boolean()]);
export const ParamsSchema = z.record(z.string(), ParamValueSchema);

/** Where an effect works: the whole picture, only inside the clip's masks, or only outside them. */
export const EffectScopeSchema = z.enum(['all', 'inside', 'outside']);

/** One entry in a clip's effect stack. `type` is an effect registry key (SPEC §9.2). */
export const EffectSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  enabled: z.boolean().default(true),
  /** Pixel effects can be limited to the inside or the outside of the clip's masks (SPEC §6.7). */
  scope: EffectScopeSchema.default('all'),
  /** Missing params take the registry default. */
  params: ParamsSchema.default({}),
});

/**
 * A transition on the cut between two adjacent items of one track. `center` straddles the cut;
 * `start` begins at the cut (the outgoing clip plays on); `end` finishes at it (the incoming clip
 * starts early). Where a clip has no media beyond its edge, its edge frame holds.
 */
export const TransitionSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  fromId: z.string().min(1),
  toId: z.string().min(1),
  duration: z.number().int().positive(),
  alignment: z.enum(['center', 'start', 'end']).default('center'),
  /**
   * Set when the transition is on the free start ('in') or end ('out') of a clip rather than on a cut: the picture or sound
   * comes from, or goes to, nothing (so whatever lies under it shows). `fromId` and `toId` are then both that clip.
   */
  edge: z.enum(['in', 'out']).optional(),
  params: ParamsSchema.default({}),
});

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

export const TextStrokeSchema = z.object({ color: z.string(), width: z.number().nonnegative() });

export const TextStyleSchema = z.object({
  /** Font family name (bundled or system). */
  font: z.string().default('Montserrat'),
  weight: z.number().int().min(100).max(900).default(800),
  /** Pixels on a 1080-wide canvas; scaled with the canvas. */
  size: z.number().positive().default(96),
  color: z.string().default('#ffffff'),
  /** Replaces `color` when set. Angle in degrees, 90 = top to bottom. */
  gradient: z.object({ from: z.string(), to: z.string(), angle: z.number() }).nullable().default(null),
  uppercase: z.boolean().default(false),
  italic: z.boolean().default(false),
  underline: z.boolean().default(false),
  /** Em units. */
  letterSpacing: z.number().default(0),
  lineHeight: z.number().positive().default(1.1),
  align: z.enum(['left', 'center', 'right']).default('center'),
  /** Wrap width as a fraction of the canvas width. */
  maxWidth: z.number().positive().max(1).default(0.86),
  /** Outlines, drawn outermost first. Widths in pixels on a 1080-wide canvas. */
  strokes: z.array(TextStrokeSchema).default([]),
  shadow: z.object({ color: z.string(), blur: z.number().nonnegative(), x: z.number(), y: z.number() }).nullable().default(null),
  box: z
    .object({ color: z.string(), opacity: z.number().min(0).max(1), padding: z.number().nonnegative(), radius: z.number().nonnegative() })
    .nullable()
    .default(null),
  /** Words (by index, counting from 0) drawn in the highlight style. */
  highlightWords: z.array(z.number().int().nonnegative()).default([]),
  highlight: z.object({ color: z.string().default('#ffd400'), box: z.string().nullable().default(null) }).prefault({}),
});

/** In/out play once at the item's edges; loop repeats while it's on screen. Types are text-animation registry keys. */
export const TextAnimationSchema = z.object({
  in: z.object({ type: z.string(), duration: z.number().int().positive() }).nullable().default(null),
  out: z.object({ type: z.string(), duration: z.number().int().positive() }).nullable().default(null),
  loop: z
    .object({ type: z.string(), speed: z.number().positive().default(1) })
    .nullable()
    .default(null),
});

const ItemBaseSchema = z.object({
  id: z.string().min(1),
  /** Position on the timeline. */
  start: z.number().int().nonnegative(),
  duration: z.number().int().positive(),
  /** Items sharing a link group move and trim together (a clip's video and its audio). */
  linkGroupId: z.string().optional(),
  /** Template slot handle: slots fill the items that carry their handle (SPEC §6.10). */
  slotId: z.string().min(1).max(60).optional(),
});

const SourceFields = {
  mediaId: z.string().min(1),
  /** Offset into the source. */
  sourceIn: z.number().int().nonnegative(),
  speed: z.number().positive().default(1),
};

// ---------------------------------------------------------------------------------------------
// Speaker layouts (SPEC §6.6): one source frame drawn as several regions
// ---------------------------------------------------------------------------------------------

export const LayoutModeSchema = z.enum(['single', 'stack', 'stack3', 'side', 'pip', 'grid3', 'grid4', 'custom']);

/**
 * One window onto the source. `src` is the part of the source frame shown and `dst` is where it
 * lands on the canvas; both are fractions (of the source frame, of the canvas), so a layout
 * survives a change of canvas size. Both can be keyframed, with paths 'layout.<regionId>.src.x',
 * '…dst.width' and so on (see keyframes.ts).
 */
export const RegionSchema = z.object({
  id: z.string().min(1),
  name: z.string().default(''),
  src: RectSchema,
  dst: RectSchema,
  /** Corner radius in pixels on a 1080-wide canvas. */
  radius: z.number().nonnegative().default(0),
  border: z.object({ width: z.number().nonnegative(), color: z.string() }).nullable().default(null),
  /** Soft drop shadow behind the region. */
  shadow: z.boolean().default(false),
});

/** What fills the canvas behind the regions. */
export const LayoutBackgroundSchema = z.discriminatedUnion('type', [
  /** The source frame, enlarged and blurred. */
  z.object({
    type: z.literal('blur'),
    dim: z.number().min(0).max(1).default(0.25),
    /** How strongly it is blurred (0 sharp, 1 very soft; 0.5 is the usual look) and how far it is enlarged (1 = just covering the frame). */
    amount: z.number().min(0).max(1).default(0.5),
    zoom: z.number().min(1).max(3).default(1),
  }),
  z.object({ type: z.literal('color'), color: z.string().default('#000000') }),
  z.object({
    type: z.literal('gradient'),
    from: z.string().default('#1b1b2f'),
    to: z.string().default('#6e4fff'),
    angle: z.number().default(90),
  }),
  /** Whatever is on the tracks below shows through. */
  z.object({ type: z.literal('none') }),
]);

export const PipCornerSchema = z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']);

/** The numbers a preset mode builds its destination rectangles from (kept so they can be edited). */
export const LayoutParamsSchema = z.object({
  /** Share of the canvas the first region gets in a two-speaker layout (0.2…0.8). */
  split: z.number().min(0.2).max(0.8).default(0.5),
  /** Space between regions, pixels on a 1080-wide canvas. */
  gap: z.number().nonnegative().default(0),
  /** Line drawn in the gap between regions. */
  divider: z.object({ width: z.number().nonnegative(), color: z.string() }).nullable().default(null),
  pipCorner: PipCornerSchema.default('bottom-right'),
  /** Width of the picture-in-picture window as a fraction of the canvas width. */
  pipSize: z.number().min(0.1).max(0.9).default(0.38),
  /** Height of the window over its width (in pixels): 1 is a square, below 1 a wide window, above 1 a tall one. */
  pipAspect: z.number().min(0.2).max(5).default(1),
  /** Where the window's top left is, as fractions of the canvas, when it was placed by hand; null keeps it in its corner. */
  pipX: z.number().nullable().default(null),
  pipY: z.number().nullable().default(null),
  /** Distance from the canvas edge, pixels on a 1080-wide canvas. */
  pipMargin: z.number().nonnegative().default(40),
  pipRadius: z.number().nonnegative().default(0),
  pipBorder: z.number().nonnegative().default(6),
  pipShadow: z.boolean().default(true),
});

export const LayoutSchema = z.object({
  mode: LayoutModeSchema,
  /** The preset a custom layout came from (windows moved by hand), so the frames can be reset to it. */
  base: LayoutModeSchema.optional(),
  regions: z.array(RegionSchema).min(1).max(8),
  /**
   * Where the arrangement sits on the canvas (fractions), when the canvas is not the shape it was made for: it keeps its own
   * proportions, is fitted into the canvas (bottom aligned) and the background fills the rest. Absent = the whole canvas.
   */
  area: RectSchema.optional(),
  background: LayoutBackgroundSchema.default({ type: 'blur', dim: 0.25, amount: 0.5, zoom: 1 }),
  params: LayoutParamsSchema.prefault({}),
});

// ---------------------------------------------------------------------------------------------
// Masks (SPEC §6.7): a closed outline on a clip's picture
// ---------------------------------------------------------------------------------------------

export const MaskShapeSchema = z.enum(['pen', 'rect', 'roundrect', 'ellipse', 'polygon', 'lasso']);

/** How a mask combines with the ones before it. */
export const MaskModeSchema = z.enum(['add', 'subtract', 'intersect', 'difference']);

/**
 * One point of a mask outline. Coordinates are fractions of the clip's picture (0,0 is its top left,
 * 1,1 its bottom right; outside is allowed). `in` and `out` are Bézier handles as offsets from the
 * point; both zero is a corner.
 */
export const MaskPointSchema = z.object({
  x: z.number(),
  y: z.number(),
  inX: z.number().default(0),
  inY: z.number().default(0),
  outX: z.number().default(0),
  outY: z.number().default(0),
});

/**
 * A mask: a closed outline plus how it shapes the clip. The outline, `x`, `y`, `scale`, `rotation`,
 * `feather`, `expansion` and `opacity` can be keyframed (paths 'mask.<id>.x', 'mask.<id>.p3.y' …, see
 * mask-paths.ts). Pixel sizes are on a 1080-wide canvas. The transform turns and scales the outline
 * about its anchor, then moves it by `x`, `y`.
 */
export const MaskSchema = z.object({
  id: z.string().min(1),
  name: z.string().default(''),
  shape: MaskShapeSchema,
  enabled: z.boolean().default(true),
  points: z.array(MaskPointSchema).min(2).max(256),
  anchorX: z.number().default(0.5),
  anchorY: z.number().default(0.5),
  x: z.number().default(0),
  y: z.number().default(0),
  scale: z.number().positive().default(1),
  /** Degrees, clockwise. */
  rotation: z.number().default(0),
  /** Width of the soft edge, pixels. */
  feather: z.number().min(0).max(400).default(0),
  /** Grows (positive) or shrinks (negative) the outline, pixels. */
  expansion: z.number().min(-400).max(400).default(0),
  opacity: z.number().min(0).max(1).default(1),
  /** Keeps what is outside the outline instead of what is inside. */
  invert: z.boolean().default(false),
  mode: MaskModeSchema.default('add'),
  /**
   * On (the default): the clip shows only what the masks keep. Off: the mask leaves the picture whole and
   * only marks the inside / outside that effects limited to a mask work on (a face to blur, a spotlight).
   */
  cut: z.boolean().default(true),
});

export const VideoItemSchema = ItemBaseSchema.extend({
  type: z.literal('video'),
  ...SourceFields,
  transform: TransformSchema.default({ ...DEFAULT_TRANSFORM }),
  crop: CropSchema.default({ ...DEFAULT_CROP }),
  fit: FitModeSchema.default('fill'),
  /** The blurred copy behind a clip with the Blur fill fit: how strongly it is blurred (0.5 is the usual look) and how far it is enlarged. */
  fillBlur: z.number().min(0).max(1).default(0.5),
  fillZoom: z.number().min(1).max(3).default(1),
  /** Shows the frame at `sourceIn` for the whole item (freeze frame). */
  freeze: z.boolean().default(false),
  /** A speaker layout: when set, the clip draws these regions instead of one picture (crop and fit are ignored). */
  layout: LayoutSchema.nullable().default(null),
  /** Masks, combined in order: what is left shows, the rest is see-through. */
  masks: z.array(MaskSchema).max(8).default([]),
  effects: z.array(EffectSchema).default([]),
  keyframes: KeyframesSchema.default({}),
});

/** Ducking: this clip dips while other clips are louder than the threshold (music under speech). */
export const DuckSchema = z.object({
  enabled: z.boolean().default(false),
  /** How far to dip, dB (negative). */
  amountDb: z.number().max(0).default(-12),
  /** Level of the other clips that triggers a dip, dBFS. */
  thresholdDb: z.number().max(0).default(-30),
  attack: z.number().int().nonnegative().default(150_000),
  release: z.number().int().nonnegative().default(500_000),
});

export const AudioItemSchema = ItemBaseSchema.extend({
  type: z.literal('audio'),
  ...SourceFields,
  /** Gain in dB (0 = unchanged). */
  volumeDb: z.number().min(-60).max(12).default(0),
  /** -1 = left, 1 = right. */
  pan: z.number().min(-1).max(1).default(0),
  fadeIn: z.number().int().nonnegative().default(0),
  fadeOut: z.number().int().nonnegative().default(0),
  /** Noise reduction: plays from a cleaned copy made in the background. */
  denoise: z.enum(['off', 'light', 'strong']).default('off'),
  duck: DuckSchema.prefault({}),
  /** Sound effects and the sound filter, applied in order. */
  effects: z.array(EffectSchema).default([]),
  keyframes: KeyframesSchema.default({}),
});

/** What a card shows: numbers, text, switches, lines of text, or a list of numbers (audio peaks). */
export const CardValueSchema = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.array(z.number())]);

/**
 * A card face (SPEC §6.10): a tweet, a chat, a quiz timer… drawn instead of the text. `kind` is a
 * card registry key (cards.ts); `data` holds that kind's fields. A text item with a card behaves
 * like any text item: it moves, scales, animates in and out and takes effects.
 */
export const CardSchema = z.object({
  kind: z.string().min(1),
  data: z.record(z.string(), CardValueSchema).default({}),
});

export const TextItemSchema = ItemBaseSchema.extend({
  type: z.literal('text'),
  content: z.string(),
  card: CardSchema.nullable().default(null),
  transform: TransformSchema.default({ ...DEFAULT_TRANSFORM }),
  style: TextStyleSchema.prefault({}),
  animation: TextAnimationSchema.prefault({}),
  effects: z.array(EffectSchema).default([]),
  keyframes: KeyframesSchema.default({}),
});

export const ItemSchema = z.discriminatedUnion('type', [VideoItemSchema, AudioItemSchema, TextItemSchema]);

export const TrackSchema = z.object({
  id: z.string().min(1),
  /** Video tracks hold video and text items; audio tracks hold audio items. */
  kind: z.enum(['video', 'audio']),
  name: z.string(),
  locked: z.boolean().default(false),
  muted: z.boolean().default(false),
  hidden: z.boolean().default(false),
  items: z.array(ItemSchema).default([]),
  transitions: z.array(TransitionSchema).default([]),
});

export const MarkerSchema = z.object({
  id: z.string().min(1),
  time: z.number().int().nonnegative(),
  name: z.string().default(''),
  color: z.string().default('#f5a524'),
});

export const CanvasSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: RationalSchema,
  background: z.string().default('#000000'),
});

/** A value a template slot can hold: text, a number, a switch, lines, or a chosen media file. */
export const SlotValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.object({ mediaId: z.string().min(1), sourceIn: z.number().int().nonnegative().default(0) }),
]);

/**
 * A template put on the short you are editing (core/template-frame.ts): what it added and what it changed, so the
 * short can be put back the way it was.
 */
export const TemplateFrameSchema = z.object({
  /** Tracks the template added; its items on them go when it is taken off. */
  trackIds: z.array(z.string()).default([]),
  /** The clips it re-framed, as they were before. */
  clips: z
    .array(
      z.object({
        id: z.string().min(1),
        layout: LayoutSchema.nullable().default(null),
        fit: FitModeSchema.default('fill'),
        transform: TransformSchema,
        effects: z.array(EffectSchema).default([]),
      }),
    )
    .default([]),
  /** The canvas before (its size and background). */
  canvas: CanvasSchema,
});

/** Where a short came from, so its slots can be edited again. */
export const TemplateRefSchema = z.object({
  id: z.string().min(1),
  version: z.number().int().min(1),
  values: z.record(z.string(), SlotValueSchema).default({}),
  /** Set when the template was put on an existing short (re-framing it) instead of making a new one. */
  applied: TemplateFrameSchema.optional(),
  /** Space round the picture of a canvas put on a short (pixels on a 1080-wide frame); absent = the template's own. */
  margin: z.number().min(0).max(200).optional(),
});

export const ShortSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  color: z.string().default('#6e4fff'),
  canvas: CanvasSchema,
  /** Video tracks listed bottom (V1) to top; audio tracks A1 first. */
  tracks: z.array(TrackSchema).default([]),
  markers: z.array(MarkerSchema).default([]),
  templateRef: TemplateRefSchema.optional(),
  /** The part of the short that plays and is exported when asked for (the anchors): the rest stays on the timeline, greyed out. Absent = all of it. */
  range: z.object({ start: z.number().int().nonnegative(), end: z.number().int().positive() }).optional(),
  /** Profile (by id) the short was made with. */
  profileRef: z.string().min(1).optional(),
});

export const ProjectSchema = z.object({
  schemaVersion: z.literal(CURRENT_PROJECT_SCHEMA_VERSION),
  id: z.string().min(1),
  name: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  media: z.array(MediaAssetSchema).default([]),
  shorts: z.array(ShortSchema).default([]),
});

export type Project = z.infer<typeof ProjectSchema>;
export type MediaAsset = z.infer<typeof MediaAssetSchema>;
export type MusicCredit = z.infer<typeof MusicCreditSchema>;
export type MediaOrigin = z.infer<typeof MediaOriginSchema>;
export type Short = z.infer<typeof ShortSchema>;
export type Canvas = z.infer<typeof CanvasSchema>;
export type Track = z.infer<typeof TrackSchema>;
export type Marker = z.infer<typeof MarkerSchema>;
export type Layout = z.infer<typeof LayoutSchema>;
export type LayoutMode = z.infer<typeof LayoutModeSchema>;
export type LayoutParams = z.infer<typeof LayoutParamsSchema>;
export type LayoutBackground = z.infer<typeof LayoutBackgroundSchema>;
export type PipCorner = z.infer<typeof PipCornerSchema>;
export type Region = z.infer<typeof RegionSchema>;
export type Item = z.infer<typeof ItemSchema>;
export type Card = z.infer<typeof CardSchema>;
export type CardValue = z.infer<typeof CardValueSchema>;
export type SlotValue = z.infer<typeof SlotValueSchema>;
export type TemplateRef = z.infer<typeof TemplateRefSchema>;
export type VideoItem = z.infer<typeof VideoItemSchema>;
export type AudioItem = z.infer<typeof AudioItemSchema>;
export type TextItem = z.infer<typeof TextItemSchema>;
export type SourceItem = VideoItem | AudioItem;
export type Transform = z.infer<typeof TransformSchema>;
export type Crop = z.infer<typeof CropSchema>;
export type FitMode = z.infer<typeof FitModeSchema>;
export type Ease = z.infer<typeof EaseSchema>;
export type Keyframe = z.infer<typeof KeyframeSchema>;
export type Keyframes = z.infer<typeof KeyframesSchema>;
export type ParamValue = z.infer<typeof ParamValueSchema>;
export type Params = z.infer<typeof ParamsSchema>;
export type Effect = z.infer<typeof EffectSchema>;
export type EffectScope = z.infer<typeof EffectScopeSchema>;
export type Mask = z.infer<typeof MaskSchema>;
export type MaskPoint = z.infer<typeof MaskPointSchema>;
export type MaskShape = z.infer<typeof MaskShapeSchema>;
export type MaskMode = z.infer<typeof MaskModeSchema>;
export type Transition = z.infer<typeof TransitionSchema>;
export type TextStyle = z.infer<typeof TextStyleSchema>;
export type TextAnimation = z.infer<typeof TextAnimationSchema>;
export type Duck = z.infer<typeof DuckSchema>;
/** Items drawn in the picture. */
export type VisualItem = VideoItem | TextItem;

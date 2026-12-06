import { z } from 'zod';

/**
 * Project file schema, version 1 (docs/SPEC.md §8.3).
 *
 * Fields are added in later stages; any change old files can't satisfy needs a new schema version
 * plus a migration in `../migrations.ts`. Times are integer microseconds on the short's frame grid.
 * Machine-specific data (cache paths, thumbnails) is never stored here: it is rebuilt from the
 * media cache by fingerprint.
 */

export const CURRENT_PROJECT_SCHEMA_VERSION = 1;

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
    section: z.object({ start: z.number().nonnegative(), end: z.number().positive() }).optional(),
    /** Where the download was saved. */
    path: z.string().optional(),
  }),
]);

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

const ItemBaseSchema = z.object({
  id: z.string().min(1),
  /** Position on the timeline. */
  start: z.number().int().nonnegative(),
  duration: z.number().int().positive(),
  /** Items sharing a link group move and trim together (a clip's video and its audio). */
  linkGroupId: z.string().optional(),
});

const SourceFields = {
  mediaId: z.string().min(1),
  /** Offset into the source. */
  sourceIn: z.number().int().nonnegative(),
  speed: z.number().positive().default(1),
};

export const VideoItemSchema = ItemBaseSchema.extend({
  type: z.literal('video'),
  ...SourceFields,
  transform: TransformSchema.default({ ...DEFAULT_TRANSFORM }),
  crop: CropSchema.default({ ...DEFAULT_CROP }),
  fit: FitModeSchema.default('fill'),
});

export const AudioItemSchema = ItemBaseSchema.extend({
  type: z.literal('audio'),
  ...SourceFields,
  /** Gain in dB (0 = unchanged). */
  volumeDb: z.number().min(-60).max(12).default(0),
});

export const TextItemSchema = ItemBaseSchema.extend({
  type: z.literal('text'),
  content: z.string(),
  transform: TransformSchema.default({ ...DEFAULT_TRANSFORM }),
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

export const ShortSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  color: z.string().default('#6e4fff'),
  canvas: CanvasSchema,
  /** Video tracks listed bottom (V1) to top; audio tracks A1 first. */
  tracks: z.array(TrackSchema).default([]),
  markers: z.array(MarkerSchema).default([]),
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
export type MediaOrigin = z.infer<typeof MediaOriginSchema>;
export type Short = z.infer<typeof ShortSchema>;
export type Canvas = z.infer<typeof CanvasSchema>;
export type Track = z.infer<typeof TrackSchema>;
export type Marker = z.infer<typeof MarkerSchema>;
export type Item = z.infer<typeof ItemSchema>;
export type VideoItem = z.infer<typeof VideoItemSchema>;
export type AudioItem = z.infer<typeof AudioItemSchema>;
export type TextItem = z.infer<typeof TextItemSchema>;
export type SourceItem = VideoItem | AudioItem;
export type Transform = z.infer<typeof TransformSchema>;
export type Crop = z.infer<typeof CropSchema>;
export type FitMode = z.infer<typeof FitModeSchema>;

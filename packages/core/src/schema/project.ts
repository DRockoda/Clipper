import { z } from 'zod';

/**
 * Project file schema, version 1.
 *
 * This is the Stage 0 subset of the data model in docs/SPEC.md §8.3. New fields are added in later
 * stages; any change that old files can't satisfy needs a new schema version plus a migration in
 * `../migrations.ts`.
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
  /** size + mtime + partial content hash; used for caching derived files and relinking. */
  fingerprint: z.string().min(1),
  durationMicros: z.number().int().nonnegative().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  fps: RationalSchema.optional(),
});

export const TransformSchema = z.object({
  x: z.number().default(0),
  y: z.number().default(0),
  scale: z.number().positive().default(1),
  rotation: z.number().default(0),
  opacity: z.number().min(0).max(1).default(1),
});

const ItemBaseSchema = z.object({
  id: z.string().min(1),
  /** Position on the timeline, microseconds. */
  start: z.number().int().nonnegative(),
  duration: z.number().int().positive(),
  linkGroupId: z.string().optional(),
});

export const MediaItemSchema = ItemBaseSchema.extend({
  type: z.literal('media'),
  mediaId: z.string().min(1),
  /** Offset into the source, microseconds. */
  sourceIn: z.number().int().nonnegative(),
  speed: z.number().positive().default(1),
  transform: TransformSchema.default({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }),
});

export const TextItemSchema = ItemBaseSchema.extend({
  type: z.literal('text'),
  content: z.string(),
  transform: TransformSchema.default({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }),
});

export const ItemSchema = z.discriminatedUnion('type', [MediaItemSchema, TextItemSchema]);

export const TrackSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['video', 'audio']),
  name: z.string(),
  locked: z.boolean().default(false),
  muted: z.boolean().default(false),
  hidden: z.boolean().default(false),
  items: z.array(ItemSchema).default([]),
});

export const ShortSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  canvas: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: RationalSchema,
    background: z.string().default('#000000'),
  }),
  tracks: z.array(TrackSchema).default([]),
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
export type Track = z.infer<typeof TrackSchema>;
export type Item = z.infer<typeof ItemSchema>;
export type MediaItem = z.infer<typeof MediaItemSchema>;
export type TextItem = z.infer<typeof TextItemSchema>;
export type Transform = z.infer<typeof TransformSchema>;

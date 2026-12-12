import { z } from 'zod';

/**
 * App-wide settings kept by main in `settings.json` (SPEC §6.15). Display-only preferences that
 * only the renderer uses (theme, preview quality) stay in the renderer's local storage.
 */
export const SettingsSchema = z.object({
  /** Seconds between autosave snapshots of unsaved work. */
  autosaveSeconds: z.number().int().min(10).max(600).default(30),
  /** Where link downloads go; null = "Videos\The Clipper". */
  downloadsFolder: z.string().min(1).nullable().default(null),
  /** Where exports go; null = "Videos\The Clipper\Exports". */
  exportFolder: z.string().min(1).nullable().default(null),
  /** Export file names: {project} {short} {date} {time} {preset} {width} {height} {index}. */
  exportPattern: z.string().min(1).max(200).default('{project} - {short}'),
  /** Export preset picked last. */
  exportPreset: z.string().max(60).default('tiktok'),
  /** Use the GPU's video encoder when there is one. */
  hardwareEncoding: z.boolean().default(true),
  /**
   * The most memory the app may use for its pages and exports, in MB; null = let the app decide.
   * Applied when the app starts.
   */
  maxMemoryMb: z.number().int().min(1024).max(262144).nullable().default(null),
  /** The media cache is trimmed (oldest unused files first) above this size. */
  cacheLimitGb: z.number().min(1).max(1000).default(20),
  /** Check for yt-dlp and Deno updates once a week. */
  toolsAutoUpdate: z.boolean().default(true),
  /** Check for content pack updates once a day. */
  contentAutoUpdate: z.boolean().default(true),
  updateChannel: z.enum(['stable', 'beta']).default('stable'),
  /** The one-time "only download content you may use" notice was accepted. */
  linkRightsAccepted: z.boolean().default(false),
  linkQuality: z.enum(['best', '1080', '720', 'audio']).default('1080'),
  /** Profile (id) in the top bar; null = none. */
  activeProfile: z.string().max(60).nullable().default(null),
  /** Templates starred in the gallery (ids). */
  favouriteTemplates: z.array(z.string().max(60)).max(500).default([]),
  /** Keyboard shortcuts the user changed: shortcut id → key combination ("Ctrl+B"). */
  shortcuts: z.record(z.string().max(60), z.string().max(40)).default({}),
});

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

/** Reads settings field by field: a bad or unknown value falls back to its default instead of resetting everything. */
export function parseSettings(raw: unknown): Settings {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(SettingsSchema.shape)) {
    const r = (schema as z.ZodType).safeParse(input[key]);
    out[key] = r.success ? r.data : DEFAULT_SETTINGS[key as keyof Settings];
  }
  return out as Settings;
}

/**
 * Validates a partial update from the renderer: only known keys with valid values, and only the
 * keys it has. (Zod 4 fills defaults in even under `.partial()`, which would reset every setting
 * the patch doesn't mention.)
 */
export function parseSettingsPatch(raw: unknown): Partial<Settings> {
  const input = z.record(z.string(), z.unknown()).parse(raw);
  const shape: Record<string, z.ZodType> = SettingsSchema.shape;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const schema = shape[key];
    if (!schema) throw new Error(`Unknown setting "${key}"`);
    if (value !== undefined) out[key] = schema.parse(value);
  }
  return out as Partial<Settings>;
}

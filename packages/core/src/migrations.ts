import { COLOUR_TOOL_KEYS, COLOUR_TOOLS } from './colour-tools';
import { CURRENT_PROJECT_SCHEMA_VERSION, ProjectSchema, type Project } from './schema/project';

/**
 * Upgrades saved project files to the current schema.
 *
 * To change the schema: bump CURRENT_PROJECT_SCHEMA_VERSION, then register a migration that turns
 * a file of the previous version into the next one. Migrations run in order, one version at a
 * time, so a file several versions old is walked forward step by step. Each migration gets a test
 * with a real old file.
 */

type RawProject = Record<string, unknown>;
type Migration = (input: RawProject) => RawProject;

/** Key = version the migration upgrades FROM. */
const MIGRATIONS: Record<number, Migration> = {
  // v2 adds keyframes, effects, transitions, text styling and audio processing. Every new field
  // has a schema default, so a v1 file only needs its version bumped.
  1: (v1) => ({ ...v1, schemaVersion: 2 }),
  // v3 adds speaker layouts on video clips (`layout`, null by default).
  2: (v2) => ({ ...v2, schemaVersion: 3 }),
  // v4 adds slot tags (`slotId`), card faces on text items (`card`) and `templateRef` / `profileRef` on shorts.
  3: (v3) => ({ ...v3, schemaVersion: 4 }),
  // v5 adds masks on video clips (`masks`, empty by default) and the mask scope of effects (`scope`, 'all').
  4: (v4) => ({ ...v4, schemaVersion: 5 }),
  // v5 → v6: media can carry a music credit (optional), so nothing changes in old files.
  5: (v5) => ({ ...v5, schemaVersion: 6 }),
  // v6 → v7: a picture-in-picture window can be placed freely and have any shape (`pipX`, `pipY`, `pipAspect`), and text can be italic or underlined; all have defaults.
  6: (v6) => ({ ...v6, schemaVersion: 7 }),
  // v7 → v8: noise reduction is an effect on the clip, and the one colour grade is split into the colour tools it used.
  // (Links can also come from more sites.)
  7: (v7) => ({ ...mapItemsRaw(v7, upgradeItem), schemaVersion: 8 }),
};

type RawItem = Record<string, unknown>;
interface RawEffect {
  id: string;
  type: string;
  params?: Record<string, unknown>;
  [key: string]: unknown;
}

/** Runs `fn` over every timeline item of a project that is not validated yet; anything unexpected is left as it is. */
function mapItemsRaw(project: RawProject, fn: (item: RawItem) => RawItem): RawProject {
  const list = (v: unknown): RawItem[] | null => (Array.isArray(v) ? (v as RawItem[]) : null);
  const shorts = list(project['shorts']);
  if (!shorts) return project;
  return {
    ...project,
    shorts: shorts.map((short) => ({
      ...short,
      tracks:
        list(short?.['tracks'])?.map((track) => ({ ...track, items: list(track?.['items'])?.map(fn) ?? track?.['items'] })) ??
        short?.['tracks'],
    })),
  };
}

function upgradeItem(item: RawItem): RawItem {
  if (!item || typeof item !== 'object') return item;
  const effects = Array.isArray(item['effects']) ? (item['effects'] as RawEffect[]) : [];
  if (item['type'] === 'audio') {
    const { denoise, ...rest } = item;
    if (denoise !== 'light' && denoise !== 'strong') return rest;
    const reduction = { id: `${String(item['id'])}-nr`, type: 'noise-reduction', enabled: true, scope: 'all', params: { level: denoise } };
    return { ...rest, effects: [reduction, ...effects] };
  }
  const grade = effects.find((e) => e?.type === 'grade');
  if (!grade) return item;
  const keyframes = (item['keyframes'] ?? {}) as Record<string, unknown>;
  const prefix = `effects.${grade.id}.`;
  const moved: Record<string, unknown> = Object.fromEntries(Object.entries(keyframes).filter(([k]) => !k.startsWith(prefix)));
  const params = grade.params ?? {};
  // A tool is made for each part of the grade that changes something or is animated.
  const tools: RawEffect[] = [];
  for (const tool of COLOUR_TOOLS) {
    const keys = COLOUR_TOOL_KEYS[tool];
    const set = keys.filter((k) => k in params && k !== 'lutName' && k !== 'lutAmount' && params[k] !== 0 && params[k] !== '');
    const animated = keys.filter((k) => `${prefix}${k}` in keyframes);
    if (!set.length && !animated.length) continue;
    const id = tools.length ? `${grade.id}-${tool}` : grade.id;
    tools.push({ ...grade, id, type: tool, params: Object.fromEntries(keys.filter((k) => k in params).map((k) => [k, params[k]])) });
    for (const k of animated) moved[`effects.${id}.${k}`] = keyframes[`${prefix}${k}`];
  }
  return { ...item, effects: effects.flatMap((e) => (e === grade ? tools : [e])), keyframes: moved };
}

export class ProjectVersionError extends Error {
  constructor(
    message: string,
    readonly foundVersion: unknown,
  ) {
    super(message);
    this.name = 'ProjectVersionError';
  }
}

export function migrateProject(raw: unknown, migrations: Record<number, Migration> = MIGRATIONS): Project {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ProjectVersionError('Project file is not a JSON object.', undefined);
  }
  let current = raw as RawProject;
  const found = current.schemaVersion;
  if (typeof found !== 'number' || !Number.isInteger(found) || found < 1) {
    throw new ProjectVersionError('Project file has no valid schemaVersion.', found);
  }
  let version: number = found;
  if (version > CURRENT_PROJECT_SCHEMA_VERSION) {
    throw new ProjectVersionError(
      `This project was saved by a newer version of the app (schema ${version}). Update the app to open it.`,
      version,
    );
  }
  while (version < CURRENT_PROJECT_SCHEMA_VERSION) {
    const step = migrations[version];
    if (!step) {
      throw new ProjectVersionError(`No migration from schema ${version}.`, version);
    }
    current = step(current);
    const next = current.schemaVersion;
    if (next !== version + 1) {
      throw new ProjectVersionError(`Migration from ${version} produced schema ${String(next)}.`, version);
    }
    version = version + 1;
  }
  return ProjectSchema.parse(current);
}

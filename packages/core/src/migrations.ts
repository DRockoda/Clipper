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
};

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

import { TemplateSchema, USER_TEMPLATE_FILE_VERSION, UserTemplateFileSchema, type Template } from '@clipper/core';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Templates the user saved from their own shorts (SPEC §6.10), one versioned JSON file each under
 * `%APPDATA%\TheClipper\templates`. Files that don't validate are skipped, not deleted.
 */

type RawFile = Record<string, unknown>;
type Migration = (input: RawFile) => RawFile;
/** Key = version a migration upgrades FROM (none yet). */
const MIGRATIONS: Record<number, Migration> = {};

export function readUserTemplateFile(raw: unknown, migrations: Record<number, Migration> = MIGRATIONS): Template {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('The template file is not a JSON object.');
  let current = raw as RawFile;
  const found = current['schemaVersion'];
  if (typeof found !== 'number' || !Number.isInteger(found) || found < 1) throw new Error('The template file has no valid schemaVersion.');
  if (found > USER_TEMPLATE_FILE_VERSION) throw new Error(`This template was saved by a newer version of the app (schema ${found}).`);
  let version: number = found;
  while (version < USER_TEMPLATE_FILE_VERSION) {
    const step = migrations[version];
    if (!step) throw new Error(`No migration from template schema ${version}.`);
    current = step(current);
    if (current['schemaVersion'] !== version + 1)
      throw new Error(`Migration from ${version} produced schema ${String(current['schemaVersion'])}.`);
    version++;
  }
  return UserTemplateFileSchema.parse(current).template;
}

export class UserTemplateStore {
  constructor(
    readonly root: string,
    private readonly warn: (message: string) => void = () => undefined,
  ) {}

  list(): Template[] {
    if (!existsSync(this.root)) return [];
    const out: Template[] = [];
    for (const name of readdirSync(this.root)) {
      if (!name.endsWith('.json')) continue;
      try {
        const t = readUserTemplateFile(JSON.parse(readFileSync(join(this.root, name), 'utf8')));
        if (`${t.id}.json` === name) out.push({ ...t, category: 'custom' });
      } catch (err) {
        this.warn(`Template file "${name}" can't be read: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  save(raw: unknown): Template {
    const template = TemplateSchema.parse(raw);
    mkdirSync(this.root, { recursive: true });
    const file = join(this.root, `${template.id}.json`);
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ schemaVersion: USER_TEMPLATE_FILE_VERSION, template })}\n`);
    renameSync(tmp, file);
    return template;
  }

  remove(id: string): void {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error('Bad template id.');
    rmSync(join(this.root, `${id}.json`), { force: true });
  }
}

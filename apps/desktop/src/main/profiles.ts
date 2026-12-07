import { migrateProfile, newProfile, profileFiles, ProfileSchema, type Profile } from '@clipper/core';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { readZip, writeZip } from './zip';

/**
 * Profiles on disk (SPEC §6.11): one folder per profile under `%APPDATA%\TheClipper\profiles\<id>`
 * holding `profile.json` and an `assets` folder (logo, intro, outro, music, fonts). A profile shared
 * as a `.clipprofile` is a zip of exactly that. The store is plain Node so it is easy to test; the
 * dialogs live in ipc-profiles.ts.
 */

export const PROFILE_FILE = 'profile.json';
const ASSET_DIR = 'assets';

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'profile';

/** File name safe on Windows, keeping the extension. */
export function safeAssetName(name: string): string {
  const ext = extname(name)
    .replace(/[^.a-zA-Z0-9]/g, '')
    .slice(0, 10);
  const stem =
    basename(name, extname(name))
      // eslint-disable-next-line no-control-regex -- control characters are exactly what is being stripped from file names
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
      .replace(/^\.+/, '')
      .slice(0, 60) || 'file';
  return `${stem}${ext}`;
}

export class ProfileStore {
  constructor(
    readonly root: string,
    private readonly warn: (message: string) => void = () => undefined,
  ) {}

  private dir(id: string): string {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || id.length > 60) throw new Error('Bad profile id.');
    return join(this.root, id);
  }

  list(): Profile[] {
    if (!existsSync(this.root)) return [];
    const out: Profile[] = [];
    for (const name of readdirSync(this.root)) {
      try {
        const file = join(this.root, name, PROFILE_FILE);
        if (!existsSync(file)) continue;
        const profile = migrateProfile(JSON.parse(readFileSync(file, 'utf8')));
        if (profile.id === name) out.push(profile);
      } catch (err) {
        this.warn(`Profile "${name}" can't be read: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id: string): Profile | null {
    try {
      return migrateProfile(JSON.parse(readFileSync(join(this.dir(id), PROFILE_FILE), 'utf8')));
    } catch {
      return null;
    }
  }

  /** Writes a profile (checked first); the write is atomic so a crash can't leave half a file. */
  save(raw: unknown): Profile {
    const profile = ProfileSchema.parse(raw);
    const dir = this.dir(profile.id);
    mkdirSync(join(dir, ASSET_DIR), { recursive: true });
    const tmp = join(dir, `${PROFILE_FILE}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(profile, null, 2)}\n`);
    renameSync(tmp, join(dir, PROFILE_FILE));
    return profile;
  }

  private freeId(base: string): string {
    let id = base;
    while (existsSync(join(this.root, id))) id = `${base}-${randomBytes(2).toString('hex')}`;
    return id;
  }

  create(name: string): Profile {
    return this.save(newProfile(name.trim() || 'New profile', this.freeId(slug(name))));
  }

  duplicate(id: string): Profile {
    const source = this.get(id);
    if (!source) throw new Error('That profile no longer exists.');
    const copy = { ...source, id: this.freeId(slug(`${source.name} copy`)), name: `${source.name} copy` };
    mkdirSync(join(this.dir(copy.id), ASSET_DIR), { recursive: true });
    for (const rel of profileFiles(source)) {
      const from = join(this.dir(id), rel);
      if (existsSync(from)) copyFileSync(from, join(this.dir(copy.id), rel));
    }
    return this.save(copy);
  }

  remove(id: string): void {
    rmSync(this.dir(id), { recursive: true, force: true });
  }

  /** Absolute path of a file in the profile's folder; only `assets/<name>` is allowed. */
  assetPath(id: string, rel: string): string {
    if (!/^assets\/[^\\/:*?"<>|]+$/.test(rel)) throw new Error('Bad asset path.');
    return join(this.dir(id), rel);
  }

  /** Copies a file into the profile and returns its relative path (a taken name gets a number). */
  addAsset(id: string, source: string): string {
    const dir = join(this.dir(id), ASSET_DIR);
    mkdirSync(dir, { recursive: true });
    const base = safeAssetName(basename(source));
    let name = base;
    for (let n = 2; existsSync(join(dir, name)); n++) name = `${basename(base, extname(base))}-${n}${extname(base)}`;
    copyFileSync(source, join(dir, name));
    return `${ASSET_DIR}/${name}`;
  }

  /** Deletes asset files the profile no longer refers to. */
  prune(id: string): void {
    const profile = this.get(id);
    if (!profile) return;
    const used = new Set(profileFiles(profile).map((f) => f.slice(ASSET_DIR.length + 1)));
    const dir = join(this.dir(id), ASSET_DIR);
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) if (!used.has(name)) rmSync(join(dir, name), { force: true });
  }

  readAsset(id: string, rel: string): Buffer {
    return readFileSync(this.assetPath(id, rel));
  }

  /** The profile and its files as a .clipprofile zip. */
  pack(id: string): Buffer {
    const profile = this.get(id);
    if (!profile) throw new Error('That profile no longer exists.');
    const entries = [{ name: PROFILE_FILE, data: Buffer.from(`${JSON.stringify(profile, null, 2)}\n`, 'utf8') }];
    for (const rel of profileFiles(profile)) {
      const file = this.assetPath(id, rel);
      if (existsSync(file)) entries.push({ name: rel, data: readFileSync(file) });
    }
    return writeZip(entries);
  }

  /** Installs a .clipprofile as a new profile (never replacing one that has the same id). */
  unpack(zip: Buffer): Profile {
    const entries = readZip(zip);
    const json = entries.find((e) => e.name === PROFILE_FILE);
    if (!json) throw new Error('This is not a profile file: profile.json is missing.');
    const profile = migrateProfile(JSON.parse(json.data.toString('utf8')));
    const files = new Map(entries.filter((e) => /^assets\/[^\\/:*?"<>|]+$/.test(e.name)).map((e) => [e.name, e.data]));
    for (const rel of profileFiles(profile)) if (!files.has(rel)) throw new Error(`The profile file is incomplete: ${rel} is missing.`);
    const id = this.freeId(profile.id);
    const dir = this.dir(id);
    mkdirSync(join(dir, ASSET_DIR), { recursive: true });
    for (const rel of profileFiles(profile)) writeFileSync(join(dir, rel), files.get(rel)!);
    return this.save({ ...profile, id });
  }
}

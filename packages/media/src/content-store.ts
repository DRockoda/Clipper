import { compareVersions, ContentManifestSchema, validatePack, type ContentManifestEntry, type ContentPack } from '@clipper/core';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { FetchLike } from './tools';

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const MANIFEST_MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 30_000;

const IndexSchema = z.object({
  packs: z
    .record(z.string(), z.object({ version: z.number().int(), sha256: z.string(), file: z.string(), installedAt: z.string() }))
    .default({}),
  checkedAt: z.string().nullable().default(null),
});
type Index = z.infer<typeof IndexSchema>;

export interface ContentPackInfo {
  id: string;
  name: string;
  version: number;
  description: string;
  source: 'built-in' | 'downloaded';
  counts: { textPresets: number; effectPresets: number; looks: number; safeZones: number };
}

/** A pack the server has a newer version of. */
export interface ContentUpdate {
  id: string;
  name: string;
  from: number;
  to: number;
}

export interface ContentSnapshot {
  /** Active packs (newest usable version of each), in merge order: built-in first. */
  packs: ContentPack[];
  info: ContentPackInfo[];
  state: 'idle' | 'checking' | 'error';
  message: string | null;
  lastCheck: string | null;
}

export interface ContentStoreOptions {
  /** Read-only folder of packs shipped with the app (*.json). */
  builtInDir: string;
  /** Downloaded packs and index.json. */
  cacheDir: string;
  /** Where content-manifest.json is hosted; null turns downloads off. */
  manifestUrl: string | null;
  appVersion: string;
  fetch: FetchLike;
  userAgent: string;
  emit?: (snapshot: ContentSnapshot) => void;
  autoUpdate?: () => boolean;
  log?: { info(msg: string): void; warn(msg: string, err?: unknown): void };
}

interface Loaded {
  pack: ContentPack;
  source: ContentPackInfo['source'];
}

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/**
 * Content packs on this PC (SPEC §9.4): the built-in packs plus newer versions downloaded from the
 * hosted manifest. Downloads are size-capped, must come from the manifest's own server, must match
 * the manifest's SHA-256 and must validate fully before they are installed; cached packs are
 * checked against their recorded hash again on every start, so a damaged file is ignored.
 */
export class ContentStore {
  private index: Index = IndexSchema.parse({});
  private active: Loaded[] = [];
  private status: Pick<ContentSnapshot, 'state' | 'message'> = { state: 'idle', message: null };
  private loaded: Promise<void>;
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly options: ContentStoreOptions) {
    this.loaded = this.load();
  }

  private get log(): NonNullable<ContentStoreOptions['log']> {
    return this.options.log ?? { info: () => undefined, warn: () => undefined };
  }

  private indexFile(): string {
    return join(this.options.cacheDir, 'index.json');
  }

  private async load(): Promise<void> {
    try {
      this.index = IndexSchema.parse(JSON.parse(await readFile(this.indexFile(), 'utf8')));
    } catch {
      this.index = IndexSchema.parse({});
    }
    const candidates: Loaded[] = [];
    // Built-in packs (trusted: they ship inside the signed installer).
    try {
      const files = (await readdir(this.options.builtInDir)).filter((f) => f.endsWith('.json')).sort();
      for (const file of files) {
        try {
          const pack = validatePack(JSON.parse(await readFile(join(this.options.builtInDir, file), 'utf8')));
          candidates.push({ pack, source: 'built-in' });
        } catch (err) {
          this.log.warn(`content: built-in pack ${file} is invalid`, err);
        }
      }
    } catch (err) {
      this.log.warn(`content: no built-in packs in ${this.options.builtInDir}`, err);
    }
    // Downloaded packs, re-checked against the hash recorded when they were installed.
    for (const [id, entry] of Object.entries(this.index.packs)) {
      try {
        const bytes = await readFile(join(this.options.cacheDir, entry.file));
        if (sha256(bytes) !== entry.sha256) throw new Error('the cached file changed since it was downloaded');
        const pack = validatePack(JSON.parse(bytes.toString('utf8')));
        if (pack.id !== id) throw new Error(`it says it is "${pack.id}"`);
        if (compareVersions(pack.minAppVersion, this.options.appVersion) > 0) continue;
        candidates.push({ pack, source: 'downloaded' });
      } catch (err) {
        this.log.warn(`content: ignoring cached pack ${id}`, err);
      }
    }
    // Newest version of each pack; on a tie the built-in copy wins.
    const best = new Map<string, Loaded>();
    for (const c of candidates) {
      const have = best.get(c.pack.id);
      if (!have || c.pack.version > have.pack.version) best.set(c.pack.id, c);
    }
    this.active = [...best.values()].sort((a, b) =>
      a.source === b.source ? a.pack.id.localeCompare(b.pack.id) : a.source === 'built-in' ? -1 : 1,
    );
  }

  async getSnapshot(): Promise<ContentSnapshot> {
    await this.loaded;
    return this.snapshot();
  }

  private snapshot(): ContentSnapshot {
    return {
      packs: this.active.map((l) => l.pack),
      info: this.active.map(({ pack, source }) => ({
        id: pack.id,
        name: pack.name,
        version: pack.version,
        description: pack.description,
        source,
        counts: {
          textPresets: pack.textPresets.length,
          effectPresets: pack.effectPresets.length,
          looks: pack.looks.length,
          safeZones: pack.safeZones.length,
        },
      })),
      ...this.status,
      lastCheck: this.index.checkedAt,
    };
  }

  private publish(patch: Pick<ContentSnapshot, 'state' | 'message'>): void {
    this.status = patch;
    this.options.emit?.(this.snapshot());
  }

  /** Which packs the server has newer versions of, without installing them. Empty when downloads are off. */
  async findUpdates(): Promise<ContentUpdate[]> {
    await this.loaded;
    const url = this.options.manifestUrl;
    if (!url) return [];
    const manifest = ContentManifestSchema.parse(JSON.parse(new TextDecoder().decode(await this.get(url, MANIFEST_MAX_BYTES))));
    const found: ContentUpdate[] = [];
    for (const entry of manifest.packs) {
      if (compareVersions(entry.minAppVersion, this.options.appVersion) > 0) continue;
      const have = this.active.find((l) => l.pack.id === entry.id)?.pack.version ?? 0;
      if (entry.version > have) found.push({ id: entry.id, name: entry.name, from: have, to: entry.version });
    }
    return found;
  }

  /** Fetches the manifest and installs newer packs. Resolves when done; never throws. */
  check(): Promise<void> {
    if (this.running) return this.running;
    this.running = (async () => {
      await this.loaded;
      const url = this.options.manifestUrl;
      if (!url) {
        this.publish({ state: 'idle', message: null });
        return;
      }
      this.publish({ state: 'checking', message: 'Checking for new presets and looks…' });
      try {
        const manifest = ContentManifestSchema.parse(JSON.parse(new TextDecoder().decode(await this.get(url, MANIFEST_MAX_BYTES))));
        const failures: string[] = [];
        let installed = 0;
        for (const entry of manifest.packs) {
          if (compareVersions(entry.minAppVersion, this.options.appVersion) > 0) continue;
          const have = this.active.find((l) => l.pack.id === entry.id)?.pack.version ?? 0;
          if (entry.version <= have) continue;
          try {
            await this.install(entry, url);
            installed++;
          } catch (err) {
            failures.push(entry.name);
            this.log.warn(`content: couldn't install ${entry.id} v${entry.version}`, err);
          }
        }
        this.index.checkedAt = new Date().toISOString();
        await this.save();
        if (installed) await (this.loaded = this.load());
        this.publish(
          failures.length
            ? { state: 'error', message: `Couldn't update ${failures.join(', ')}. The app keeps using the version it has.` }
            : { state: 'idle', message: installed ? `Updated ${installed} content pack${installed === 1 ? '' : 's'}.` : null },
        );
      } catch (err) {
        this.log.warn('content: update check failed', err);
        this.publish({
          state: 'error',
          message: `Couldn't check for content updates: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async install(entry: ContentManifestEntry, manifestUrl: string): Promise<void> {
    const base = new URL(manifestUrl);
    const target = new URL(entry.url, base);
    // Packs only come from the server that serves the manifest.
    if (target.origin !== base.origin) throw new Error(`${entry.url} is not on ${base.origin}`);
    const bytes = await this.get(target.href, entry.size);
    if (bytes.byteLength !== entry.size) throw new Error(`size ${bytes.byteLength} doesn't match the manifest (${entry.size})`);
    const hash = sha256(bytes);
    if (hash !== entry.sha256) throw new Error('checksum mismatch: the download was damaged or tampered with');
    const pack = validatePack(JSON.parse(new TextDecoder().decode(bytes)));
    if (pack.id !== entry.id || pack.version !== entry.version)
      throw new Error(`the file is ${pack.id} v${pack.version}, the manifest says ${entry.id} v${entry.version}`);
    await mkdir(this.options.cacheDir, { recursive: true });
    const file = `${entry.id}-${entry.version}.json`;
    const dest = join(this.options.cacheDir, file);
    await writeFile(`${dest}.part`, bytes);
    await rename(`${dest}.part`, dest);
    const old = this.index.packs[entry.id];
    this.index.packs[entry.id] = { version: entry.version, sha256: hash, file, installedAt: new Date().toISOString() };
    await this.save();
    if (old && old.file !== file) await rm(join(this.options.cacheDir, old.file), { force: true }).catch(() => undefined);
    this.log.info(`content: installed ${entry.id} v${entry.version}${old ? ` (was v${old.version})` : ''}`);
  }

  /** GET with a timeout and a size cap (checked before and while reading). */
  private async get(url: string, maxBytes: number): Promise<Uint8Array> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await this.options.fetch(url, { headers: { 'User-Agent': this.options.userAgent }, signal: controller.signal });
      if (!res.ok || !res.body) throw new Error(`the server answered ${res.status}`);
      const declared = Number(res.headers.get('content-length') ?? 0);
      if (declared > maxBytes) throw new Error(`the file is larger than expected (${declared} bytes)`);
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          controller.abort();
          throw new Error('the file is larger than expected');
        }
        chunks.push(value);
      }
      const out = new Uint8Array(total);
      let o = 0;
      for (const c of chunks) {
        out.set(c, o);
        o += c.byteLength;
      }
      return out;
    } finally {
      clearTimeout(timer);
    }
  }

  private async save(): Promise<void> {
    await mkdir(this.options.cacheDir, { recursive: true });
    const file = this.indexFile();
    await writeFile(`${file}.tmp`, JSON.stringify(this.index, null, 2));
    await rename(`${file}.tmp`, file);
  }

  /** Daily background check while the setting is on (first one shortly after start). */
  startSchedule(): void {
    if (!this.options.manifestUrl) return;
    const tick = async (): Promise<void> => {
      await this.loaded;
      if (!(this.options.autoUpdate?.() ?? true)) return;
      const last = this.index.checkedAt ? Date.parse(this.index.checkedAt) : 0;
      if (Date.now() - last < DAY_MS) return;
      await this.check();
    };
    setTimeout(() => void tick(), 30_000);
    this.timer = setInterval(() => void tick(), CHECK_EVERY_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}

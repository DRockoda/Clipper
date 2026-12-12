import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { runProcess } from './run';
import { installTool, isNewerTag, latestRelease, toolDefs, type FetchLike, type NetOptions, type ToolDef, type ToolId } from './tools';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const ORDER: ToolId[] = ['yt-dlp', 'deno'];

const StateSchema = z.object({
  tools: z.record(z.string(), z.object({ version: z.string(), installedAt: z.string() })).default({}),
  checkedAt: z.string().nullable().default(null),
});
type State = z.infer<typeof StateSchema>;

export interface ToolsSnapshot {
  tools: Array<{
    id: ToolId;
    name: string;
    purpose: string;
    licence: string;
    homepage: string;
    version: string | null;
    path: string | null;
  }>;
  ready: boolean;
  state: 'idle' | 'checking' | 'installing' | 'error';
  current: ToolId | null;
  fraction: number | null;
  message: string | null;
  lastCheck: string | null;
}

type Activity = Pick<ToolsSnapshot, 'state' | 'current' | 'fraction' | 'message'>;

/** An installed tool that has a newer release. */
export interface ToolUpdate {
  id: ToolId;
  name: string;
  from: string;
  to: string;
}

export interface ToolManagerOptions {
  /** Folder holding one subfolder per tool and tools.json. */
  dir: string;
  fetch: FetchLike;
  userAgent: string;
  emit?: (status: ToolsSnapshot) => void;
  autoUpdate?: () => boolean;
  log?: { info(msg: string): void; warn(msg: string, err?: unknown): void };
}

/**
 * yt-dlp and Deno (SPEC §9.3): installed into the local data folder on first link import,
 * verified against the release checksums, and updated weekly (or from Settings). A broken or
 * tampered download is never installed.
 */
export class ToolManager {
  private readonly defs = toolDefs();
  private state: State = StateSchema.parse({});
  private status: Activity = { state: 'idle', fraction: null, current: null, message: null };
  private running: Promise<void> | null = null;
  private loaded: Promise<void>;
  private timer: NodeJS.Timeout | null = null;
  private readonly dir: string;

  constructor(private readonly options: ToolManagerOptions) {
    this.dir = options.dir;
    this.loaded = this.load();
  }

  private get log(): NonNullable<ToolManagerOptions['log']> {
    return this.options.log ?? { info: () => undefined, warn: () => undefined };
  }

  private stateFile(): string {
    return join(this.dir, 'tools.json');
  }

  private async load(): Promise<void> {
    try {
      this.state = StateSchema.parse(JSON.parse(await readFile(this.stateFile(), 'utf8')));
    } catch {
      this.state = StateSchema.parse({});
    }
    // A tool whose file went missing counts as not installed.
    for (const id of ORDER) if (this.state.tools[id] && !existsSync(this.exePath(id))) delete this.state.tools[id];
  }

  private exePath(id: ToolId): string {
    return join(this.dir, id, this.defs[id].exe);
  }

  async getStatus(): Promise<ToolsSnapshot> {
    await this.loaded;
    return this.snapshot();
  }

  private snapshot(): ToolsSnapshot {
    const tools = ORDER.map((id) => {
      const d: ToolDef = this.defs[id];
      const installed = this.state.tools[id];
      return {
        id,
        name: d.name,
        purpose: d.purpose,
        licence: d.licence,
        homepage: d.homepage,
        version: installed?.version ?? null,
        path: installed ? this.exePath(id) : null,
      };
    });
    return { ...this.status, tools, ready: tools.every((t) => t.version), lastCheck: this.state.checkedAt };
  }

  private publish(patch: Partial<Activity>): void {
    this.status = { ...this.status, ...patch };
    this.options.emit?.(this.snapshot());
  }

  /** Executables for link import, or null until both are installed. */
  async paths(): Promise<{ ytdlp: string; deno: string } | null> {
    await this.loaded;
    if (!this.state.tools['yt-dlp'] || !this.state.tools['deno']) return null;
    return { ytdlp: this.exePath('yt-dlp'), deno: this.exePath('deno') };
  }

  /** Installs whatever is missing (first link import). */
  ensure(): Promise<void> {
    return this.run(false);
  }

  /** Which installed tools have a newer release, without installing anything. */
  async findUpdates(): Promise<ToolUpdate[]> {
    await this.loaded;
    const netOptions: NetOptions = { fetch: this.options.fetch, userAgent: this.options.userAgent };
    const found: ToolUpdate[] = [];
    this.publish({ state: 'checking', current: null, fraction: null, message: 'Checking the link tools…' });
    try {
      for (const id of ORDER) {
        const have = this.state.tools[id]?.version;
        if (!have) continue;
        const def = this.defs[id];
        const release = await latestRelease(def, netOptions);
        if (isNewerTag(release.tag, have)) found.push({ id, name: def.name, from: have, to: release.tag });
      }
      this.state.checkedAt = new Date().toISOString();
      await this.save();
      this.publish({ state: 'idle', current: null, fraction: null, message: null });
      return found;
    } catch (err) {
      this.publish({ state: 'error', current: null, fraction: null, message: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  }

  /** Checks GitHub for newer releases and installs them (and anything missing). */
  update(): Promise<void> {
    return this.run(true);
  }

  private run(checkUpdates: boolean): Promise<void> {
    if (this.running) return this.running;
    this.running = (async () => {
      await this.loaded;
      const netOptions: NetOptions = { fetch: this.options.fetch, userAgent: this.options.userAgent };
      try {
        const todo = ORDER.filter((id) => checkUpdates || !this.state.tools[id]);
        for (const id of todo) {
          const def = this.defs[id];
          this.publish({ state: 'checking', current: id, fraction: null, message: `Checking ${def.name}…` });
          const release = await latestRelease(def, netOptions);
          const have = this.state.tools[id]?.version ?? null;
          if (have && !isNewerTag(release.tag, have)) continue;
          this.publish({ state: 'installing', current: id, fraction: 0, message: `Downloading ${def.name} ${release.tag}…` });
          const exe = await installTool(def, release, join(this.dir, id), {
            ...netOptions,
            onProgress: (fraction) => this.publish({ fraction }),
          });
          await this.verify(def, exe);
          this.state.tools[id] = { version: release.tag, installedAt: new Date().toISOString() };
          await this.save();
          this.log.info(`tools: installed ${def.name} ${release.tag}${have ? ` (was ${have})` : ''}`);
        }
        if (checkUpdates) {
          this.state.checkedAt = new Date().toISOString();
          await this.save();
        }
        this.publish({ state: 'idle', current: null, fraction: null, message: null });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.log.warn('tools: install/update failed', err);
        this.publish({ state: 'error', fraction: null, message });
        throw err;
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** Runs the new executable once, so a file that doesn't start is reported now, not at the first download. */
  private async verify(def: ToolDef, exe: string): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const { stdout } = await runProcess(exe, ['--version'], { captureStdout: true, signal: controller.signal });
      this.log.info(`tools: ${def.name} --version: ${stdout.toString('utf8').split(/\r?\n/)[0]}`);
    } catch (err) {
      throw new Error(`${def.name} was downloaded but doesn't start: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    } finally {
      clearTimeout(timer);
    }
  }

  private async save(): Promise<void> {
    const file = this.stateFile();
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.tmp`, JSON.stringify(this.state, null, 2));
    await rename(`${file}.tmp`, file);
  }

  /** Weekly background update check, when the tools are installed and the setting is on. */
  startSchedule(): void {
    const tick = async (): Promise<void> => {
      await this.loaded;
      if (!(this.options.autoUpdate?.() ?? true) || !Object.keys(this.state.tools).length) return;
      const last = this.state.checkedAt ? Date.parse(this.state.checkedAt) : 0;
      if (Date.now() - last < WEEK_MS) return;
      await this.update().catch(() => undefined);
    };
    setTimeout(() => void tick(), 60_000);
    this.timer = setInterval(() => void tick(), CHECK_EVERY_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}

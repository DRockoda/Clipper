import { app } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSettings, parseSettingsPatch, type Settings } from '../shared/settings';

import { log } from './logging';
import { atomicWrite } from './projects';

/** The memory limit chosen in Settings, read before the app is ready (it has to be set before the pages start). */
export function savedMemoryLimitMb(): number | null {
  try {
    return parseSettings(JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf8'))).maxMemoryMb;
  } catch {
    return null;
  }
}

type Listener = (settings: Settings, changed: Array<keyof Settings>) => void;

/** App settings in `settings.json` (user data folder). Main owns them; the renderer reads and patches them over IPC. */
export class SettingsStore {
  private current: Settings;
  private readonly listeners = new Set<Listener>();
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly file: string = join(app.getPath('userData'), 'settings.json')) {
    let raw: unknown = {};
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn('settings file unreadable, using defaults', err);
    }
    this.current = parseSettings(raw);
  }

  get(): Settings {
    return this.current;
  }

  /** Applies a validated partial update and saves it. Unknown keys or bad values throw. */
  async update(patch: unknown): Promise<Settings> {
    const valid = parseSettingsPatch(patch);
    const changed = (Object.keys(valid) as Array<keyof Settings>).filter((k) => valid[k] !== this.current[k]);
    if (!changed.length) return this.current;
    this.current = { ...this.current, ...valid };
    const snapshot = JSON.stringify(this.current, null, 2);
    // Writes run one after another so an older write never lands last.
    this.writing = this.writing.then(() => atomicWrite(this.file, snapshot)).catch((err) => log.warn('settings save failed', err));
    await this.writing;
    for (const l of this.listeners) l(this.current, changed);
    return this.current;
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

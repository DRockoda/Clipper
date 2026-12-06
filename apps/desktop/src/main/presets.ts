import { EffectStackPresetSchema, PresetsFileSchema, TextStylePresetSchema, type PresetsFile } from '@clipper/core';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { log } from './logging';
import { atomicWrite } from './projects';

export type PresetKind = 'effects' | 'text';

/** Most presets of each kind kept (the oldest go first). */
export const MAX_PRESETS = 200;

/**
 * The user's saved effect stacks and text styles, in one JSON file in the app's data folder.
 * They belong to the app, not to a project, so every project can use them.
 */
export class PresetStore {
  private cache: PresetsFile | null = null;

  constructor(private readonly file: string) {}

  async list(): Promise<PresetsFile> {
    if (this.cache) return this.cache;
    try {
      this.cache = PresetsFileSchema.parse(JSON.parse(await readFile(this.file, 'utf8')));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn('presets file unreadable, starting empty', err);
      this.cache = PresetsFileSchema.parse({});
    }
    return this.cache;
  }

  /** Adds a preset, or replaces the one with the same id. */
  async save(kind: PresetKind, preset: unknown): Promise<PresetsFile> {
    const current = await this.list();
    const next: PresetsFile =
      kind === 'effects'
        ? { ...current, effects: upsert(current.effects, EffectStackPresetSchema.parse(preset)) }
        : { ...current, text: upsert(current.text, TextStylePresetSchema.parse(preset)) };
    return this.write(next);
  }

  async remove(kind: PresetKind, id: string): Promise<PresetsFile> {
    const current = await this.list();
    const next: PresetsFile =
      kind === 'effects'
        ? { ...current, effects: current.effects.filter((p) => p.id !== id) }
        : { ...current, text: current.text.filter((p) => p.id !== id) };
    return this.write(next);
  }

  private async write(next: PresetsFile): Promise<PresetsFile> {
    await atomicWrite(this.file, JSON.stringify(next, null, 2));
    this.cache = next;
    return next;
  }
}

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const rest = list.filter((p) => p.id !== item.id);
  return [...rest, item].slice(-MAX_PRESETS);
}

export const presetKindSchema = z.enum(['effects', 'text']);

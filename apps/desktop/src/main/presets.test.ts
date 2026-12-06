import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./logging', () => ({ log: { warn: vi.fn(), info: vi.fn() } }));
const { PresetStore } = await import('./presets');

let dir = '';
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('PresetStore', () => {
  it('starts empty, saves, replaces by id and removes', async () => {
    dir = await mkdtemp(join(tmpdir(), 'clipper-presets-'));
    const file = join(dir, 'presets.json');
    const store = new PresetStore(file);
    expect((await store.list()).effects).toEqual([]);
    await store.save('effects', { id: 'a', name: 'Punchy', effects: [{ type: 'punch-in', params: { amount: 1.2 } }] });
    await store.save('effects', { id: 'a', name: 'Punchier', effects: [] });
    let saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved.effects).toHaveLength(1);
    expect(saved.effects[0].name).toBe('Punchier');
    await store.save('text', { id: 't', name: 'Yellow', style: { color: '#ffd400' } });
    expect((await new PresetStore(file).list()).text[0]!.style.font).toBe('Montserrat');
    await store.remove('effects', 'a');
    saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved.effects).toEqual([]);
  });

  it('rejects invalid presets and survives a corrupt file', async () => {
    dir = await mkdtemp(join(tmpdir(), 'clipper-presets-'));
    const file = join(dir, 'presets.json');
    await writeFile(file, '{ not json');
    const store = new PresetStore(file);
    expect(await store.list()).toEqual({ version: 1, effects: [], text: [] });
    await expect(store.save('effects', { id: '', name: 'x', effects: [] })).rejects.toThrow();
  });
});

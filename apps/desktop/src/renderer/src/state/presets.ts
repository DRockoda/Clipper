import { newPresetId, type EffectStackPreset, type PresetsFile, type TextStylePreset } from '@clipper/core';
import { create } from 'zustand';
import { notify } from './editor';

/** The user's saved effect stacks and text styles, kept in step with main's presets file. */
export const usePresets = create<PresetsFile>(() => ({ version: 1, effects: [], text: [] }));

/** Which half of the Text tab is open: saving a style (from the tab or the Inspector) opens Saved, where it appears. */
export const useTextLibraryTab = create<{ tab: 'presets' | 'saved' }>(() => ({ tab: 'presets' }));

export function loadPresets(): void {
  window.clipper.presets
    .list()
    .then((file) => usePresets.setState(file))
    .catch((err: unknown) => console.warn('presets unavailable', err));
}

async function run(action: Promise<PresetsFile>, done: string): Promise<void> {
  try {
    usePresets.setState(await action);
    notify(done);
  } catch (err) {
    notify(`Couldn't save the preset: ${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

export function saveEffectPreset(name: string, effects: EffectStackPreset['effects']): Promise<void> {
  return run(window.clipper.presets.save('effects', { id: newPresetId(), name, effects }), `Saved “${name}” to My presets.`);
}

export function saveTextPreset(name: string, style: TextStylePreset['style'], animation: TextStylePreset['animation']): Promise<void> {
  return run(
    window.clipper.presets.save('text', { id: newPresetId(), name, style, animation }),
    `Saved “${name}” to the Saved tab of Text.`,
  ).then(() => useTextLibraryTab.setState({ tab: 'saved' }));
}

export function removePreset(kind: 'effects' | 'text', id: string): Promise<void> {
  return run(window.clipper.presets.remove(kind, id), 'Preset removed.');
}

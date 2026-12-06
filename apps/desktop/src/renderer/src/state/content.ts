import { buildLibrary, cubeToRgba8, effectDef, setPackLooks, type ContentLibrary } from '@clipper/core';
import { LUT_SIZE, setRegisteredLuts } from '@clipper/render';
import { create } from 'zustand';
import type { ContentPackInfo, ContentState } from '../../../shared/ipc';

interface ContentStoreState {
  library: ContentLibrary;
  info: ContentPackInfo[];
  state: ContentState['state'];
  message: string | null;
  lastCheck: string | null;
  /** Bumps whenever the packs change (components showing effect choices re-render on it). */
  revision: number;
}

/**
 * Content packs (SPEC §9.4) as the renderer uses them: text presets, effect presets, looks and
 * safe zones merged over the built-ins. Kept light so the hidden export window can load it too.
 */
export const useContent = create<ContentStoreState>(() => ({
  library: buildLibrary([], { hasEffect: () => true }),
  info: [],
  state: 'idle',
  message: null,
  lastCheck: null,
  revision: 0,
}));

function apply(snapshot: ContentState): void {
  const library = buildLibrary(snapshot.packs, { hasEffect: (type) => !!effectDef(type) });
  setRegisteredLuts(new Map(library.looks.map((l) => [l.id, cubeToRgba8(l.lut, LUT_SIZE)])));
  setPackLooks(library.looks);
  for (const problem of library.problems) console.warn(`content: ${problem}`);
  useContent.setState((s) => ({
    library,
    info: snapshot.info,
    state: snapshot.state,
    message: snapshot.message,
    lastCheck: snapshot.lastCheck,
    revision: s.revision + 1,
  }));
}

/** Loads the packs main has and follows its updates. Resolves once the first set is in place. */
export async function initContent(): Promise<void> {
  window.clipper.content.onChange(apply);
  try {
    apply(await window.clipper.content.get());
  } catch (err) {
    console.warn('content packs unavailable', err);
  }
}

/** Settings → "Check now". */
export async function checkContentNow(): Promise<ContentState> {
  const snapshot = await window.clipper.content.check();
  apply(snapshot);
  return snapshot;
}

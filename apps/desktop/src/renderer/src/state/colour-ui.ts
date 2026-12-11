import { isColourTool, updateItem, type Short } from '@clipper/core';
import { create } from 'zustand';

/** The clip being held on "compare": the preview draws it without its colour effects. Not part of the project. */
export const useColourUi = create<{ compareId: string | null }>(() => ({ compareId: null }));

/** The short with one clip's colour effects switched off, for the before/after comparison. The export never sees this. */
export function withoutGrade(short: Short, itemId: string): Short {
  return updateItem(short, itemId, (it) =>
    it.type === 'audio' ? it : { ...it, effects: it.effects.map((e) => (isColourTool(e.type) ? { ...e, enabled: false } : e)) },
  );
}

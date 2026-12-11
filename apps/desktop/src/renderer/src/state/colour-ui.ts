import { updateItem, type Short } from '@clipper/core';
import { create } from 'zustand';

export type ColourTab = 'basic' | 'curves' | 'wheels' | 'hsl' | 'lut';

/** How the Colour section is showing. Not part of the project. */
export const useColourUi = create<{ open: boolean; tab: ColourTab; compareId: string | null }>(() => ({
  open: false,
  tab: 'basic',
  /** The clip being held on "compare": the preview draws it without its grade. */
  compareId: null,
}));

/** The short with one clip's grade switched off, for the before/after comparison. The export never sees this. */
export function withoutGrade(short: Short, itemId: string): Short {
  return updateItem(short, itemId, (it) =>
    it.type === 'audio' ? it : { ...it, effects: it.effects.map((e) => (e.type === 'grade' ? { ...e, enabled: false } : e)) },
  );
}

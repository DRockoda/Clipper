import { create } from 'zustand';

/** How tall each row of the timeline is, by track id, once the user has dragged it. Rows nobody touched keep their usual height. */
export const MIN_ROW_H = 30;
export const MAX_ROW_H = 180;

interface RowHeights {
  heights: Record<string, number>;
  set: (trackId: string, height: number) => void;
}

export const useRowHeights = create<RowHeights>((set) => ({
  heights: {},
  set: (trackId, height) =>
    set((s) => ({ heights: { ...s.heights, [trackId]: Math.min(MAX_ROW_H, Math.max(MIN_ROW_H, Math.round(height))) } })),
}));

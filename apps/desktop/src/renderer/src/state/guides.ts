import { create } from 'zustand';

/** Guides drawn over the preview to line things up. They are for you only: they never show in the export. */
export interface Guides {
  /** The rule of thirds: two lines each way. */
  grid: boolean;
  /** Even squares across the whole frame. */
  squares: boolean;
  /** Vertical lines at the quarters, the middle one stronger. */
  lines: boolean;
}

const KEY = 'clipper.guides';

function load(): Guides {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Guides>;
    return { grid: !!v.grid, squares: !!v.squares, lines: !!v.lines };
  } catch {
    return { grid: false, squares: false, lines: false };
  }
}

export const useGuides = create<Guides>(() => load());

export function setGuide(name: keyof Guides, on: boolean): void {
  useGuides.setState({ [name]: on });
  localStorage.setItem(KEY, JSON.stringify(useGuides.getState()));
}

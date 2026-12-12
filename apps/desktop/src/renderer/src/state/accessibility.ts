import { create } from 'zustand';

/** Ways to make the app easier to see and use. They are kept on this computer and apply at once. */
export type ColourVision = 'none' | 'red-green' | 'blue-yellow' | 'mono';

export interface Accessibility {
  /** Colours that stay apart for people who confuse some hues: the clip colours and the accent change. */
  colourVision: ColourVision;
  /** How large the whole interface is, in percent. */
  size: 90 | 100 | 110 | 125 | 150;
  /** Stronger text and clearer borders. */
  contrast: boolean;
  /** No sliding or fading; things just appear. */
  reduceMotion: boolean;
  /** A thick outline round whatever the keyboard is on. */
  focusRing: boolean;
  /** Bigger buttons and rows, easier to hit. */
  roomy: boolean;
}

const KEY = 'clipper.accessibility';
const DEFAULTS: Accessibility = { colourVision: 'none', size: 100, contrast: false, reduceMotion: false, focusRing: false, roomy: false };

function load(): Accessibility {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Accessibility>) };
  } catch {
    return DEFAULTS;
  }
}

export const useAccessibility = create<Accessibility>(() => load());

/** Puts the choices on the page: attributes the style sheet reads, and the zoom of the window. */
export function applyAccessibility(a: Accessibility = useAccessibility.getState()): void {
  const root = document.documentElement;
  root.dataset.cvd = a.colourVision;
  root.dataset.contrast = String(a.contrast);
  root.dataset.reduceMotion = String(a.reduceMotion);
  root.dataset.focusRing = String(a.focusRing);
  root.dataset.roomy = String(a.roomy);
  window.clipper?.app.setZoom(a.size / 100);
}

export function setAccessibility(patch: Partial<Accessibility>): void {
  useAccessibility.setState(patch);
  localStorage.setItem(KEY, JSON.stringify(useAccessibility.getState()));
  applyAccessibility();
}

import { create } from 'zustand';

/** Ways to make the app easier to see and use. They are kept on this computer and apply at once. */
export type ColourVision = 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia' | 'mono';

type Matrix = number[][];

/** How each kind of colour blindness sees (rows: what red, green and blue become). */
const SIMULATION: Record<'protanopia' | 'deuteranopia' | 'tritanopia', Matrix> = {
  protanopia: [
    [0.567, 0.433, 0],
    [0.558, 0.442, 0],
    [0, 0.242, 0.758],
  ],
  deuteranopia: [
    [0.625, 0.375, 0],
    [0.7, 0.3, 0],
    [0, 0.3, 0.7],
  ],
  tritanopia: [
    [0.95, 0.05, 0],
    [0, 0.433, 0.567],
    [0, 0.475, 0.525],
  ],
};

/** Where the colours that cannot be told apart are moved to: into the channels that can be seen. */
const SHIFT: Record<'protanopia' | 'deuteranopia' | 'tritanopia', Matrix> = {
  protanopia: [
    [0, 0, 0],
    [0.7, 1, 0],
    [0.7, 0, 1],
  ],
  deuteranopia: [
    [0, 0, 0],
    [0.7, 1, 0],
    [0.7, 0, 1],
  ],
  tritanopia: [
    [1, 0, 0.7],
    [0, 1, 0.7],
    [0, 0, 0],
  ],
};

/**
 * The colour matrix that makes colours easier to tell apart for one kind of colour blindness
 * ("daltonisation"): the colours that get lost are pushed into the ones that stay visible.
 * Returned as the 20 numbers an SVG `feColorMatrix` takes.
 */
export function colourVisionMatrix(kind: 'protanopia' | 'deuteranopia' | 'tritanopia'): number[] {
  const sim = SIMULATION[kind];
  const shift = SHIFT[kind];
  // C = I + shift · (I − sim)
  const out: number[] = [];
  for (let r = 0; r < 3; r++) {
    const row: number[] = [];
    for (let c = 0; c < 3; c++) {
      let v = r === c ? 1 : 0;
      for (let k = 0; k < 3; k++) v += shift[r]![k]! * ((k === c ? 1 : 0) - sim[k]![c]!);
      row.push(Math.round(v * 1000) / 1000);
    }
    out.push(...row, 0, 0);
  }
  out.push(0, 0, 0, 1, 0);
  return out;
}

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
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Omit<Partial<Accessibility>, 'colourVision'> & { colourVision?: string };
    // The first version named the choices red-green and blue-yellow.
    const kind =
      saved.colourVision === 'red-green' ? 'deuteranopia' : saved.colourVision === 'blue-yellow' ? 'tritanopia' : saved.colourVision;
    return { ...DEFAULTS, ...saved, colourVision: (kind as ColourVision | undefined) ?? 'none' };
  } catch {
    return DEFAULTS;
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** The hidden SVG the page's colour filter points at; its matrix is the one for the chosen kind. */
function setColourFilter(kind: ColourVision): void {
  let svg: Element | null = document.getElementById('clipper-cvd');
  if (!svg) {
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.id = 'clipper-cvd';
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('style', 'position:absolute');
    svg.innerHTML = '<filter id="clipper-cvd-filter" color-interpolation-filters="sRGB"><feColorMatrix type="matrix"/></filter>';
    document.body.appendChild(svg);
  }
  if (kind === 'protanopia' || kind === 'deuteranopia' || kind === 'tritanopia') {
    svg.querySelector('feColorMatrix')?.setAttribute('values', colourVisionMatrix(kind).join(' '));
  }
}

export const useAccessibility = create<Accessibility>(() => load());

/** Puts the choices on the page: attributes the style sheet reads, and the zoom of the window. */
export function applyAccessibility(a: Accessibility = useAccessibility.getState()): void {
  const root = document.documentElement;
  setColourFilter(a.colourVision);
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

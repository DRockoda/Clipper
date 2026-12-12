import type { Short, TextStyle } from '@clipper/core';
import { textFont } from '@clipper/render';
import antonUrl from '../../../../../resources/fonts/Anton-Regular.ttf?url';
import archivoBlackUrl from '../../../../../resources/fonts/ArchivoBlack-Regular.ttf?url';
import bangersUrl from '../../../../../resources/fonts/Bangers-Regular.ttf?url';
import bebasUrl from '../../../../../resources/fonts/BebasNeue-Regular.ttf?url';
import interUrl from '../../../../../resources/fonts/Inter-Variable.ttf?url';
import lilitaUrl from '../../../../../resources/fonts/LilitaOne-Regular.ttf?url';
import luckiestUrl from '../../../../../resources/fonts/LuckiestGuy-Regular.ttf?url';
import montserratUrl from '../../../../../resources/fonts/Montserrat-Variable.ttf?url';
import oswaldUrl from '../../../../../resources/fonts/Oswald-Variable.ttf?url';
import robotoUrl from '../../../../../resources/fonts/Roboto-Variable.ttf?url';
import openSansUrl from '../../../../../resources/fonts/OpenSans-Variable.ttf?url';
import ralewayUrl from '../../../../../resources/fonts/Raleway-Variable.ttf?url';
import rubikUrl from '../../../../../resources/fonts/Rubik-Variable.ttf?url';
import nunitoUrl from '../../../../../resources/fonts/Nunito-Variable.ttf?url';
import russoUrl from '../../../../../resources/fonts/RussoOne-Regular.ttf?url';
import playfairUrl from '../../../../../resources/fonts/PlayfairDisplay-Variable.ttf?url';
import pacificoUrl from '../../../../../resources/fonts/Pacifico-Regular.ttf?url';
import dancingUrl from '../../../../../resources/fonts/DancingScript-Variable.ttf?url';
import caveatUrl from '../../../../../resources/fonts/Caveat-Variable.ttf?url';
import poppinsBlackUrl from '../../../../../resources/fonts/Poppins-Black.ttf?url';
import poppinsBoldUrl from '../../../../../resources/fonts/Poppins-Bold.ttf?url';
import poppinsExtraBoldUrl from '../../../../../resources/fonts/Poppins-ExtraBold.ttf?url';
import poppinsRegularUrl from '../../../../../resources/fonts/Poppins-Regular.ttf?url';
import poppinsSemiBoldUrl from '../../../../../resources/fonts/Poppins-SemiBold.ttf?url';

/** Fonts that ship with the app (resources/fonts, SIL OFL / Apache 2.0) and common Windows fonts. */

export type FontGroup = 'clean' | 'bold' | 'serif' | 'fun' | 'windows';

/** The groups the font list is shown in, in order. */
export const FONT_GROUPS: Array<{ id: FontGroup; label: string }> = [
  { id: 'clean', label: 'Clean' },
  { id: 'bold', label: 'Bold and headline' },
  { id: 'serif', label: 'Serif' },
  { id: 'fun', label: 'Handwriting and fun' },
  { id: 'windows', label: 'On this computer (Windows)' },
];

export interface FontChoice {
  family: string;
  /** Weights it has; others are synthesized by the browser. */
  weights: number[];
  bundled: boolean;
  group: FontGroup;
}

const range = (from: number, to: number): number[] => Array.from({ length: (to - from) / 100 + 1 }, (_, i) => from + i * 100);

const FACES: Array<{ family: string; url: string; weight: string }> = [
  { family: 'Montserrat', url: montserratUrl, weight: '100 900' },
  { family: 'Inter', url: interUrl, weight: '100 900' },
  { family: 'Oswald', url: oswaldUrl, weight: '200 700' },
  { family: 'Poppins', url: poppinsRegularUrl, weight: '400' },
  { family: 'Poppins', url: poppinsSemiBoldUrl, weight: '600' },
  { family: 'Poppins', url: poppinsBoldUrl, weight: '700' },
  { family: 'Poppins', url: poppinsExtraBoldUrl, weight: '800' },
  { family: 'Poppins', url: poppinsBlackUrl, weight: '900' },
  { family: 'Anton', url: antonUrl, weight: '400' },
  { family: 'Bangers', url: bangersUrl, weight: '400' },
  { family: 'Archivo Black', url: archivoBlackUrl, weight: '400' },
  { family: 'Luckiest Guy', url: luckiestUrl, weight: '400' },
  { family: 'Bebas Neue', url: bebasUrl, weight: '400' },
  { family: 'Lilita One', url: lilitaUrl, weight: '400' },
  { family: 'Roboto', url: robotoUrl, weight: '100 900' },
  { family: 'Open Sans', url: openSansUrl, weight: '300 800' },
  { family: 'Raleway', url: ralewayUrl, weight: '100 900' },
  { family: 'Rubik', url: rubikUrl, weight: '300 900' },
  { family: 'Nunito', url: nunitoUrl, weight: '200 900' },
  { family: 'Russo One', url: russoUrl, weight: '400' },
  { family: 'Playfair Display', url: playfairUrl, weight: '400 900' },
  { family: 'Pacifico', url: pacificoUrl, weight: '400' },
  { family: 'Dancing Script', url: dancingUrl, weight: '400 700' },
  { family: 'Caveat', url: caveatUrl, weight: '400 700' },
];

export const FONT_CHOICES: FontChoice[] = [
  { family: 'Montserrat', weights: range(100, 900), bundled: true, group: 'clean' },
  { family: 'Poppins', weights: [400, 600, 700, 800, 900], bundled: true, group: 'clean' },
  { family: 'Inter', weights: range(100, 900), bundled: true, group: 'clean' },
  { family: 'Oswald', weights: range(200, 700), bundled: true, group: 'bold' },
  { family: 'Anton', weights: [400], bundled: true, group: 'bold' },
  { family: 'Bebas Neue', weights: [400], bundled: true, group: 'bold' },
  { family: 'Bangers', weights: [400], bundled: true, group: 'fun' },
  { family: 'Luckiest Guy', weights: [400], bundled: true, group: 'fun' },
  { family: 'Lilita One', weights: [400], bundled: true, group: 'bold' },
  { family: 'Archivo Black', weights: [400], bundled: true, group: 'bold' },
  { family: 'Roboto', weights: range(100, 900), bundled: true, group: 'clean' },
  { family: 'Open Sans', weights: range(300, 800), bundled: true, group: 'clean' },
  { family: 'Raleway', weights: range(100, 900), bundled: true, group: 'clean' },
  { family: 'Rubik', weights: range(300, 900), bundled: true, group: 'clean' },
  { family: 'Nunito', weights: range(200, 900), bundled: true, group: 'clean' },
  { family: 'Russo One', weights: [400], bundled: true, group: 'bold' },
  { family: 'Playfair Display', weights: range(400, 900), bundled: true, group: 'serif' },
  { family: 'Pacifico', weights: [400], bundled: true, group: 'fun' },
  { family: 'Dancing Script', weights: range(400, 700), bundled: true, group: 'fun' },
  { family: 'Caveat', weights: range(400, 700), bundled: true, group: 'fun' },
  { family: 'Arial', weights: [400, 700], bundled: false, group: 'windows' },
  { family: 'Segoe UI', weights: [300, 400, 600, 700, 900], bundled: false, group: 'windows' },
  { family: 'Impact', weights: [400], bundled: false, group: 'windows' },
  { family: 'Georgia', weights: [400, 700], bundled: false, group: 'windows' },
  { family: 'Verdana', weights: [400, 700], bundled: false, group: 'windows' },
  { family: 'Trebuchet MS', weights: [400, 700], bundled: false, group: 'windows' },
  { family: 'Comic Sans MS', weights: [400, 700], bundled: false, group: 'windows' },
];

/** The fonts the app itself is drawn in, and the ones graphic cards use: these load first, before anything is shown. */
const INTERFACE_FAMILIES = new Set(['Inter', 'Montserrat']);

let loading: Promise<void> | null = null;
let everything: Promise<void> | null = null;
const faces: Array<{ family: string; face: FontFace }> = [];

const warn = (err: unknown): void => console.warn('Some bundled fonts failed to load', err);

/**
 * Registers every bundled font (free: nothing is read yet) and loads the ones the interface needs. The rest are loaded by
 * {@link loadAllFonts} in the background, or the moment a short's text asks for one. Text drawn before this resolves uses
 * a fallback.
 */
export function loadBundledFonts(): Promise<void> {
  if (!loading) {
    for (const { family, url, weight } of FACES) {
      const face = new FontFace(family, `url("${url}")`, { weight, display: 'block' });
      document.fonts.add(face);
      faces.push({ family, face });
    }
    loading = Promise.all(faces.filter((f) => INTERFACE_FAMILIES.has(f.family)).map((f) => f.face.load())).then(() => undefined, warn);
  }
  return loading;
}

/**
 * Loads the other bundled fonts one by one while the app is idle, so starting up reads two font files instead of
 * twenty-four and the text styles are ready by the time anyone opens them.
 */
export function loadAllFonts(): Promise<void> {
  if (!everything) {
    everything = loadBundledFonts().then(async () => {
      const idle = (): Promise<void> =>
        new Promise((resolve) =>
          typeof requestIdleCallback === 'function' ? requestIdleCallback(() => resolve(), { timeout: 1500 }) : setTimeout(resolve, 50),
        );
      for (const { family, face } of faces) {
        if (INTERFACE_FAMILIES.has(family) || face.status === 'loaded') continue;
        await idle();
        await face.load().catch(warn);
      }
    });
  }
  return everything;
}

/** Waits until every font the short's text uses is ready (export calls this first). */
export async function loadFontsFor(short: Short): Promise<void> {
  await loadBundledFonts();
  // A font that is not loaded yet is read now, when the text needs it.
  const loads: Array<Promise<unknown>> = [];
  for (const track of short.tracks)
    for (const item of track.items) {
      if (item.type !== 'text') continue;
      if (item.card) {
        // Cards are drawn in Inter and Montserrat.
        loads.push(
          document.fonts.load('400 64px "Inter"', 'A').catch(() => undefined),
          document.fonts.load('800 64px "Montserrat"', 'A').catch(() => undefined),
        );
        continue;
      }
      const style: Pick<TextStyle, 'font' | 'weight' | 'italic'> = item.style;
      loads.push(document.fonts.load(textFont(style, 64), item.content || 'A').catch(() => undefined));
    }
  await Promise.all(loads);
}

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
import poppinsBlackUrl from '../../../../../resources/fonts/Poppins-Black.ttf?url';
import poppinsBoldUrl from '../../../../../resources/fonts/Poppins-Bold.ttf?url';
import poppinsExtraBoldUrl from '../../../../../resources/fonts/Poppins-ExtraBold.ttf?url';
import poppinsRegularUrl from '../../../../../resources/fonts/Poppins-Regular.ttf?url';
import poppinsSemiBoldUrl from '../../../../../resources/fonts/Poppins-SemiBold.ttf?url';

/** Fonts that ship with the app (resources/fonts, SIL OFL / Apache 2.0) and common Windows fonts. */

export interface FontChoice {
  family: string;
  /** Weights it has; others are synthesized by the browser. */
  weights: number[];
  bundled: boolean;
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
];

export const FONT_CHOICES: FontChoice[] = [
  { family: 'Montserrat', weights: range(100, 900), bundled: true },
  { family: 'Poppins', weights: [400, 600, 700, 800, 900], bundled: true },
  { family: 'Inter', weights: range(100, 900), bundled: true },
  { family: 'Oswald', weights: range(200, 700), bundled: true },
  { family: 'Anton', weights: [400], bundled: true },
  { family: 'Bebas Neue', weights: [400], bundled: true },
  { family: 'Bangers', weights: [400], bundled: true },
  { family: 'Luckiest Guy', weights: [400], bundled: true },
  { family: 'Lilita One', weights: [400], bundled: true },
  { family: 'Archivo Black', weights: [400], bundled: true },
  { family: 'Arial', weights: [400, 700], bundled: false },
  { family: 'Segoe UI', weights: [300, 400, 600, 700, 900], bundled: false },
  { family: 'Impact', weights: [400], bundled: false },
  { family: 'Georgia', weights: [400, 700], bundled: false },
  { family: 'Verdana', weights: [400, 700], bundled: false },
  { family: 'Trebuchet MS', weights: [400, 700], bundled: false },
  { family: 'Comic Sans MS', weights: [400, 700], bundled: false },
];

let loading: Promise<void> | null = null;

/** Registers and loads the bundled fonts (once). Text drawn before this resolves uses a fallback. */
export function loadBundledFonts(): Promise<void> {
  if (!loading) {
    loading = Promise.all(
      FACES.map(async ({ family, url, weight }) => {
        const face = new FontFace(family, `url("${url}")`, { weight, display: 'block' });
        document.fonts.add(face);
        await face.load();
      }),
    ).then(
      () => undefined,
      (err) => console.warn('Some bundled fonts failed to load', err),
    );
  }
  return loading;
}

/** Waits until every font the short's text uses is ready (export calls this first). */
export async function loadFontsFor(short: Short): Promise<void> {
  await loadBundledFonts();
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
      const style: Pick<TextStyle, 'font' | 'weight'> = item.style;
      loads.push(document.fonts.load(textFont(style, 64), item.content || 'A').catch(() => undefined));
    }
  await Promise.all(loads);
}

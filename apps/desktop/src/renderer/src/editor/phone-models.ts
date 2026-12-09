/**
 * Phones the preview can be shown on. Sizes are the screen in the phone's own points (iPhone) or
 * dp (Android), so the picture has the real proportions; bezels are the black edge round the screen.
 * The iPhone 18 Pro Max is not out yet: it uses the iPhone 17 Pro Max's screen until Apple says otherwise.
 */

export type Cutout = 'island' | 'punch' | 'drop' | 'none';
export type StatusBar = 'ios-island' | 'ios-classic' | 'android';

export interface PhoneModel {
  id: string;
  name: string;
  maker: 'Apple' | 'Samsung' | 'Google';
  /** Screen diagonal, inches. */
  inches: number;
  /** Screen size in points (dp). */
  width: number;
  height: number;
  /** The screen's corner radius. */
  radius: number;
  /** Black edge: sides, top, bottom. */
  bezel: { side: number; top: number; bottom: number };
  cutout: Cutout;
  /** Where the cutout sits: width, height and the gap above it. */
  cutoutSize?: { w: number; h: number; top: number };
  status: StatusBar;
  /** The phone's body colour. */
  body: string;
  /** What the system keeps for itself on the screen: the status bar on top and the gesture area below. */
  inset: { top: number; bottom: number };
  /** A home button under the screen (the iPhone SE). */
  homeButton?: boolean;
  /** A gesture bar under the picture (every phone without a home button). */
  gestureBar?: 'ios' | 'android';
}

export const PHONES: ReadonlyArray<PhoneModel> = [
  {
    id: 'iphone-18-pro-max',
    name: 'iPhone 18 Pro Max',
    maker: 'Apple',
    inches: 6.9,
    width: 440,
    height: 956,
    radius: 62,
    bezel: { side: 5, top: 5, bottom: 5 },
    cutout: 'island',
    cutoutSize: { w: 120, h: 35, top: 11 },
    inset: { top: 59, bottom: 34 },
    status: 'ios-island',
    body: '#3a3b40',
    gestureBar: 'ios',
  },
  {
    id: 'iphone-16-pro',
    name: 'iPhone 16 Pro',
    maker: 'Apple',
    inches: 6.3,
    width: 402,
    height: 874,
    radius: 55,
    bezel: { side: 5, top: 5, bottom: 5 },
    cutout: 'island',
    cutoutSize: { w: 124, h: 36, top: 11 },
    inset: { top: 59, bottom: 34 },
    status: 'ios-island',
    body: '#5b5750',
    gestureBar: 'ios',
  },
  {
    id: 'iphone-se',
    name: 'iPhone SE (3rd gen)',
    maker: 'Apple',
    inches: 4.7,
    width: 375,
    height: 667,
    radius: 0,
    bezel: { side: 16, top: 70, bottom: 76 },
    cutout: 'none',
    inset: { top: 20, bottom: 0 },
    status: 'ios-classic',
    body: '#16161a',
    homeButton: true,
  },
  {
    id: 'galaxy-s25-ultra',
    name: 'Galaxy S25 Ultra',
    maker: 'Samsung',
    inches: 6.9,
    width: 412,
    height: 892,
    radius: 22,
    bezel: { side: 4, top: 4, bottom: 4 },
    cutout: 'punch',
    cutoutSize: { w: 15, h: 15, top: 12 },
    inset: { top: 34, bottom: 24 },
    status: 'android',
    body: '#55585e',
    gestureBar: 'android',
  },
  {
    id: 'pixel-9-pro',
    name: 'Pixel 9 Pro',
    maker: 'Google',
    inches: 6.3,
    width: 412,
    height: 919,
    radius: 40,
    bezel: { side: 5, top: 5, bottom: 5 },
    cutout: 'punch',
    cutoutSize: { w: 16, h: 16, top: 13 },
    inset: { top: 36, bottom: 24 },
    status: 'android',
    body: '#2b2d30',
    gestureBar: 'android',
  },
  {
    id: 'galaxy-a16',
    name: 'Galaxy A16',
    maker: 'Samsung',
    inches: 6.7,
    width: 360,
    height: 780,
    radius: 20,
    bezel: { side: 8, top: 11, bottom: 20 },
    cutout: 'drop',
    cutoutSize: { w: 34, h: 15, top: 0 },
    inset: { top: 30, bottom: 24 },
    status: 'android',
    body: '#1a1c20',
    gestureBar: 'android',
  },
];

export function phoneModel(id: string): PhoneModel {
  return PHONES.find((p) => p.id === id) ?? PHONES[0]!;
}

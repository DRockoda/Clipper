import { COLOUR_TOOL_KEYS, COLOUR_TOOLS, type ColourTool } from '../colour-tools';
import { CURVE_CHANNELS, HSL_BANDS, WHEELS } from '../grade';
import type { EffectDef } from './effects';
import { color, n, select } from './helpers';
import type { ParamDef } from './params';
import type { TransitionDef } from './transitions';

/**
 * The "studio" set: the advanced colour controls and blend modes (each has its own place in the Inspector), weather and film
 * overlays, more motion effects, and more transitions.
 */

export const BLEND_MODES: Array<[string, string]> = [
  ['normal', 'Normal'],
  ['screen', 'Screen'],
  ['multiply', 'Multiply'],
  ['overlay', 'Overlay'],
  ['soft-light', 'Soft light'],
  ['lighten', 'Lighten'],
  ['darken', 'Darken'],
  ['add', 'Add'],
  ['difference', 'Difference'],
];

const signed = (key: string, label: string): ParamDef => n(key, label, -1, 1, 0, { step: 0.01, unit: 'percent' });
const level = (key: string, label: string): ParamDef => n(key, label, 0, 1, 0, { step: 0.01, unit: 'percent' });
const text = (key: string): ParamDef => ({ type: 'text', key, label: key, default: '' });

const GRADE_PARAMS: ParamDef[] = [
  n('exposure', 'Exposure', -2, 2, 0, { step: 0.01 }),
  signed('contrast', 'Contrast'),
  signed('highlights', 'Highlights'),
  signed('shadows', 'Shadows'),
  signed('whites', 'Whites'),
  signed('blacks', 'Blacks'),
  signed('temperature', 'Temperature'),
  signed('tint', 'Tint'),
  signed('saturation', 'Saturation'),
  signed('vibrance', 'Vibrance'),
  n('hue', 'Hue', -180, 180, 0, { unit: 'deg' }),
  level('fade', 'Fade'),
  level('sharpen', 'Sharpen'),
  signed('clarity', 'Clarity'),
  signed('vignette', 'Vignette'),
  ...CURVE_CHANNELS.map(text),
  ...WHEELS.flatMap((w) => [
    n(`${w.id}X`, `${w.label} colour X`, -1, 1, 0, { step: 0.01 }),
    n(`${w.id}Y`, `${w.label} colour Y`, -1, 1, 0, { step: 0.01 }),
    signed(`${w.id}L`, `${w.label} level`),
  ]),
  ...HSL_BANDS.flatMap((b) => [
    signed(`hsl_${b.id}_h`, `${b.label} hue`),
    signed(`hsl_${b.id}_s`, `${b.label} saturation`),
    signed(`hsl_${b.id}_l`, `${b.label} lightness`),
  ]),
  text('lutData'),
  text('lutName'),
  n('lutAmount', 'LUT strength', 0, 1, 1, { step: 0.01, unit: 'percent' }),
];

/** One effect per advanced colour tool, each holding its own part of the grade settings. */
function colourTools(): EffectDef[] {
  const names: Record<ColourTool, [string, string]> = {
    'colour-correction': ['Colour correction', 'Exposure, contrast, temperature, saturation, sharpness and more, with auto correct.'],
    'colour-wheels': ['Colour wheels', 'Tint shadows, midtones and highlights separately.'],
    'colour-curves': ['Curves', 'Tone curves for all channels, red, green and blue.'],
    'colour-hsl': ['HSL', 'Change one colour at a time: its hue, saturation and lightness.'],
    'colour-lut': ['LUT', 'Use a .cube look made in another app.'],
  };
  return COLOUR_TOOLS.map((type) => ({
    type,
    name: names[type][0],
    category: 'advanced',
    kind: 'pixel',
    description: names[type][1],
    appliesTo: ['video'],
    params: GRADE_PARAMS.filter((p) => COLOUR_TOOL_KEYS[type].includes(p.key)),
    single: true,
  }));
}

export const STUDIO_EFFECTS: EffectDef[] = [
  ...colourTools(),
  {
    type: 'blend',
    name: 'Blend mode',
    category: 'stylize',
    kind: 'composite',
    description: 'How the clip mixes with what is under it.',
    appliesTo: ['video', 'text'],
    params: [select('mode', 'Blend', BLEND_MODES, 'normal')],
    hidden: true,
    single: true,
  },
  // ---- weather and film
  {
    type: 'snow',
    name: 'Snow',
    category: 'overlay',
    kind: 'pixel',
    description: 'Falling snow.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 0.6, { step: 0.01, unit: 'percent' }), n('speed', 'Speed', 0.1, 3, 1, { step: 0.05, unit: 'x' })],
  },
  {
    type: 'rain',
    name: 'Rain',
    category: 'overlay',
    kind: 'pixel',
    description: 'Streaks of rain.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 0.6, { step: 0.01, unit: 'percent' }), n('speed', 'Speed', 0.1, 3, 1, { step: 0.05, unit: 'x' })],
  },
  {
    type: 'sparkle',
    name: 'Sparkles',
    category: 'overlay',
    kind: 'pixel',
    description: 'Twinkling points of light.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 0.6, { step: 0.01, unit: 'percent' }), color('color', 'Colour', '#fff2c2')],
  },
  {
    type: 'light-leak',
    name: 'Light leak',
    category: 'overlay',
    kind: 'pixel',
    description: 'Warm light drifting in from the edges.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 0.7, { step: 0.01, unit: 'percent' }), color('color', 'Colour', '#ff8a3d')],
  },
  {
    type: 'old-film',
    name: 'Old film',
    category: 'overlay',
    kind: 'pixel',
    description: 'Scratches, dust and flicker.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 0.7, { step: 0.01, unit: 'percent' })],
  },
  {
    type: 'tv-static',
    name: 'TV static',
    category: 'overlay',
    kind: 'pixel',
    description: 'Snowy interference with a rolling bar.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 0.4, { step: 0.01, unit: 'percent' })],
  },
  // ---- more looks and motion
  {
    type: 'spotlight',
    name: 'Spotlight',
    category: 'stylize',
    kind: 'pixel',
    description: 'Darkens everything outside a soft circle.',
    appliesTo: ['video'],
    params: [
      n('x', 'Centre X', 0, 1, 0.5, { step: 0.01, unit: 'percent' }),
      n('y', 'Centre Y', 0, 1, 0.45, { step: 0.01, unit: 'percent' }),
      n('size', 'Size', 0.05, 1, 0.35, { step: 0.01, unit: 'percent' }),
      n('dark', 'Darkness', 0, 1, 0.75, { step: 0.01, unit: 'percent' }),
    ],
  },
  {
    type: 'repeat-grid',
    name: 'Repeat grid',
    category: 'distort',
    kind: 'pixel',
    description: 'The picture repeated in a grid.',
    appliesTo: ['video'],
    params: [n('count', 'Across', 2, 5, 2, { step: 1 })],
  },
  {
    type: 'strobe',
    name: 'Strobe',
    category: 'fade',
    kind: 'pixel',
    description: 'Blinks the picture with a colour.',
    appliesTo: ['video'],
    params: [
      n('speed', 'Speed', 1, 15, 6, { unit: 'Hz', step: 0.5 }),
      n('intensity', 'Intensity', 0, 1, 0.7, { step: 0.01, unit: 'percent' }),
      color('color', 'Colour', '#ffffff'),
    ],
  },
  {
    type: 'pulse',
    name: 'Zoom pulse',
    category: 'motion',
    kind: 'geometry',
    description: 'Bumps in and out like a heartbeat.',
    appliesTo: ['video', 'text'],
    params: [
      n('amount', 'Amount', 0, 0.5, 0.08, { step: 0.01, unit: 'percent' }),
      n('speed', 'Beats per second', 0.5, 6, 2, { step: 0.1, unit: 'Hz' }),
    ],
  },
  {
    type: 'swing',
    name: 'Swing',
    category: 'motion',
    kind: 'geometry',
    description: 'Rocks from side to side.',
    appliesTo: ['video', 'text'],
    params: [n('angle', 'Angle', 0, 30, 6, { unit: 'deg', step: 0.5 }), n('speed', 'Speed', 0.1, 5, 1, { step: 0.1, unit: 'Hz' })],
  },
  {
    type: 'float',
    name: 'Float',
    category: 'motion',
    kind: 'geometry',
    description: 'Drifts gently up and down.',
    appliesTo: ['video', 'text'],
    params: [n('amount', 'Distance', 0, 200, 40, { unit: 'px' }), n('speed', 'Speed', 0.1, 4, 0.7, { step: 0.1, unit: 'Hz' })],
  },
  {
    type: 'spin-motion',
    name: 'Spin round',
    category: 'motion',
    kind: 'geometry',
    description: 'Turns the clip round and round.',
    appliesTo: ['video', 'text'],
    params: [n('speed', 'Turns per second', -3, 3, 0.5, { step: 0.05, unit: 'Hz' })],
  },
];

const transition = (type: string, name: string, description: string, duration = 500_000, params: ParamDef[] = []): TransitionDef => ({
  type,
  name,
  kind: 'video',
  description,
  defaultDuration: duration,
  params,
});

const SOFT = n('softness', 'Softness', 0, 1, 0.1, { step: 0.01, unit: 'percent' });

export const STUDIO_TRANSITIONS: TransitionDef[] = [
  transition('liquid', 'Liquid', 'One picture melts into the next.', 600_000),
  transition('page-turn', 'Page turn', 'The first clip peels away like a page.', 600_000),
  transition('shutter', 'Shutter', 'A camera shutter closes and opens on the next clip.', 450_000),
  transition('rgb-split', 'Colour split', 'The colours pull apart and come back together.', 400_000),
  transition('shake-cut', 'Shake cut', 'A hard shake carries the cut.', 400_000),
  transition('cube', 'Cube', 'The clips turn like two sides of a box.', 600_000),
  transition('squeeze', 'Squeeze', 'The first clip is squeezed away.', 450_000),
  transition('heart-wipe', 'Heart wipe', 'The next clip grows out of a heart.', 600_000, [SOFT]),
  transition('star-wipe', 'Star wipe', 'The next clip grows out of a star.', 600_000, [SOFT]),
  transition('diamond-wipe', 'Diamond wipe', 'The next clip grows out of a diamond.', 500_000, [SOFT]),
  transition('dreamy', 'Dreamy', 'A soft white haze between the clips.', 700_000),
  transition('bounce-in', 'Bounce', 'The next clip drops in and bounces.', 700_000),
];

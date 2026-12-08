import type { EffectDef } from './effects';
import { color, n, select } from './helpers';
import type { TransitionDef } from './transitions';

/** More effects and transitions, in the spirit of what the popular editors ship (SPEC §6.8). */

const pct = { step: 0.01, unit: 'percent' } as const;
const BOTH = ['video', 'text'] as const;

export const EXTRA_EFFECTS: EffectDef[] = [
  // ---- blur
  {
    type: 'zoom-blur',
    name: 'Zoom blur',
    category: 'blur',
    kind: 'pixel',
    description: 'Streaks outward from the middle, like a fast push-in.',
    appliesTo: BOTH,
    params: [n('amount', 'Amount', 0, 1, 0.4, pct), n('centerX', 'Centre X', 0, 1, 0.5, pct), n('centerY', 'Centre Y', 0, 1, 0.5, pct)],
  },
  {
    type: 'tilt-shift',
    name: 'Tilt-shift',
    category: 'blur',
    kind: 'pixel',
    description: 'Keeps a band sharp and blurs above and below it, for a miniature look.',
    appliesTo: ['video'],
    params: [
      n('radius', 'Blur', 0, 80, 22, { unit: 'px' }),
      n('focus', 'Focus line', 0, 1, 0.5, pct),
      n('band', 'Sharp band', 0, 1, 0.25, pct),
    ],
  },
  // ---- colour
  {
    type: 'invert',
    name: 'Invert',
    category: 'color',
    kind: 'pixel',
    description: 'Swaps every colour for its opposite, like a photo negative.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 1, pct)],
  },
  {
    type: 'sepia',
    name: 'Sepia',
    category: 'color',
    kind: 'pixel',
    description: 'An old brown-toned photograph.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 1, pct)],
  },
  {
    type: 'duotone',
    name: 'Duotone',
    category: 'color',
    kind: 'pixel',
    description: 'Paints the picture with two colours, one for shadows and one for highlights.',
    appliesTo: ['video'],
    params: [color('shadow', 'Shadows', '#1b1464'), color('highlight', 'Highlights', '#ff5fa2'), n('intensity', 'Intensity', 0, 1, 1, pct)],
  },
  {
    type: 'posterize',
    name: 'Posterize',
    category: 'color',
    kind: 'pixel',
    description: 'Flat bands of colour, like a screen print.',
    appliesTo: ['video'],
    params: [n('levels', 'Levels', 2, 16, 5, { step: 1 })],
  },
  {
    type: 'threshold',
    name: 'Black & white cut-out',
    category: 'color',
    kind: 'pixel',
    description: 'Every pixel becomes pure black or pure white.',
    appliesTo: ['video'],
    params: [n('level', 'Level', 0, 1, 0.5, pct), n('softness', 'Softness', 0, 1, 0.05, pct)],
  },
  {
    type: 'fade-colour',
    name: 'Washed out',
    category: 'color',
    kind: 'pixel',
    description: 'Lifts the blacks and takes the colour down, like old film stock.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 0.5, pct)],
  },
  {
    type: 'colorize',
    name: 'Colourize',
    category: 'color',
    kind: 'pixel',
    description: 'Washes the whole picture in one colour while keeping its light and dark.',
    appliesTo: ['video'],
    params: [color('color', 'Colour', '#ff7a45'), n('amount', 'Amount', 0, 1, 0.6, pct)],
  },
  // ---- stylize
  {
    type: 'emboss',
    name: 'Emboss',
    category: 'stylize',
    kind: 'pixel',
    description: 'Makes the picture look carved in relief.',
    appliesTo: ['video'],
    params: [n('strength', 'Strength', 0, 4, 1.5, { step: 0.01 }), n('angle', 'Light from', 0, 360, 315, { unit: 'deg' })],
  },
  {
    type: 'glow',
    name: 'Glow',
    category: 'stylize',
    kind: 'pixel',
    description: 'A soft bloom around the bright parts.',
    appliesTo: ['video'],
    params: [
      n('radius', 'Radius', 0, 100, 28, { unit: 'px' }),
      n('intensity', 'Intensity', 0, 2, 0.9, { step: 0.01 }),
      n('threshold', 'Only above', 0, 1, 0.55, pct),
    ],
  },
  {
    type: 'chromatic-aberration',
    name: 'Chromatic aberration',
    category: 'stylize',
    kind: 'pixel',
    description: 'Red and blue fringes that grow toward the edges, like a cheap lens.',
    appliesTo: BOTH,
    params: [n('amount', 'Amount', 0, 40, 8, { unit: 'px' })],
  },
  {
    type: 'scanlines',
    name: 'Scanlines',
    category: 'stylize',
    kind: 'pixel',
    description: 'Thin dark lines across the picture, like an old screen.',
    appliesTo: ['video'],
    params: [
      n('amount', 'Darkness', 0, 1, 0.35, pct),
      n('spacing', 'Spacing', 2, 20, 4, { unit: 'px' }),
      n('roll', 'Roll speed', 0, 10, 0, { step: 0.1 }),
    ],
  },
  {
    type: 'vhs',
    name: 'VHS tape',
    category: 'stylize',
    kind: 'pixel',
    description: 'Wobbling lines, smeared colour and tape noise.',
    appliesTo: ['video'],
    params: [
      n('wobble', 'Wobble', 0, 1, 0.4, pct),
      n('bleed', 'Colour smear', 0, 40, 10, { unit: 'px' }),
      n('noise', 'Noise', 0, 1, 0.25, pct),
    ],
  },
  {
    type: 'halftone',
    name: 'Halftone',
    category: 'stylize',
    kind: 'pixel',
    description: 'A grid of dots, like a comic or a newspaper.',
    appliesTo: ['video'],
    params: [n('size', 'Dot size', 4, 60, 14, { unit: 'px' }), n('mix', 'Mix with picture', 0, 1, 0, pct)],
  },
  {
    type: 'edges',
    name: 'Edges / sketch',
    category: 'stylize',
    kind: 'pixel',
    description: 'Draws the outlines of the picture.',
    appliesTo: ['video'],
    params: [
      n('strength', 'Strength', 0, 4, 1.5, { step: 0.01 }),
      n('mix', 'Keep picture', 0, 1, 0, pct),
      color('lines', 'Line colour', '#ffffff'),
    ],
  },
  {
    type: 'flicker',
    name: 'Flicker',
    category: 'stylize',
    kind: 'pixel',
    description: 'The light flickers, like a failing bulb or a projector.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 0.3, pct), n('speed', 'Speed', 1, 30, 12, { unit: 'Hz', step: 0.5 })],
  },
  {
    type: 'letterbox',
    name: 'Cinema bars',
    category: 'stylize',
    kind: 'pixel',
    description: 'Black bars at the top and bottom for a widescreen film look.',
    appliesTo: ['video'],
    params: [n('size', 'Bar height', 0, 0.3, 0.1, pct), color('color', 'Colour', '#000000')],
  },
  // ---- distort
  {
    type: 'wave-warp',
    name: 'Wave',
    category: 'distort',
    kind: 'pixel',
    description: 'Ripples the picture like water or heat haze.',
    appliesTo: BOTH,
    params: [
      n('amplitude', 'Height', 0, 80, 14, { unit: 'px' }),
      n('length', 'Length', 10, 400, 120, { unit: 'px' }),
      n('speed', 'Speed', 0, 10, 2, { step: 0.1 }),
      select(
        'direction',
        'Direction',
        [
          ['horizontal', 'Sideways'],
          ['vertical', 'Up and down'],
        ],
        'horizontal',
      ),
    ],
  },
  {
    type: 'swirl',
    name: 'Swirl',
    category: 'distort',
    kind: 'pixel',
    description: 'Twists the middle of the picture around itself.',
    appliesTo: BOTH,
    params: [n('angle', 'Twist', -720, 720, 120, { unit: 'deg' }), n('radius', 'Size', 0.05, 1, 0.5, pct)],
  },
  {
    type: 'bulge',
    name: 'Bulge / pinch',
    category: 'distort',
    kind: 'pixel',
    description: 'Pushes the middle outward (fish-eye) or pulls it in.',
    appliesTo: BOTH,
    params: [n('amount', 'Amount', -1, 1, 0.5, { step: 0.01 }), n('radius', 'Size', 0.05, 1, 0.7, pct)],
  },
  {
    type: 'mirror',
    name: 'Mirror',
    category: 'distort',
    kind: 'pixel',
    description: 'Reflects one half of the picture onto the other.',
    appliesTo: BOTH,
    params: [
      select(
        'mode',
        'Mirror',
        [
          ['left', 'Left onto right'],
          ['right', 'Right onto left'],
          ['top', 'Top onto bottom'],
          ['bottom', 'Bottom onto top'],
          ['quad', 'All four corners'],
        ],
        'left',
      ),
    ],
  },
  {
    type: 'kaleidoscope',
    name: 'Kaleidoscope',
    category: 'distort',
    kind: 'pixel',
    description: 'Repeats a wedge of the picture around the middle.',
    appliesTo: BOTH,
    params: [n('segments', 'Segments', 2, 16, 6, { step: 1 }), n('rotation', 'Rotation', 0, 360, 0, { unit: 'deg' })],
  },
];

const dirs = (def: string): ReturnType<typeof select> =>
  select(
    'direction',
    'Direction',
    [
      ['left', 'Left'],
      ['right', 'Right'],
      ['up', 'Up'],
      ['down', 'Down'],
    ],
    def,
  );

const soft = n('softness', 'Softness', 0, 1, 0.15, pct);

export const EXTRA_TRANSITIONS: TransitionDef[] = [
  {
    type: 'iris',
    name: 'Iris',
    kind: 'video',
    description: 'A circle opens to show the next clip (or closes on the first).',
    defaultDuration: 600_000,
    params: [
      select(
        'direction',
        'Direction',
        [
          ['open', 'Opens'],
          ['close', 'Closes'],
        ],
        'open',
      ),
      soft,
    ],
  },
  {
    type: 'clock-wipe',
    name: 'Clock wipe',
    kind: 'video',
    description: 'A hand sweeps around like a clock and reveals the next clip.',
    defaultDuration: 700_000,
    params: [
      select(
        'direction',
        'Direction',
        [
          ['cw', 'Clockwise'],
          ['ccw', 'Anticlockwise'],
        ],
        'cw',
      ),
      soft,
    ],
  },
  {
    type: 'diagonal-wipe',
    name: 'Diagonal wipe',
    kind: 'video',
    description: 'A slanted edge sweeps across from a corner.',
    defaultDuration: 500_000,
    params: [
      select(
        'corner',
        'From',
        [
          ['top-left', 'Top left'],
          ['top-right', 'Top right'],
          ['bottom-left', 'Bottom left'],
          ['bottom-right', 'Bottom right'],
        ],
        'top-left',
      ),
      soft,
    ],
  },
  {
    type: 'barn-door',
    name: 'Barn door',
    kind: 'video',
    description: 'The picture splits down the middle and swings open (or shuts) like doors.',
    defaultDuration: 600_000,
    params: [
      select(
        'axis',
        'Doors',
        [
          ['vertical', 'Left and right'],
          ['horizontal', 'Top and bottom'],
        ],
        'vertical',
      ),
      select(
        'direction',
        'Direction',
        [
          ['open', 'Open'],
          ['close', 'Close'],
        ],
        'open',
      ),
    ],
  },
  {
    type: 'blinds',
    name: 'Blinds',
    kind: 'video',
    description: 'Strips open one after another, like window blinds.',
    defaultDuration: 600_000,
    params: [
      select(
        'axis',
        'Strips',
        [
          ['vertical', 'Vertical'],
          ['horizontal', 'Horizontal'],
        ],
        'horizontal',
      ),
      n('count', 'Strips', 2, 40, 10, { step: 1 }),
    ],
  },
  {
    type: 'checkerboard',
    name: 'Checkerboard',
    kind: 'video',
    description: 'A grid of squares flips to the next clip.',
    defaultDuration: 700_000,
    params: [n('count', 'Squares across', 2, 30, 8, { step: 1 })],
  },
  {
    type: 'pixelate',
    name: 'Pixelate',
    kind: 'video',
    description: 'Breaks into big pixels, then comes back as the next clip.',
    defaultDuration: 600_000,
    params: [n('size', 'Biggest block', 4, 120, 48, { unit: 'px' })],
  },
  {
    type: 'ripple',
    name: 'Ripple',
    kind: 'video',
    description: 'Water ripples spread from the middle as one clip becomes the other.',
    defaultDuration: 700_000,
    params: [n('amount', 'Strength', 0, 1, 0.5, pct)],
  },
  {
    type: 'swirl',
    name: 'Swirl',
    kind: 'video',
    description: 'The picture twists into a whirl and untwists as the next clip.',
    defaultDuration: 700_000,
    params: [n('amount', 'Twist', 0, 1, 0.6, pct)],
  },
  {
    type: 'cross-zoom',
    name: 'Cross zoom',
    kind: 'video',
    description: 'A fast zoom blur from one clip into the next.',
    defaultDuration: 500_000,
    params: [n('strength', 'Strength', 0, 1, 0.5, pct)],
  },
  {
    type: 'luma-fade',
    name: 'Light fade',
    kind: 'video',
    description: 'The bright parts of the first clip give way first.',
    defaultDuration: 600_000,
    params: [
      select(
        'order',
        'Order',
        [
          ['bright', 'Bright first'],
          ['dark', 'Dark first'],
        ],
        'bright',
      ),
    ],
  },
  {
    type: 'push-fade',
    name: 'Slide and fade',
    kind: 'video',
    description: 'The next clip drifts in while it fades up.',
    defaultDuration: 500_000,
    params: [dirs('up')],
  },
];

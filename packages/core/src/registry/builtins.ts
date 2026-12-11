import { registerEffect, type EffectDef } from './effects';
import { AUDIO_EFFECTS, AUDIO_TRANSITIONS } from './builtins-audio';
import { EXTRA_EFFECTS, EXTRA_TRANSITIONS } from './builtins-extra';
import { STUDIO_EFFECTS, STUDIO_TRANSITIONS } from './builtins-studio';
import { color, DIRECTIONS, n, seconds, select } from './helpers';
import { clamp01, IDENTITY_STATE, registerTextAnimation, stagger, type TextAnimationDef, type UnitState } from './text-animations';
import { registerTransition, type TransitionDef } from './transitions';

/** The built-in effects, transitions and text animations (SPEC §6.8, §6.9). */

export const FILTER_PRESETS: Array<[string, string]> = [
  ['cinematic', 'Cinematic'],
  ['teal-orange', 'Teal & orange'],
  ['warm', 'Warm'],
  ['cool', 'Cool'],
  ['bw', 'B&W'],
  ['vintage', 'Vintage'],
  ['vivid', 'Vivid'],
  ['faded', 'Faded'],
  ['clean', 'Clean'],
  ['fresh', 'Fresh'],
  ['cream', 'Cream'],
  ['film', 'Film stock'],
  ['game-pop', 'Game pop'],
  ['neon', 'Neon night'],
  ['sunset', 'Sunset'],
  ['bleach', 'Silver'],
  ['noir', 'Noir'],
];

export const BUILTIN_EFFECTS: EffectDef[] = [
  // ---- motion (geometry)
  {
    type: 'punch-in',
    name: 'Zoom punch-in',
    category: 'motion',
    kind: 'geometry',
    description: 'Zooms in on the clip, instantly or with a quick ramp.',
    appliesTo: ['video', 'text'],
    params: [
      n('scale', 'Zoom', 1, 3, 1.2, { step: 0.01, unit: 'x' }),
      seconds('at', 'Starts at', 0, 60),
      seconds('ramp', 'Ramp', 0.08, 2),
      n('anchorX', 'Centre X', 0, 1, 0.5, { step: 0.01, unit: 'percent' }),
      n('anchorY', 'Centre Y', 0, 1, 0.5, { step: 0.01, unit: 'percent' }),
    ],
  },
  {
    type: 'ken-burns',
    name: 'Ken Burns',
    category: 'motion',
    kind: 'geometry',
    description: 'Slow zoom and pan across the clip.',
    appliesTo: ['video'],
    params: [
      n('startScale', 'Start zoom', 1, 3, 1, { step: 0.01, unit: 'x', keyframeable: false }),
      n('endScale', 'End zoom', 1, 3, 1.2, { step: 0.01, unit: 'x', keyframeable: false }),
      n('startX', 'Start pan X', -0.5, 0.5, 0, { step: 0.01, unit: 'percent', keyframeable: false }),
      n('startY', 'Start pan Y', -0.5, 0.5, 0, { step: 0.01, unit: 'percent', keyframeable: false }),
      n('endX', 'End pan X', -0.5, 0.5, 0, { step: 0.01, unit: 'percent', keyframeable: false }),
      n('endY', 'End pan Y', -0.5, 0.5, 0, { step: 0.01, unit: 'percent', keyframeable: false }),
      select(
        'easing',
        'Easing',
        [
          ['linear', 'Linear'],
          ['ease-in-out', 'Smooth'],
        ],
        'ease-in-out',
      ),
    ],
  },
  {
    type: 'shake',
    name: 'Camera shake',
    category: 'motion',
    kind: 'geometry',
    description: 'Handheld-style shake.',
    appliesTo: ['video', 'text'],
    params: [
      n('amount', 'Amount', 0, 100, 20, { unit: 'px' }),
      n('speed', 'Speed', 0.5, 30, 8, { unit: 'Hz', step: 0.5 }),
      n('rotation', 'Rotation', 0, 10, 1, { unit: 'deg', step: 0.1 }),
      {
        type: 'boolean',
        key: 'fill',
        label: 'Hide edges',
        hint: 'Zooms in just enough that the shake never shows the edge of the clip.',
        default: true,
      },
    ],
  },
  // ---- fades
  {
    type: 'fade',
    name: 'Fade in/out',
    category: 'fade',
    kind: 'opacity',
    description: 'Fades the clip in at its start and out at its end.',
    appliesTo: ['video', 'text'],
    params: [seconds('in', 'Fade in', 0.5), seconds('out', 'Fade out', 0.5)],
  },
  {
    type: 'dip',
    name: 'Dip to colour',
    category: 'fade',
    kind: 'pixel',
    description: 'Fades from a colour at the start and to it at the end.',
    appliesTo: ['video'],
    params: [color('color', 'Colour', '#000000'), seconds('in', 'In', 0.3), seconds('out', 'Out', 0.3)],
  },
  {
    type: 'flash',
    name: 'Flash',
    category: 'fade',
    kind: 'pixel',
    description: 'A bright flash that fades out.',
    appliesTo: ['video'],
    params: [
      color('color', 'Colour', '#ffffff'),
      seconds('at', 'At', 0, 60),
      seconds('duration', 'Length', 0.25, 2),
      n('intensity', 'Intensity', 0, 1, 1, { step: 0.01, unit: 'percent' }),
    ],
  },
  // ---- blur
  {
    type: 'blur',
    name: 'Gaussian blur',
    category: 'blur',
    kind: 'pixel',
    description: 'Softens the whole picture.',
    appliesTo: ['video', 'text'],
    params: [n('radius', 'Radius', 0, 100, 12, { unit: 'px' })],
  },
  {
    type: 'motion-blur',
    name: 'Motion blur',
    category: 'blur',
    kind: 'pixel',
    description: 'Blurs along one direction.',
    appliesTo: ['video', 'text'],
    params: [n('amount', 'Amount', 0, 100, 24, { unit: 'px' }), n('angle', 'Angle', 0, 360, 0, { unit: 'deg' })],
  },
  {
    type: 'pixelate',
    name: 'Pixelate',
    category: 'blur',
    kind: 'pixel',
    description: 'Big square pixels: hides a face or a licence plate (use it inside a mask).',
    appliesTo: ['video', 'text'],
    params: [n('size', 'Block size', 2, 120, 24, { unit: 'px' })],
  },
  // ---- colour
  {
    type: 'color',
    name: 'Colour adjust',
    category: 'color',
    kind: 'pixel',
    description: 'Exposure, contrast, saturation, temperature and tint.',
    appliesTo: ['video'],
    params: [
      n('exposure', 'Exposure', -2, 2, 0, { step: 0.01 }),
      n('brightness', 'Brightness', -1, 1, 0, { step: 0.01, unit: 'percent' }),
      n('contrast', 'Contrast', -1, 1, 0, { step: 0.01, unit: 'percent' }),
      n('saturation', 'Saturation', -1, 1, 0, { step: 0.01, unit: 'percent' }),
      n('temperature', 'Temperature', -1, 1, 0, { step: 0.01, unit: 'percent' }),
      n('tint', 'Tint', -1, 1, 0, { step: 0.01, unit: 'percent' }),
      n('hue', 'Hue', -180, 180, 0, { unit: 'deg' }),
    ],
  },
  {
    type: 'filter',
    name: 'Filter (LUT)',
    category: 'color',
    kind: 'pixel',
    description: 'A colour look: cinematic, warm, cool, B&W, vintage, vivid…',
    appliesTo: ['video'],
    params: [
      { ...select('preset', 'Look', FILTER_PRESETS, 'cinematic'), open: true },
      n('intensity', 'Intensity', 0, 1, 1, { step: 0.01, unit: 'percent' }),
    ],
  },
  // ---- stylize
  {
    type: 'vignette',
    name: 'Vignette',
    category: 'stylize',
    kind: 'pixel',
    description: 'Darkens the edges.',
    appliesTo: ['video'],
    params: [
      n('amount', 'Amount', 0, 1, 0.5, { step: 0.01, unit: 'percent' }),
      n('size', 'Size', 0, 1, 0.5, { step: 0.01, unit: 'percent' }),
      n('softness', 'Softness', 0, 1, 0.5, { step: 0.01, unit: 'percent' }),
      color('color', 'Colour', '#000000'),
    ],
  },
  {
    type: 'sharpen',
    name: 'Sharpen',
    category: 'stylize',
    kind: 'pixel',
    description: 'Crisper detail.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 2, 0.6, { step: 0.01 })],
  },
  {
    type: 'grain',
    name: 'Film grain',
    category: 'stylize',
    kind: 'pixel',
    description: 'Animated film grain.',
    appliesTo: ['video'],
    params: [n('amount', 'Amount', 0, 1, 0.25, { step: 0.01, unit: 'percent' }), n('size', 'Size', 1, 4, 1.5, { step: 0.1, unit: 'px' })],
  },
  {
    type: 'glitch',
    name: 'Glitch / RGB split',
    category: 'stylize',
    kind: 'pixel',
    description: 'Colour channels split apart, with jittering blocks.',
    appliesTo: ['video', 'text'],
    params: [
      n('split', 'RGB split', 0, 60, 12, { unit: 'px' }),
      n('blocks', 'Blocks', 0, 1, 0.3, { step: 0.01, unit: 'percent' }),
      n('speed', 'Speed', 0, 30, 10, { unit: 'Hz', step: 0.5 }),
    ],
  },
  {
    type: 'outline',
    name: 'Outline',
    category: 'stylize',
    kind: 'pixel',
    stage: 'post-mask',
    description: 'A line around the edge of the picture or of its mask.',
    appliesTo: ['video'],
    params: [
      n('width', 'Width', 0, 60, 6, { unit: 'px' }),
      color('color', 'Colour', '#ffffff'),
      n('opacity', 'Opacity', 0, 1, 1, { step: 0.01, unit: 'percent' }),
    ],
  },
  {
    type: 'drop-shadow',
    name: 'Drop shadow',
    category: 'stylize',
    kind: 'pixel',
    stage: 'post-mask',
    description: 'A soft shadow behind the picture or its mask.',
    appliesTo: ['video'],
    params: [
      color('color', 'Colour', '#000000'),
      n('opacity', 'Opacity', 0, 1, 0.55, { step: 0.01, unit: 'percent' }),
      n('blur', 'Softness', 0, 80, 18, { unit: 'px' }),
      n('distance', 'Distance', 0, 120, 12, { unit: 'px' }),
      n('angle', 'Direction', 0, 360, 90, { unit: 'deg', hint: '90° is straight down.' }),
    ],
  },
  // ---- keying
  {
    type: 'chroma-key',
    name: 'Chroma key',
    category: 'key',
    kind: 'pixel',
    description: 'Makes one colour (a green screen) see-through.',
    appliesTo: ['video'],
    params: [
      color('key', 'Key colour', '#00ff00'),
      n('similarity', 'Similarity', 0, 1, 0.4, { step: 0.01, unit: 'percent' }),
      n('smoothness', 'Edge softness', 0, 1, 0.1, { step: 0.01, unit: 'percent' }),
      n('spill', 'Spill removal', 0, 1, 0.3, { step: 0.01, unit: 'percent' }),
    ],
  },
];

export const BUILTIN_TRANSITIONS: TransitionDef[] = [
  {
    type: 'cross-dissolve',
    name: 'Cross dissolve',
    kind: 'video',
    description: 'Blends one clip into the next.',
    defaultDuration: 500_000,
    params: [],
  },
  {
    type: 'dip',
    name: 'Dip to colour',
    kind: 'video',
    description: 'Fades to a colour, then into the next clip.',
    defaultDuration: 600_000,
    params: [color('color', 'Colour', '#000000')],
  },
  {
    type: 'slide',
    name: 'Slide / push',
    kind: 'video',
    description: 'The next clip slides in; with Push, it pushes the first one out.',
    defaultDuration: 400_000,
    params: [select('direction', 'Direction', DIRECTIONS, 'left'), { type: 'boolean', key: 'push', label: 'Push', default: true }],
  },
  {
    type: 'wipe',
    name: 'Wipe',
    kind: 'video',
    description: 'A soft edge sweeps across.',
    defaultDuration: 500_000,
    params: [select('direction', 'Direction', DIRECTIONS, 'left'), n('softness', 'Softness', 0, 1, 0.2, { step: 0.01, unit: 'percent' })],
  },
  {
    type: 'zoom',
    name: 'Zoom',
    kind: 'video',
    description: 'Zooms through the cut.',
    defaultDuration: 400_000,
    params: [
      select(
        'direction',
        'Direction',
        [
          ['in', 'In'],
          ['out', 'Out'],
        ],
        'in',
      ),
    ],
  },
  {
    type: 'whip-pan',
    name: 'Whip pan',
    kind: 'video',
    description: 'A fast blurred pan to the next clip.',
    defaultDuration: 300_000,
    params: [select('direction', 'Direction', DIRECTIONS, 'left')],
  },
  {
    type: 'spin',
    name: 'Spin',
    kind: 'video',
    description: 'Spins and blurs through the cut.',
    defaultDuration: 400_000,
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
    ],
  },
  {
    type: 'blur-dissolve',
    name: 'Blur dissolve',
    kind: 'video',
    description: 'Blurs out, dissolves, blurs back in.',
    defaultDuration: 500_000,
    params: [n('amount', 'Blur', 0, 100, 40, { unit: 'px' })],
  },
  {
    type: 'glitch',
    name: 'Glitch',
    kind: 'video',
    description: 'RGB split and jittering blocks across the cut.',
    defaultDuration: 400_000,
    params: [n('amount', 'Amount', 0, 1, 0.6, { step: 0.01, unit: 'percent' })],
  },
  {
    type: 'flash',
    name: 'Flash',
    kind: 'video',
    description: 'A bright flash hides the cut.',
    defaultDuration: 300_000,
    params: [color('color', 'Colour', '#ffffff')],
  },
  {
    type: 'crossfade',
    name: 'Cross-fade',
    kind: 'audio',
    description: 'Fades one sound out while the next fades in.',
    defaultDuration: 300_000,
    params: [
      select(
        'curve',
        'Curve',
        [
          ['equal-power', 'Equal power'],
          ['linear', 'Linear'],
        ],
        'equal-power',
      ),
    ],
  },
];

// ---- text animations

const easeOut = (x: number): number => 1 - (1 - x) ** 3;
const backOut = (x: number): number => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
};
const bounceOut = (x: number): number => {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
};
const st = (s: Partial<UnitState>): UnitState => ({ ...IDENTITY_STATE, ...s });
const TAU = Math.PI * 2;

export const BUILTIN_TEXT_ANIMATIONS: TextAnimationDef[] = [
  {
    type: 'fade',
    name: 'Fade',
    slots: ['in', 'out'],
    unit: 'block',
    defaultDuration: 400_000,
    state: (p) => st({ opacity: easeOut(clamp01(p)) }),
  },
  {
    type: 'pop',
    name: 'Pop',
    slots: ['in', 'out', 'loop'],
    unit: 'block',
    defaultDuration: 350_000,
    state: (p) => st({ scale: 0.4 + 0.6 * backOut(clamp01(p)), opacity: clamp01(p * 3) }),
    loop: (phase) => st({ scale: 1 + 0.06 * Math.sin(TAU * phase) }),
  },
  {
    type: 'bounce',
    name: 'Bounce',
    slots: ['in', 'out', 'loop'],
    unit: 'block',
    defaultDuration: 600_000,
    state: (p) => st({ dy: -(1 - bounceOut(clamp01(p))) * 1.5, opacity: clamp01(p * 4) }),
    loop: (phase) => st({ dy: -0.15 * Math.abs(Math.sin(Math.PI * phase)) }),
  },
  {
    type: 'slide',
    name: 'Slide up',
    slots: ['in', 'out'],
    unit: 'block',
    defaultDuration: 400_000,
    state: (p) => st({ dy: (1 - easeOut(clamp01(p))) * 1.2, opacity: easeOut(clamp01(p)) }),
  },
  {
    type: 'scale-up',
    name: 'Scale up',
    slots: ['in', 'out'],
    unit: 'block',
    defaultDuration: 400_000,
    state: (p) => st({ scale: 0.3 + 0.7 * easeOut(clamp01(p)), opacity: easeOut(clamp01(p)) }),
  },
  {
    type: 'typewriter',
    name: 'Typewriter',
    slots: ['in', 'out'],
    unit: 'char',
    defaultDuration: 1_000_000,
    state: (p, i, count) => st({ opacity: p * count > i ? 1 : 0 }),
  },
  {
    type: 'word-by-word',
    name: 'Word by word',
    slots: ['in', 'out'],
    unit: 'word',
    defaultDuration: 800_000,
    state: (p, i, count) => {
      const q = stagger(p, i, count, 1.2);
      return st({ opacity: clamp01(q * 2.5), scale: 0.6 + 0.4 * backOut(q) });
    },
  },
  {
    type: 'wave',
    name: 'Wave',
    slots: ['in', 'loop'],
    unit: 'char',
    defaultDuration: 700_000,
    state: (p, i, count) => {
      const q = stagger(p, i, count, 4);
      return st({ dy: (1 - easeOut(q)) * 0.6, opacity: q });
    },
    loop: (phase, i, count) => st({ dy: -0.12 * Math.sin(TAU * (phase - i / Math.max(8, count / 2))) }),
  },
  {
    type: 'zoom-slam',
    name: 'Zoom slam',
    slots: ['in', 'out'],
    unit: 'block',
    defaultDuration: 300_000,
    state: (p) => {
      const q = clamp01(p);
      return st({ scale: 1 + 1.2 * (1 - easeOut(q)), opacity: clamp01(q * 4) });
    },
  },
  {
    type: 'rise',
    name: 'Rise',
    slots: ['in', 'out'],
    unit: 'char',
    defaultDuration: 700_000,
    state: (p, i, count) => {
      const q = stagger(p, i, count, 5);
      return st({ dy: (1 - easeOut(q)) * 0.5, opacity: clamp01(q * 1.5) });
    },
  },
  {
    type: 'cascade',
    name: 'Cascade',
    slots: ['in', 'out'],
    unit: 'word',
    defaultDuration: 800_000,
    state: (p, i, count) => {
      const q = stagger(p, i, count, 1.5);
      return st({ dy: (1 - easeOut(q)) * 0.7, opacity: clamp01(q * 2) });
    },
  },
  {
    type: 'drop',
    name: 'Drop',
    slots: ['in', 'out'],
    unit: 'block',
    defaultDuration: 500_000,
    state: (p) => {
      const q = clamp01(p);
      return st({ dy: -(1 - bounceOut(q)) * 1.2, opacity: clamp01(q * 5) });
    },
  },
  {
    type: 'squeeze',
    name: 'Squeeze',
    slots: ['in', 'out'],
    unit: 'block',
    defaultDuration: 500_000,
    state: (p) => {
      const q = clamp01(p);
      return st({ scale: 1.35 - 0.35 * easeOut(q), opacity: easeOut(q) });
    },
  },
];

let registered = false;

/** Registers the built-ins once. Safe to call repeatedly. */
export function registerBuiltins(): void {
  if (registered) return;
  registered = true;
  for (const e of [...BUILTIN_EFFECTS, ...EXTRA_EFFECTS, ...AUDIO_EFFECTS, ...STUDIO_EFFECTS]) registerEffect(e);
  for (const t of [...BUILTIN_TRANSITIONS, ...EXTRA_TRANSITIONS, ...AUDIO_TRANSITIONS, ...STUDIO_TRANSITIONS]) registerTransition(t);
  for (const a of BUILTIN_TEXT_ANIMATIONS) registerTextAnimation(a);
}

registerBuiltins();

/**
 * Adds the looks from content packs to the Filter effect's choices (after the built-in ones; a
 * pack look with a built-in id keeps the built-in's place and takes the pack's name).
 */
export function setPackLooks(looks: ReadonlyArray<{ id: string; name: string }>): void {
  const base = BUILTIN_EFFECTS.find((e) => e.type === 'filter')!;
  const options = FILTER_PRESETS.map(([value, label]) => ({ value, label: looks.find((l) => l.id === value)?.name ?? label }));
  for (const l of looks) if (!options.some((o) => o.value === l.id)) options.push({ value: l.id, label: l.name });
  registerEffect({ ...base, params: base.params.map((p) => (p.key === 'preset' && p.type === 'select' ? { ...p, options } : p)) });
}

import { CLEANUP_LEVELS, type CleanupType } from '../cleanup';
import type { EffectCategory, EffectDef } from './effects';
import { n, select } from './helpers';
import type { NumberParam } from './params';
import type { TransitionDef } from './transitions';

/**
 * Sound effects, sound filters and sound transitions. They are made of Web Audio's own nodes (packages/playback, audio-fx),
 * in the preview and in the export alike. Their settings are not animated, so none of them takes keyframes.
 */

const knob = (key: string, label: string, min: number, max: number, def: number, extra: Partial<NumberParam> = {}): NumberParam =>
  n(key, label, min, max, def, { step: 0.01, keyframeable: false, ...extra });
const percent = (key: string, label: string, def: number): NumberParam => knob(key, label, 0, 1, def, { unit: 'percent' });
const mix = (def: number): NumberParam => percent('mix', 'Amount', def);

const fx = (type: string, name: string, category: EffectCategory, description: string, params: EffectDef['params']): EffectDef => ({
  type,
  name,
  category,
  kind: 'audio',
  description,
  params,
  appliesTo: ['audio'],
});

/** The tone filters: one at a time per clip, like the picture's colour filters. */
export const AUDIO_FILTERS: Array<[string, string]> = [
  ['clarity', 'Voice clarity'],
  ['bass', 'Bass boost'],
  ['treble', 'Bright'],
  ['warm', 'Warm'],
  ['punch', 'Punchy'],
  ['muffled', 'Muffled'],
  ['telephone', 'Phone call'],
  ['radio', 'Old radio'],
  ['lofi', 'Lo-fi'],
];

/** A clean-up step: its only setting is how hard it works. */
const cleanup = (type: CleanupType, name: string, label: string, description: string): EffectDef => ({
  ...fx(type, name, 'advanced', description, [
    select('level', label, [...CLEANUP_LEVELS[type]] as Array<[string, string]>, CLEANUP_LEVELS[type][0]![0]),
  ]),
  single: true,
  cleanup: true,
});

const decibels = (key: string, label: string, min: number, max: number, def: number): NumberParam =>
  knob(key, label, min, max, def, { step: 0.5, unit: 'dB' });

/** Mixing tools for the sound, kept apart from the effects that are for fun. */
const ADVANCED_AUDIO: EffectDef[] = [
  cleanup('noise-reduction', 'Noise reduction', 'Strength', 'Takes out steady hiss, fans and room noise.'),
  cleanup('noise-gate', 'Noise gate', 'Strength', 'Quietens what is left between words: breaths, keyboard, room.'),
  cleanup('auto-gain', 'Auto gain', 'Strength', 'Evens out the volume, so quiet and loud parts sit close together.'),
  cleanup('de-esser', 'De-esser', 'Strength', 'Softens sharp s and sh sounds.'),
  cleanup('hum-removal', 'Hum removal', 'Mains', 'Removes the low buzz picked up from mains electricity.'),
  cleanup('rumble-filter', 'Wind and rumble filter', 'Strength', 'Cuts wind, traffic and handling noise below the voice.'),
  {
    ...fx('equaliser', 'Equaliser', 'advanced', 'Turn bass, body, presence and air up or down.', [
      decibels('low', 'Bass', -12, 12, 0),
      decibels('lowMid', 'Low mids', -12, 12, 0),
      decibels('highMid', 'Presence', -12, 12, 0),
      decibels('high', 'Treble', -12, 12, 0),
    ]),
    single: true,
  },
  {
    ...fx('compressor', 'Compressor', 'advanced', 'Holds loud parts down so the whole clip can be louder.', [
      decibels('threshold', 'Threshold', -50, 0, -22),
      knob('ratio', 'Ratio', 1, 12, 3, { step: 0.5, unit: 'x' }),
      decibels('output', 'Output', -12, 12, 0),
    ]),
    single: true,
  },
  {
    ...fx('limiter', 'Limiter', 'advanced', 'Makes the sound louder without letting it pass a ceiling.', [
      decibels('boost', 'Boost', 0, 18, 4),
      decibels('ceiling', 'Ceiling', -12, 0, -1),
    ]),
    single: true,
  },
  {
    ...fx('stereo-width', 'Stereo width', 'advanced', 'From mono, through as recorded, to wider.', [
      knob('width', 'Width', 0, 2, 1.4, { unit: 'percent' }),
    ]),
    single: true,
  },
];

export const AUDIO_EFFECTS: EffectDef[] = [
  ...ADVANCED_AUDIO,
  fx('chipmunk', 'Chipmunk', 'voice', 'A higher, quicker-sounding voice at the same speed.', [
    knob('pitch', 'Pitch', 1.15, 2, 1.55, { unit: 'x' }),
  ]),
  fx('deep-voice', 'Deep voice', 'voice', 'A lower, bigger voice at the same speed.', [
    knob('pitch', 'Pitch', 0.55, 0.9, 0.72, { unit: 'x' }),
  ]),
  fx('robot', 'Robot', 'voice', 'A metallic machine voice.', [knob('tone', 'Tone', 20, 150, 55, { step: 1, unit: 'Hz' }), mix(0.85)]),
  fx('megaphone', 'Megaphone', 'voice', 'Shouted through a loudhailer.', [mix(1)]),
  fx('echo', 'Echo', 'space', 'The sound repeats and dies away.', [
    knob('delay', 'Time', 0.08, 0.8, 0.26, { unit: 's' }),
    knob('feedback', 'Repeats', 0, 0.75, 0.4, { unit: 'percent' }),
    mix(0.45),
  ]),
  fx('reverb', 'Reverb', 'space', 'The sound of a large room.', [knob('size', 'Room size', 0.4, 4, 1.8, { unit: 's' }), mix(0.4)]),
  fx('underwater', 'Underwater', 'space', 'Dull and wobbling, as heard under water.', [percent('depth', 'Depth', 0.7)]),
  fx('eight-d', '8D audio', 'space', 'The sound circles round your head (best with headphones).', [
    knob('speed', 'Speed', 0.05, 0.6, 0.18, { unit: 'Hz' }),
  ]),
  fx('chorus', 'Chorus', 'wobble', 'Doubled up, like several people at once.', [mix(0.5)]),
  fx('tremolo', 'Tremolo', 'wobble', 'The volume trembles.', [
    knob('rate', 'Speed', 2, 14, 6, { step: 0.5, unit: 'Hz' }),
    percent('depth', 'Depth', 0.7),
  ]),
  fx('vibrato', 'Vibrato', 'wobble', 'The pitch wavers.', [
    knob('rate', 'Speed', 2, 10, 5.5, { step: 0.5, unit: 'Hz' }),
    percent('depth', 'Depth', 0.6),
  ]),
  fx('audio-filter', 'Sound filter', 'tone', 'A tone for the sound: voice clarity, bass boost, phone call, lo-fi…', [
    select('preset', 'Tone', AUDIO_FILTERS, 'clarity'),
    percent('intensity', 'Intensity', 1),
  ]),
];

const audioTransition = (type: string, name: string, description: string, defaultDuration: number): TransitionDef => ({
  type,
  name,
  kind: 'audio',
  description,
  defaultDuration,
  params: [],
});

/** Besides the cross-fade. */
export const AUDIO_TRANSITIONS: TransitionDef[] = [
  audioTransition('fade-linear', 'Straight fade', 'Both sounds change level at a steady rate (constant gain).', 300_000),
  audioTransition('fade-exponential', 'Smooth fade', 'A slow start and a quick finish, softer to the ear (exponential).', 500_000),
  audioTransition('fade-through', 'Fade out, fade in', 'The first sound fades away before the next begins.', 800_000),
  audioTransition('muffle-sweep', 'Muffle sweep', 'The first sound goes dull as the next one opens up.', 900_000),
  audioTransition('echo-out', 'Echo out', 'The first sound echoes away over the next.', 800_000),
];

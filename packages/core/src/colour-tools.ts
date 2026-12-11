import { CURVE_CHANNELS, HSL_BANDS, WHEELS } from './grade';

/**
 * The advanced colour controls: five effects a clip can be given one by one. Each holds its own part of the grade
 * settings (grade.ts), so all of them are drawn the same way.
 */

/** In the order they work on the picture; a clip keeps them in this order, ahead of its other effects. */
export const COLOUR_TOOLS = ['colour-correction', 'colour-wheels', 'colour-curves', 'colour-hsl', 'colour-lut'] as const;
export type ColourTool = (typeof COLOUR_TOOLS)[number];

export const isColourTool = (type: string): type is ColourTool => (COLOUR_TOOLS as readonly string[]).includes(type);

export const CORRECTION_KEYS = [
  'exposure',
  'contrast',
  'highlights',
  'shadows',
  'whites',
  'blacks',
  'temperature',
  'tint',
  'saturation',
  'vibrance',
  'hue',
  'fade',
  'sharpen',
  'clarity',
  'vignette',
] as const;

/** The settings each tool holds. */
export const COLOUR_TOOL_KEYS: Record<ColourTool, readonly string[]> = {
  'colour-correction': CORRECTION_KEYS,
  'colour-wheels': WHEELS.flatMap((w) => [`${w.id}X`, `${w.id}Y`, `${w.id}L`]),
  'colour-curves': CURVE_CHANNELS,
  'colour-hsl': HSL_BANDS.flatMap((b) => [`hsl_${b.id}_h`, `hsl_${b.id}_s`, `hsl_${b.id}_l`]),
  'colour-lut': ['lutData', 'lutName', 'lutAmount'],
};

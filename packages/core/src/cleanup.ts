import type { Effect } from './schema/project';

/**
 * Audio clean-up effects. These are not drawn live: a cleaned copy of the source file is made with FFmpeg and the clip plays
 * that, so the preview and the export are the same sound. A copy is named after the steps that made it.
 */

/** In the order they are applied to the file, whatever order they were added in. */
export const CLEANUP_TYPES = ['hum-removal', 'rumble-filter', 'noise-reduction', 'noise-gate', 'de-esser', 'auto-gain'] as const;
export type CleanupType = (typeof CLEANUP_TYPES)[number];

/** The settings each step offers; the first is the one a new effect starts with. */
export const CLEANUP_LEVELS: Record<CleanupType, ReadonlyArray<[string, string]>> = {
  'hum-removal': [
    ['50', '50 Hz (Europe, Asia)'],
    ['60', '60 Hz (Americas)'],
  ],
  'rumble-filter': [
    ['light', 'Light'],
    ['strong', 'Strong'],
  ],
  'noise-reduction': [
    ['light', 'Light'],
    ['strong', 'Strong'],
  ],
  'noise-gate': [
    ['light', 'Light'],
    ['medium', 'Medium'],
    ['strong', 'Strong'],
  ],
  'de-esser': [
    ['light', 'Light'],
    ['strong', 'Strong'],
  ],
  'auto-gain': [
    ['gentle', 'Gentle'],
    ['strong', 'Strong'],
  ],
};

export interface CleanupStep {
  type: CleanupType;
  level: string;
}

/** The clean-up a clip's effects ask for: switched-on ones only, one per kind, in the order they are applied. */
export function cleanupSteps(effects: ReadonlyArray<Pick<Effect, 'type' | 'enabled' | 'params'>>): CleanupStep[] {
  return CLEANUP_TYPES.flatMap((type) => {
    const effect = effects.find((e) => e.type === type && e.enabled);
    if (!effect) return [];
    const levels = CLEANUP_LEVELS[type];
    const level = levels.some(([v]) => v === effect.params['level']) ? String(effect.params['level']) : levels[0]![0];
    return [{ type, level }];
  });
}

/** Names the cleaned copy these steps make; empty when there is nothing to do. Safe in a file name. */
export const cleanupKey = (steps: readonly CleanupStep[]): string => steps.map((s) => `${s.type}-${s.level}`).join('_');

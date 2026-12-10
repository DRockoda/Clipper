import { describe, expect, it } from 'vitest';
import { audioEchoAt, audioGainAt, audioSweepAt, fadeLevel, fadeShapeOf, type AudioPlanEntry, type FadeShape } from './audio';
import { addEffect, newEffect } from './edits';
import { AUDIO_FILTERS } from './registry';
import { audioEffects, effectDef, listEffects } from './registry/effects';
import { isKeyframeable } from './registry/params';
import { listTransitions } from './registry/transitions';
import { AudioItemSchema } from './schema/project';

const S = 1_000_000;
const item = AudioItemSchema.parse({ id: 'a', type: 'audio', mediaId: 'm', start: 0, duration: 2 * S, sourceIn: 0 });

const entry = (shape: FadeShape): AudioPlanEntry => ({
  item,
  trackIndex: 0,
  start: 0,
  end: 2 * S,
  sourceIn: 0,
  xIn: null,
  xOut: { start: S, end: 2 * S, shape },
});

describe('sound transitions', () => {
  it('every sound transition has a shape that goes from silent to full', () => {
    for (const d of listTransitions('audio')) {
      const shape = fadeShapeOf(d.type);
      expect(fadeLevel(shape, 'in', 0), d.type).toBe(0);
      expect(fadeLevel(shape, 'in', 1), d.type).toBeCloseTo(1);
      expect(fadeLevel(shape, 'out', 0), d.type).toBeCloseTo(1);
      expect(fadeLevel(shape, 'out', 1), d.type).toBe(0);
    }
  });

  it('"fade out, fade in" never plays both sounds at once', () => {
    for (let x = 0; x <= 1; x += 0.1) expect(fadeLevel('through', 'in', x) * fadeLevel('through', 'out', x)).toBe(0);
  });

  it('a muffle sweep closes the filter on the way out, and only a muffle sweep does', () => {
    expect(audioSweepAt(entry('muffle'), 0)).toBe(20_000);
    expect(audioSweepAt(entry('muffle'), 2 * S)).toBeCloseTo(300);
    expect(audioSweepAt(entry('power'), 2 * S)).toBe(20_000);
  });

  it('an echo out feeds the echo only while the transition runs', () => {
    expect(audioEchoAt(entry('echo'), S / 2)).toBe(0);
    expect(audioEchoAt(entry('echo'), 1.5 * S)).toBeCloseTo(1);
    expect(audioEchoAt(entry('power'), 1.5 * S)).toBe(0);
    expect(audioGainAt(entry('echo'), 2 * S)).toBe(0);
  });
});

describe('sound effects and filters', () => {
  const sound = listEffects().filter((d) => d.kind === 'audio');

  it('go on sound clips only, with nothing to keyframe', () => {
    expect(sound.length).toBeGreaterThanOrEqual(12);
    for (const d of sound) {
      expect(d.appliesTo, d.type).toEqual(['audio']);
      for (const p of d.params) expect(isKeyframeable(p), `${d.type}.${p.key}`).toBe(false);
    }
  });

  it('are handed to the mixer with their settings filled in, switched-off ones left out', () => {
    let clip = addEffect(item, newEffect('echo'));
    clip = addEffect(clip, { ...newEffect('reverb'), enabled: false });
    clip = addEffect(clip, newEffect('audio-filter', { preset: 'bass' }));
    const made = audioEffects(clip);
    expect(made.map((e) => e.type)).toEqual(['echo', 'audio-filter']);
    expect(made[0]!.params['delay']).toBeGreaterThan(0);
    expect(made[1]!.params['preset']).toBe('bass');
  });

  it('offer every tone as a setting of the sound filter', () => {
    const options = effectDef('audio-filter')!.params.find((p) => p.key === 'preset');
    expect(JSON.stringify(options)).toContain(AUDIO_FILTERS[0]![0]);
  });
});

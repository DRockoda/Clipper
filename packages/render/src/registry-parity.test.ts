import { listEffects, listTransitions } from '@clipper/core';
import { describe, expect, it } from 'vitest';
import { gpuEffect } from './effects';
import './effects-extra';
import './effects-studio';
import { gpuTransition } from './transitions';
import './transitions-extra';
import './transitions-studio';

describe('every effect and transition in the library can be drawn', () => {
  it('has a GPU step for each pixel effect', () => {
    const missing = listEffects()
      .filter((d) => d.kind === 'pixel' && !gpuEffect(d.type))
      .map((d) => d.type);
    expect(missing).toEqual([]);
  });

  it('has a GPU shader for each video transition', () => {
    const missing = listTransitions('video')
      .filter((d) => !gpuTransition(d.type))
      .map((d) => d.type);
    expect(missing).toEqual([]);
  });

  it('has no duplicate names, so the search finds one of each', () => {
    const names = listEffects().map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
    const video = listTransitions('video').map((d) => d.name);
    expect(new Set(video).size).toBe(video.length);
  });

  it('is much bigger than the first library', () => {
    expect(listEffects().length).toBeGreaterThanOrEqual(40);
    expect(listTransitions('video').length).toBeGreaterThanOrEqual(20);
  });
});

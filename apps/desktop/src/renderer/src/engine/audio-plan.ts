import {
  audioEchoAt,
  audioEffects,
  audioGainAt,
  audioPanAt,
  audioSweepAt,
  cleanupKey,
  cleanupSteps,
  audioPlan,
  audioSourceTime,
  duckCurve,
  DUCK_STEP,
  hasGainEnvelope,
  hasPanEnvelope,
  sampleCurve,
  shortDuration,
  type AudioPlanEntry,
  type Short,
} from '@clipper/core';
import { dbToGain, type AudioClip } from '@clipper/playback';
import { loadPeaks } from '../editor/timeline/peaks';
import type { MediaResolver } from './timeline-player';

/** Automation curves are sampled this often (seconds). */
const CURVE_STEP_SEC = DUCK_STEP / 1e6;

/**
 * Turns the core audio plan into scheduler clips: which file plays (the cleaned copy when a
 * clean-up effect is on and the copy is ready), at what speed, with gain and pan curves for keyframes, fades,
 * cross-fades and ducking. Preview and export both use it, so they sound the same.
 */
export class AudioPlanner {
  private cache = new WeakMap<Short, { resolve: MediaResolver; version: number; clips: Map<string, AudioClip | null> }>();
  private readonly peaks = new Map<string, Float32Array | 'loading' | 'failed'>();
  /** Bumped when waveform levels arrive (ducking curves change). */
  private version = 0;
  onLevelsChanged?: () => void;

  /** Scheduler clips overlapping [from, to) microseconds. */
  clips(short: Short, resolve: MediaResolver, from: number, to: number): AudioClip[] {
    let cached = this.cache.get(short);
    if (!cached || cached.resolve !== resolve || cached.version !== this.version) {
      cached = { resolve, version: this.version, clips: new Map() };
      this.cache.set(short, cached);
    }
    const entries = audioPlan(short, from, to);
    let all: AudioPlanEntry[] | null = null;
    const out: AudioClip[] = [];
    for (const e of entries) {
      let clip = cached.clips.get(e.item.id);
      if (clip === undefined) {
        if (e.item.duck.enabled && !all) all = audioPlan(short, 0, shortDuration(short));
        clip = this.build(e, all ?? entries, resolve);
        cached.clips.set(e.item.id, clip);
      }
      if (clip) out.push(clip);
    }
    return out;
  }

  /** Loads the waveform levels ducking needs (export waits for these). */
  async loadLevels(short: Short, resolve: MediaResolver): Promise<void> {
    const urls = new Set<string>();
    for (const e of audioPlan(short, 0, shortDuration(short))) {
      const p = resolve(e.item.mediaId)?.peaks;
      if (p) urls.add(p.url);
    }
    await Promise.all([...urls].map((u) => this.fetchPeaks(u)));
  }

  private build(e: AudioPlanEntry, all: AudioPlanEntry[], resolve: MediaResolver): AudioClip | null {
    const item = e.item;
    const media = resolve(item.mediaId);
    if (!media?.audioUrl) return null;
    const url = media.cleaned?.[cleanupKey(cleanupSteps(item.effects))] ?? media.audioUrl;
    const clip: AudioClip = {
      id: item.id,
      url,
      start: e.start / 1e6,
      end: e.end / 1e6,
      sourceIn: e.sourceIn / 1e6,
      gain: dbToGain(item.volumeDb),
      rate: item.speed,
      pan: item.pan,
    };
    const keys: string[] = [];
    if (hasGainEnvelope(e)) {
      const duck = item.duck.enabled ? duckCurve(e, all, (o, t) => this.level(o, t, resolve)) : null;
      const values = sampleCurve(
        (t) => audioGainAt(e, t) * (duck ? (duck[Math.min(duck.length - 1, Math.round((t - e.start) / DUCK_STEP))] ?? 1) : 1),
        e.start,
        e.end,
        DUCK_STEP,
      );
      clip.gainCurve = { start: clip.start, step: CURVE_STEP_SEC, values };
      keys.push(`g${checksum(values)}`);
    }
    if (hasPanEnvelope(e)) {
      const values = sampleCurve((t) => audioPanAt(e, t), e.start, e.end, DUCK_STEP);
      clip.panCurve = { start: clip.start, step: CURVE_STEP_SEC, values };
      keys.push(`p${checksum(values)}`);
    }
    const fx = audioEffects(item);
    if (fx.length) {
      clip.fx = fx;
      keys.push(`f${JSON.stringify(fx)}`);
    }
    if (e.xIn?.shape === 'muffle' || e.xOut?.shape === 'muffle') {
      const values = sampleCurve((t) => audioSweepAt(e, t), e.start, e.end, DUCK_STEP);
      clip.sweepCurve = { start: clip.start, step: CURVE_STEP_SEC, values };
      keys.push(`s${checksum(values)}`);
    }
    if (e.xOut?.shape === 'echo') {
      const values = sampleCurve((t) => audioEchoAt(e, t) * dbToGain(item.volumeDb), e.start, e.end, DUCK_STEP);
      clip.echoCurve = { start: clip.start, step: CURVE_STEP_SEC, values };
      keys.push(`e${checksum(values)}`);
    }
    if (keys.length) clip.key = keys.join('|');
    return clip;
  }

  /** Peak level of a clip's source around timeline time `t` (linear), or null while unknown. */
  private level(e: AudioPlanEntry, t: number, resolve: MediaResolver): number | null {
    const p = resolve(e.item.mediaId)?.peaks;
    if (!p) return null;
    const data = this.peaks.get(p.url);
    if (data === undefined) {
      void this.fetchPeaks(p.url);
      return null;
    }
    if (!(data instanceof Float32Array)) return null;
    const sec = audioSourceTime(e, t) / 1e6;
    const pairs = data.length / 2;
    const i0 = Math.floor(sec * p.perSecond);
    let peak = 0;
    // Look across ±20 ms so single quiet samples between syllables don't count as silence.
    const span = Math.max(1, Math.round(0.02 * p.perSecond));
    for (let i = Math.max(0, i0 - span); i <= Math.min(pairs - 1, i0 + span); i++) {
      peak = Math.max(peak, Math.abs(data[i * 2]!), Math.abs(data[i * 2 + 1]!));
    }
    return peak;
  }

  private async fetchPeaks(url: string): Promise<void> {
    const state = this.peaks.get(url);
    if (state instanceof Float32Array || state === 'failed') return;
    if (state === 'loading') {
      await loadPeaks(url).catch(() => undefined);
      return;
    }
    this.peaks.set(url, 'loading');
    try {
      this.peaks.set(url, await loadPeaks(url));
      this.version++;
      this.onLevelsChanged?.();
    } catch {
      this.peaks.set(url, 'failed');
    }
  }
}

function checksum(values: Float32Array): string {
  let h = values.length;
  for (let i = 0; i < values.length; i++) h = (h * 31 + Math.round(values[i]! * 1e4)) | 0;
  return h.toString(36);
}

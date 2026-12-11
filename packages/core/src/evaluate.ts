import { valueAt } from './keyframes';
import { activeEffects, effectValues } from './registry/effects';
import { num, str } from './registry/params';
import type { Crop, Short, Transform, Transition, VisualItem } from './schema/project';
import type { Micros } from './time';
import { itemEnd, type MediaDurationLookup } from './timeline';
import { transitionAnchor, transitionWindow } from './transitions';

/**
 * What the picture shows at a moment: per video track, the item on screen, or two items blended
 * by a transition. The preview and the exporter both call this (SPEC §8.2).
 */

export interface LayerState {
  item: VisualItem;
  trackIndex: number;
  /** Time since the item's start. Inside a transition it can run past either end. */
  local: Micros;
  /** Source time for video items (clamped to the media when its length is known). */
  sourceTime: Micros;
}

export interface TrackVisual {
  trackIndex: number;
  /** The item on screen; during a transition, the outgoing one. */
  layer: LayerState;
  /** During a transition: the incoming item, the transition and how far through it is (0…1). */
  next?: LayerState;
  transition?: Transition;
  progress?: number;
  /** On the free start ('in') or end ('out') of a clip: `layer` is that clip, coming from or going to nothing (there is no `next`). */
  edge?: 'in' | 'out';
}

export interface VisualsOptions {
  mediaDuration?: MediaDurationLookup;
  /** One frame, for clamping to the last frame of a source (default 1/30 s). */
  frame?: Micros;
}

function layerState(item: VisualItem, trackIndex: number, time: Micros, opts: VisualsOptions): LayerState {
  const local = time - item.start;
  let sourceTime = 0;
  if (item.type === 'video') {
    sourceTime = item.freeze ? item.sourceIn : Math.round(item.sourceIn + local * item.speed);
    const total = opts.mediaDuration?.(item.mediaId);
    if (total !== undefined && Number.isFinite(total)) sourceTime = Math.min(sourceTime, Math.max(0, total - (opts.frame ?? 33_333)));
    sourceTime = Math.max(0, sourceTime);
  }
  return { item, trackIndex, local, sourceTime };
}

/** Visible items at `time`, bottom track (V1) to top. */
export function visualsAt(short: Short, time: Micros, opts: VisualsOptions = {}): TrackVisual[] {
  const out: TrackVisual[] = [];
  short.tracks.forEach((track, trackIndex) => {
    if (track.kind !== 'video' || track.hidden) return;
    // A transition window takes precedence over the plain item under the playhead.
    for (const t of track.transitions) {
      const to = track.items.find((i) => i.id === t.toId);
      const from = track.items.find((i) => i.id === t.fromId);
      if (t.edge) {
        const at = transitionAnchor(track, t);
        if (!to || to.type === 'audio' || at === null) continue;
        const w = transitionWindow(t, at);
        if (time < w.start || time >= w.end) continue;
        out.push({
          trackIndex,
          layer: layerState(to, trackIndex, time, opts),
          transition: t,
          progress: (time - w.start) / (w.end - w.start),
          edge: t.edge,
        });
        return;
      }
      if (!to || !from || itemEnd(from) !== to.start || to.type === 'audio' || from.type === 'audio') continue;
      const w = transitionWindow(t, to.start);
      if (time < w.start || time >= w.end) continue;
      out.push({
        trackIndex,
        layer: layerState(from, trackIndex, time, opts),
        next: layerState(to, trackIndex, time, opts),
        transition: t,
        progress: (time - w.start) / (w.end - w.start),
      });
      return;
    }
    for (const item of track.items) {
      if (item.type === 'audio' || time < item.start || time >= itemEnd(item)) continue;
      out.push({ trackIndex, layer: layerState(item, trackIndex, time, opts) });
      return;
    }
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Animated layer state: keyframes plus geometry and opacity effects
// ---------------------------------------------------------------------------------------------

export interface AnimatedLayer {
  transform: Transform;
  crop: Crop;
  /** Extra shift as a fraction of the layer's own drawn size (punch-in anchors, Ken Burns pans). */
  shift: { x: number; y: number };
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number): number => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

/** Smooth pseudo-random wobble in -1…1 (sum of incommensurate sines; deterministic, so preview = export). */
export function wobble(t: number, seed: number): number {
  const tau = Math.PI * 2;
  return 0.5 * Math.sin(tau * t + seed * 1.7) + 0.3 * Math.sin(tau * 2.31 * t + seed * 3.1) + 0.2 * Math.sin(tau * 4.13 * t + seed * 5.3);
}

/** Transform, crop and opacity of a visual item at item-local time `local`, keyframes and motion effects applied. */
export function animatedLayer(
  item: VisualItem,
  local: Micros,
  canvas: { width: number; height: number } = { width: 1080, height: 1920 },
): AnimatedLayer {
  const v = (path: string, fallback: number): number => valueAt(item, path, local, fallback);
  const t = item.transform;
  const transform: Transform = {
    x: v('transform.x', t.x),
    y: v('transform.y', t.y),
    scale: Math.max(0.001, v('transform.scale', t.scale)),
    rotation: v('transform.rotation', t.rotation),
    opacity: clamp01(v('transform.opacity', t.opacity)),
    flipH: t.flipH,
    flipV: t.flipV,
  };
  const crop: Crop =
    item.type === 'video'
      ? {
          left: clamp01(v('crop.left', item.crop.left)),
          top: clamp01(v('crop.top', item.crop.top)),
          right: clamp01(v('crop.right', item.crop.right)),
          bottom: clamp01(v('crop.bottom', item.crop.bottom)),
        }
      : { left: 0, top: 0, right: 0, bottom: 0 };
  const shift = { x: 0, y: 0 };
  const sec = local / 1e6;
  const durSec = item.duration / 1e6;

  for (const { effect, def } of activeEffects(item)) {
    if (def.kind === 'pixel') continue;
    const p = effectValues(effect, item, local);
    switch (effect.type) {
      case 'punch-in': {
        const at = num(p, 'at');
        if (sec < at) break;
        const ramp = num(p, 'ramp');
        const k = ramp > 0 ? 1 - (1 - clamp01((sec - at) / ramp)) ** 3 : 1;
        const m = 1 + (num(p, 'scale') - 1) * k;
        transform.scale *= m;
        // Zoom about the anchor: the layer centre moves away from it.
        shift.x += ((0.5 - num(p, 'anchorX')) * (m - 1)) / m;
        shift.y += ((0.5 - num(p, 'anchorY')) * (m - 1)) / m;
        break;
      }
      case 'ken-burns': {
        const raw = durSec > 0 ? clamp01(sec / durSec) : 0;
        const k = str(p, 'easing') === 'linear' ? raw : smooth(raw);
        transform.scale *= num(p, 'startScale') + (num(p, 'endScale') - num(p, 'startScale')) * k;
        shift.x -= num(p, 'startX') + (num(p, 'endX') - num(p, 'startX')) * k;
        shift.y -= num(p, 'startY') + (num(p, 'endY') - num(p, 'startY')) * k;
        break;
      }
      case 'shake': {
        // Amount is pixels on a 1080-wide frame; x and y are fractions of the canvas width and height.
        const f = num(p, 'speed');
        const fx = num(p, 'amount') / 1080;
        transform.x += fx * wobble(sec * f, 1);
        transform.y += fx * (canvas.width / Math.max(1, canvas.height)) * wobble(sec * f, 2);
        transform.rotation += num(p, 'rotation') * wobble(sec * f * 0.8, 3);
        if (p['fill'] !== false) {
          // Cover the largest offset and rotation the shake can reach (wobble stays within ±1).
          const theta = (num(p, 'rotation') * Math.PI) / 180;
          const aspect = Math.max(canvas.width, canvas.height) / Math.max(1, Math.min(canvas.width, canvas.height));
          transform.scale *=
            (Math.cos(theta) + aspect * Math.sin(theta)) * (1 + 2 * fx * Math.max(1, canvas.width / Math.max(1, canvas.height)));
        }
        break;
      }
      case 'pulse': {
        // A quick bump out and a slower settle, once per beat.
        const beat = (sec * num(p, 'speed')) % 1;
        transform.scale *= 1 + num(p, 'amount') * Math.exp(-6 * beat);
        break;
      }
      case 'swing':
        transform.rotation += num(p, 'angle') * Math.sin(2 * Math.PI * num(p, 'speed') * sec);
        break;
      case 'float':
        transform.y += (num(p, 'amount') / 1920) * Math.sin(2 * Math.PI * num(p, 'speed') * sec);
        break;
      case 'spin-motion':
        transform.rotation += 360 * num(p, 'speed') * sec;
        break;
      case 'fade': {
        const fin = num(p, 'in');
        const fout = num(p, 'out');
        if (fin > 0) transform.opacity *= clamp01(sec / fin);
        if (fout > 0) transform.opacity *= clamp01((durSec - sec) / fout);
        break;
      }
    }
  }
  return { transform, crop, shift };
}

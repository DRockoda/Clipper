import { describe, expect, it } from 'vitest';
import { audioGainAt, audioPlan, duckCurve, DUCK_STEP } from './audio';
import {
  addDefaultTransitions,
  addEffect,
  addMarker,
  adjacentMarker,
  insertFreezeFrame,
  moveEffect,
  newEffect,
  removeEffect,
  rippleTrim,
  rollEdit,
  setSpeed,
} from './edits';
import { animatedLayer, visualsAt } from './evaluate';
import { adjacentKeyframe, evalKeyframes, keyframeTimes, setKeyframe, setPropertyValue, toggleAnimation, valueAt } from './keyframes';
import { createShort, newAudioItem, newTextItem, newVideoItem } from './project';
import { effectValues, listEffects, listTransitions } from './registry';
import { ShortSchema, type Item, type Short, type VideoItem } from './schema/project';
import { textAnimationFrame } from './text-animate';
import { findItem, insertClip, itemEnd, splitAt, trimItem } from './timeline';
import { addTransition, nearestCut, normalizeTransitions, transitionWindow, updateTransition } from './transitions';

const S = 1_000_000;
const noLimit = (): number => Infinity;

/** Two clips back to back on V1 (0–2 s, 2–4 s, sources at 10 s and 20 s), with linked audio on A1. */
function twoClips(): Short {
  let short = createShort();
  const media = {
    id: 'm',
    kind: 'video' as const,
    name: 'm',
    origin: { type: 'file' as const, path: 'C:/m.mp4' },
    fingerprint: 'm',
    durationMicros: 600 * S,
    width: 1920,
    height: 1080,
    hasVideo: true,
    hasAudio: true,
  };
  short = insertClip(short, { media, sourceIn: 10 * S, sourceOut: 12 * S, at: 0 }).short;
  short = insertClip(short, { media, sourceIn: 20 * S, sourceOut: 22 * S, at: 2 * S }).short;
  return short;
}

const v1 = (short: Short): Item[] => short.tracks[0]!.items;
const a1 = (short: Short): Item[] => short.tracks[2]!.items;

describe('keyframes', () => {
  const clip = newVideoItem({ mediaId: 'm', start: 0, duration: 4 * S, sourceIn: 0 });

  it('interpolates, eases and holds outside the range', () => {
    let item = setKeyframe(clip, 'transform.x', S, 0.2);
    item = setKeyframe(item, 'transform.x', 3 * S, 0.8);
    expect(valueAt(item, 'transform.x', 0)).toBe(0.2);
    expect(valueAt(item, 'transform.x', 2 * S)).toBeCloseTo(0.5);
    expect(valueAt(item, 'transform.x', 4 * S)).toBe(0.8);
    item = setKeyframe(item, 'transform.x', S, 0.2, 'hold');
    expect(valueAt(item, 'transform.x', 2.9 * S)).toBe(0.2);
    item = setKeyframe(item, 'transform.x', S, 0.2, 'ease-in-out');
    expect(valueAt(item, 'transform.x', 1.5 * S)).toBeLessThan(0.35);
    expect(evalKeyframes([], 0)).toBeNaN();
  });

  it('writes keyframes once a property is animated, the static value before', () => {
    let item = setPropertyValue(clip, 'transform.scale', S, 1.5);
    expect(item.transform.scale).toBe(1.5);
    expect(item.keyframes['transform.scale']).toBeUndefined();
    item = toggleAnimation(item, 'transform.scale', 0);
    item = setPropertyValue(item, 'transform.scale', 2 * S, 2);
    expect(item.keyframes['transform.scale']).toHaveLength(2);
    expect(valueAt(item, 'transform.scale', S)).toBeCloseTo(1.75);
    item = toggleAnimation(item, 'transform.scale', S);
    expect(item.keyframes['transform.scale']).toBeUndefined();
    expect(item.transform.scale).toBeCloseTo(1.75);
  });

  it('lists keyframe times and steps between them', () => {
    let item = setKeyframe(clip, 'transform.x', S, 0);
    item = setKeyframe(item, 'transform.opacity', 3 * S, 1);
    expect(keyframeTimes(item)).toEqual([S, 3 * S]);
    expect(adjacentKeyframe(item, 0, 1)).toBe(S);
    expect(adjacentKeyframe(item, S, 1)).toBe(3 * S);
    expect(adjacentKeyframe(item, 2 * S, -1)).toBe(S);
    expect(adjacentKeyframe(item, S, -1)).toBeNull();
  });

  it('keep their picture when the start is trimmed or the clip is split', () => {
    let short = twoClips();
    const id = v1(short)[0]!.id;
    short = {
      ...short,
      tracks: short.tracks.map((t, i) =>
        i === 0 ? { ...t, items: t.items.map((it) => (it.id === id ? setKeyframe(it, 'transform.x', S, 0.9) : it)) } : t,
      ),
    };
    const trimmed = trimItem(short, id, 'start', S / 2, noLimit, { solo: true }).short;
    expect(findItem(trimmed, id)!.item.keyframes['transform.x']![0]!.t).toBe(S / 2);
    const split = splitAt(short, S / 2, [id]);
    const right = findItem(split.short, split.rightIds[0]!)!.item;
    expect(right.keyframes['transform.x']![0]!.t).toBe(S / 2);
  });

  it('animate effect parameters', () => {
    const fx = newEffect('blur');
    let item = addEffect(clip, fx);
    item = setKeyframe(item, `effects.${fx.id}.radius`, 0, 0);
    item = setKeyframe(item, `effects.${fx.id}.radius`, 2 * S, 40);
    expect(effectValues(item.effects[0]!, item, S).radius).toBeCloseTo(20);
    expect(removeEffect(item, fx.id).keyframes).toEqual({});
  });
});

describe('registries', () => {
  it('have every v0.2 effect and transition, with defaults inside their ranges', () => {
    const effects = listEffects().map((e) => e.type);
    for (const t of [
      'blur',
      'motion-blur',
      'fade',
      'dip',
      'punch-in',
      'ken-burns',
      'shake',
      'color',
      'filter',
      'vignette',
      'sharpen',
      'grain',
      'glitch',
      'flash',
    ])
      expect(effects).toContain(t);
    const transitions = listTransitions().map((t) => t.type);
    for (const t of ['cross-dissolve', 'dip', 'slide', 'wipe', 'zoom', 'whip-pan', 'spin', 'blur-dissolve', 'glitch', 'flash', 'crossfade'])
      expect(transitions).toContain(t);
    for (const def of [...listEffects(), ...listTransitions()])
      for (const p of def.params)
        if (p.type === 'number') expect(p.default >= p.min && p.default <= p.max, `${def.type}.${p.key}`).toBe(true);
  });
});

describe('transitions', () => {
  it('sit on a cut and blend the two clips through their window', () => {
    let short = twoClips();
    const cut = nearestCut(short, 0, 1.9 * S)!;
    expect(cut.time).toBe(2 * S);
    const r = addTransition(short, cut, 'cross-dissolve', S);
    short = r.short;
    expect(transitionWindow(short.tracks[0]!.transitions[0]!, 2 * S)).toEqual({ start: 1.5 * S, end: 2.5 * S });
    const mid = visualsAt(short, 2 * S);
    expect(mid).toHaveLength(1);
    expect(mid[0]!.progress).toBeCloseTo(0.5);
    expect(mid[0]!.layer.item.id).toBe(cut.from.id);
    expect(mid[0]!.next!.item.id).toBe(cut.to.id);
    // The outgoing clip plays on past its end; the incoming one starts early.
    expect(mid[0]!.layer.sourceTime).toBe(12 * S);
    expect(visualsAt(short, 1.6 * S)[0]!.next!.sourceTime).toBe(19.6 * S);
    expect(visualsAt(short, 2.6 * S)[0]!.transition).toBeUndefined();
  });

  it('are clamped to the clips and dropped when the cut goes away', () => {
    let short = twoClips();
    short = addTransition(short, nearestCut(short, 0, 2 * S)!, 'cross-dissolve', 10 * S).short;
    expect(short.tracks[0]!.transitions[0]!.duration).toBe(2 * S);
    // Splitting the first clip re-points the transition to the new right part.
    const split = splitAt(short, S);
    const fixed = normalizeTransitions(split.short);
    expect(fixed.tracks[0]!.transitions[0]!.fromId).toBe(split.rightIds.find((id) => findItem(split.short, id)!.trackIndex === 0));
    expect(fixed.tracks[0]!.transitions[0]!.duration).toBe(S);
    // Moving the second clip away removes it.
    const moved = {
      ...short,
      tracks: short.tracks.map((t, i) => (i === 0 ? { ...t, items: t.items.map((it, j) => (j === 1 ? { ...it, start: 3 * S } : it)) } : t)),
    };
    expect(normalizeTransitions(moved).tracks[0]!.transitions).toEqual([]);
  });

  it('keep whole-microsecond lengths when a drag snaps to a 30 fps frame', () => {
    let short = twoClips();
    short = addTransition(short, nearestCut(short, 0, 2 * S)!, 'cross-dissolve', (15 * S) / 30 + 0.4).short;
    const id = short.tracks[0]!.transitions[0]!.id;
    expect(short.tracks[0]!.transitions[0]!.duration).toBe(500_000);
    // 14 frames of 33333.3 µs, as the timeline's edge drag computes it.
    const dragged = updateTransition(short, id, (t) => ({ ...t, duration: 14 * (S / 30) }));
    expect(Number.isInteger(dragged.tracks[0]!.transitions[0]!.duration)).toBe(true);
    expect(ShortSchema.safeParse(dragged).success).toBe(true);
  });

  it('Ctrl+D adds cross dissolves on video and cross-fades on audio at the nearest cut', () => {
    const r = addDefaultTransitions(twoClips(), 2.1 * S, [0, 2], S);
    expect(r.ids).toHaveLength(2);
    expect(r.short.tracks[0]!.transitions[0]!.type).toBe('cross-dissolve');
    expect(r.short.tracks[2]!.transitions[0]!.type).toBe('crossfade');
    expect(addDefaultTransitions(r.short, 2 * S, [0], S).ids).toEqual([]);
  });

  it('cross-fade audio with equal power', () => {
    const short = addDefaultTransitions(twoClips(), 2 * S, [2], S).short;
    const plan = audioPlan(short, 0, 4 * S);
    expect(plan).toHaveLength(2);
    const [a, b] = plan;
    expect(a!.end).toBe(2.15 * S);
    expect(b!.start).toBe(1.85 * S);
    expect(b!.sourceIn).toBe(19.85 * S);
    const g = (t: number): number => audioGainAt(a!, t) ** 2 + audioGainAt(b!, t) ** 2;
    expect(g(2 * S)).toBeCloseTo(1, 5);
    expect(audioGainAt(a!, 1.8 * S)).toBe(1);
  });

  it('can sit on the free start or end of a clip: it fades in from, or out to, nothing', () => {
    let short = twoClips();
    // Near the start of the short the nearest place is the free start of the first clip (the cut is further away).
    const start = nearestCut(short, 0, 0.1 * S)!;
    expect(start.edge).toBe('in');
    expect(start.time).toBe(0);
    short = addTransition(short, start, 'cross-dissolve', S).short;
    const tIn = short.tracks[0]!.transitions[0]!;
    expect(tIn).toMatchObject({ edge: 'in', alignment: 'start', duration: S, fromId: start.to.id, toId: start.to.id });
    const first = visualsAt(short, 0.25 * S)[0]!;
    expect(first).toMatchObject({ edge: 'in', progress: 0.25 });
    expect(first.layer.item.id).toBe(start.to.id);
    expect(first.next).toBeUndefined();
    expect(visualsAt(short, 1.5 * S)[0]!.transition).toBeUndefined();

    const end = nearestCut(short, 0, 3.9 * S)!;
    expect(end.edge).toBe('out');
    expect(end.time).toBe(4 * S);
    short = addTransition(short, end, 'cross-dissolve', S).short;
    const tOut = short.tracks[0]!.transitions.find((t) => t.edge === 'out')!;
    expect(tOut).toMatchObject({ alignment: 'end', fromId: end.from.id, toId: end.from.id });
    expect(visualsAt(short, 3.5 * S)[0]).toMatchObject({ edge: 'out', progress: 0.5 });
    expect(visualsAt(short, 3.5 * S)[0]!.next).toBeUndefined();
    // An edge and the cut in the middle do not mix up: the cut is still the cut.
    expect(nearestCut(short, 0, 1.9 * S)!.edge).toBeUndefined();
    expect(ShortSchema.safeParse(short).success).toBe(true);
  });

  it('an edge transition is clamped to half the clip and dropped when another clip is put against that edge', () => {
    let short = twoClips();
    short = addTransition(short, nearestCut(short, 0, 0)!, 'cross-dissolve', 10 * S).short;
    expect(short.tracks[0]!.transitions[0]!.duration).toBe(S);
    // The first clip moved away from time 0 and the other put at the start of the first: the edge is no longer free.
    const moved = {
      ...short,
      tracks: short.tracks.map((t, i) =>
        i === 0 ? { ...t, items: t.items.map((it, j) => (j === 1 ? { ...it, start: -2 * S } : it)) } : t,
      ),
    };
    expect(normalizeTransitions(moved).tracks[0]!.transitions).toEqual([]);
    // Taking the clip away takes the transition with it.
    const gone = { ...short, tracks: short.tracks.map((t, i) => (i === 0 ? { ...t, items: t.items.slice(1) } : t)) };
    expect(normalizeTransitions(gone).tracks[0]!.transitions).toEqual([]);
  });

  it('Ctrl+D near the start of a clip puts the default transition on it, and sound fades in from silence', () => {
    const r = addDefaultTransitions(twoClips(), 0.1 * S, [0, 2], S);
    expect(r.ids).toHaveLength(2);
    const audio = r.short.tracks[2]!.transitions[0]!;
    expect(audio).toMatchObject({ type: 'crossfade', edge: 'in' });
    const plan = audioPlan(r.short, 0, 4 * S);
    const a = plan.find((e) => e.start === 0)!;
    expect(a.xIn!.start).toBe(0);
    const len = a.xIn!.end;
    expect(len).toBeGreaterThan(0);
    expect(audioGainAt(a, 0)).toBe(0);
    expect(audioGainAt(a, len / 2)).toBeCloseTo(Math.sin(Math.PI / 4), 5);
    expect(audioGainAt(a, len + 1)).toBe(1);
  });
});

describe('speed and freeze frames', () => {
  it('speed changes keep the source range and move later clips', () => {
    let short = twoClips();
    const id = v1(short)[0]!.id;
    short = setSpeed(short, [id], 2, 33_333);
    const [first, second] = v1(short) as VideoItem[];
    expect(first!.speed).toBe(2);
    expect(first!.duration).toBeCloseTo(S, -5);
    expect(second!.start).toBe(first!.duration);
    expect(a1(short)[0]!.duration).toBe(first!.duration);
    expect(visualsAt(short, first!.duration / 2)[0]!.layer.sourceTime).toBeCloseTo(11 * S, -4);
  });

  it('speed changes without rippling leave later clips where they are', () => {
    let short = twoClips();
    const [first0, second0] = v1(short) as VideoItem[];
    // Half speed doubles the first clip, so it now reaches into the second: that one is covered, not moved.
    short = setSpeed(short, [first0!.id], 0.5, 33_333, false);
    const [first, second] = v1(short) as VideoItem[];
    expect(first!.duration).toBeCloseTo(4 * S, -5);
    expect(second === undefined || second.start >= itemEnd(first!)).toBe(true);
    // Faster: the clip shortens and the next one stays put, leaving a gap.
    let quick = twoClips();
    const quick0 = v1(quick) as VideoItem[];
    quick = setSpeed(quick, [quick0[0]!.id], 2, 33_333, false);
    const after = v1(quick) as VideoItem[];
    expect(after[1]!.start).toBe(second0!.start);
    expect(after[0]!.duration).toBeCloseTo(S, -5);
  });

  it('freeze frames hold one frame and push the rest later', () => {
    const short = twoClips();
    const id = v1(short)[0]!.id;
    const r = insertFreezeFrame(short, id, S, 2 * S);
    const still = findItem(r.short, r.id!)!.item as VideoItem;
    expect(still).toMatchObject({ start: S, duration: 2 * S, freeze: true, sourceIn: 11 * S });
    expect(visualsAt(r.short, 2.5 * S)[0]!.layer.sourceTime).toBe(11 * S);
    expect(Math.max(...v1(r.short).map(itemEnd))).toBe(6 * S);
    expect(a1(r.short).find((i) => i.start === 3 * S)).toBeDefined();
    // A freeze frame can be trimmed longer than its media.
    const alone = { ...r.short, tracks: r.short.tracks.map((t, i) => (i === 0 ? { ...t, items: [still] } : t)) };
    expect(trimItem(alone, r.id!, 'end', 100 * S, () => 0, { solo: true }).applied).toBe(100 * S);
  });
});

describe('ripple and rolling edits', () => {
  it('ripple trims move everything after the edit', () => {
    const short = twoClips();
    const [first] = v1(short);
    const r = rippleTrim(short, first!.id, 'end', -S / 2, noLimit);
    expect(r.applied).toBe(-S / 2);
    expect(v1(r.short)[0]!.duration).toBe(1.5 * S);
    expect(v1(r.short)[1]!.start).toBe(1.5 * S);
    expect(a1(r.short)[1]!.start).toBe(1.5 * S);
    const fromStart = rippleTrim(short, first!.id, 'start', S / 2, noLimit);
    expect(v1(fromStart.short)[0]).toMatchObject({ start: 0, duration: 1.5 * S, sourceIn: 10.5 * S });
    expect(v1(fromStart.short)[1]!.start).toBe(1.5 * S);
  });

  it('rolling edits move the cut and nothing else', () => {
    const short = twoClips();
    const [first, second] = v1(short);
    const r = rollEdit(short, first!.id, second!.id, S / 2, noLimit);
    expect(r.applied).toBe(S / 2);
    expect(v1(r.short)[0]!.duration).toBe(2.5 * S);
    expect(v1(r.short)[1]).toMatchObject({ start: 2.5 * S, duration: 1.5 * S, sourceIn: 20.5 * S });
    expect(a1(r.short)[1]!.start).toBe(2.5 * S);
    expect(rollEdit(short, first!.id, second!.id, 10 * S, noLimit).applied).toBe(2 * S - 1);
  });
});

describe('markers and effect stacks', () => {
  it('adds markers in time order and finds neighbours', () => {
    let short = createShort();
    short = addMarker(short, 3 * S, { name: 'b' }).short;
    short = addMarker(short, S, { name: 'a' }).short;
    expect(short.markers.map((m) => m.name)).toEqual(['a', 'b']);
    expect(adjacentMarker(short, 2 * S, 1)!.name).toBe('b');
    expect(adjacentMarker(short, 2 * S, -1)!.name).toBe('a');
  });

  it('reorders effects', () => {
    let item = newTextItem({ start: 0, duration: S, content: 'Hi' });
    const a = newEffect('blur');
    const b = newEffect('glitch');
    item = addEffect(addEffect(item, a), b);
    expect(moveEffect(item, b.id, 0).effects.map((e) => e.type)).toEqual(['glitch', 'blur']);
  });
});

describe('animated layers', () => {
  it('apply punch-in, fades and keyframes', () => {
    let clip = newVideoItem({ mediaId: 'm', start: 0, duration: 4 * S, sourceIn: 0 });
    clip = addEffect(clip, newEffect('punch-in', { scale: 1.5, ramp: 0, anchorX: 0 }));
    clip = addEffect(clip, newEffect('fade', { in: 1, out: 1 }));
    const mid = animatedLayer(clip, 2 * S);
    expect(mid.transform.scale).toBeCloseTo(1.5);
    expect(mid.shift.x).toBeCloseTo(0.5 * (0.5 / 1.5));
    expect(animatedLayer(clip, S / 2).transform.opacity).toBeCloseTo(0.5);
    expect(animatedLayer(clip, 3.75 * S).transform.opacity).toBeCloseTo(0.25);
  });

  it('shake is deterministic and bounded', () => {
    const clip = addEffect(newVideoItem({ mediaId: 'm', start: 0, duration: 4 * S, sourceIn: 0 }), newEffect('shake', { amount: 54 }));
    const a = animatedLayer(clip, 1.234 * S);
    expect(animatedLayer(clip, 1.234 * S)).toEqual(a);
    expect(Math.abs(a.transform.x - 0.5)).toBeLessThanOrEqual(0.05 + 1e-9);
  });
});

describe('text animations', () => {
  const text = newTextItem({
    start: 0,
    duration: 3 * S,
    content: 'Big hook here',
    animation: { in: { type: 'pop', duration: 0.5 * S }, out: { type: 'fade', duration: 0.5 * S } },
  });

  it('play in at the start and out at the end', () => {
    expect(textAnimationFrame(text, 0).block.opacity).toBe(0);
    expect(textAnimationFrame(text, 0.25 * S).block.scale).toBeGreaterThan(0.4);
    const settled = textAnimationFrame(text, 1.5 * S);
    expect(settled.animating).toBe(false);
    expect(settled.block).toMatchObject({ opacity: 1, scale: 1 });
    expect(textAnimationFrame(text, 3 * S - 1).block.opacity).toBeLessThan(0.01);
  });

  it('typewriter reveals characters in order', () => {
    const t = newTextItem({ start: 0, duration: 3 * S, content: 'abcd', animation: { in: { type: 'typewriter', duration: S } } });
    const f = textAnimationFrame(t, 0.5 * S);
    const vis = [0, 1, 2, 3].map((i) => f.perUnit!({ char: i, chars: 4, word: 0, words: 1 }).opacity);
    expect(vis).toEqual([1, 1, 0, 0]);
  });
});

describe('ducking', () => {
  it('dips music while speech is loud and recovers after', () => {
    let short = createShort();
    const speech = newAudioItem({ mediaId: 'speech', start: 0, duration: 4 * S, sourceIn: 0 });
    const music = newAudioItem({
      mediaId: 'music',
      start: 0,
      duration: 4 * S,
      sourceIn: 0,
      duck: { enabled: true, amountDb: -12, attack: 100_000, release: 200_000 },
    });
    short = {
      ...short,
      tracks: short.tracks.map((t, i) => (i === 2 ? { ...t, items: [speech] } : i === 3 ? { ...t, items: [music] } : t)),
    };
    const plan = audioPlan(short, 0, 4 * S);
    const target = plan.find((e) => e.item.id === music.id)!;
    // Speech is loud from 1 s to 2 s.
    const curve = duckCurve(target, plan, (e, t) => (e.item.mediaId === 'speech' && t >= S && t < 2 * S ? 0.5 : 0.001));
    const at = (t: number): number => curve[Math.round(t / DUCK_STEP)]!;
    expect(at(0.5 * S)).toBe(1);
    expect(at(1.5 * S)).toBeCloseTo(10 ** (-12 / 20), 4);
    expect(at(1.05 * S)).toBeGreaterThan(at(1.5 * S));
    expect(at(2.5 * S)).toBe(1);
  });
});

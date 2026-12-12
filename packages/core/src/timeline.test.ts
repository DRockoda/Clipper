import { describe, expect, it } from 'vitest';
import { createShort, createTrack, newAudioItem, newVideoItem } from './project';
import type { MediaAsset, Short } from './schema/project';
import {
  activeVisuals,
  addTrackOfKind,
  audioSegments,
  clearRange,
  closeGaps,
  cropToRange,
  hasRange,
  shortRange,
  withRange,
  copyItems,
  expandLinked,
  findItem,
  freshTracks,
  insertClip,
  itemEnd,
  linkItems,
  moveItems,
  pasteItems,
  placeShort,
  removeItems,
  rippleDelete,
  shortDuration,
  snapDelta,
  snapTargets,
  splitAt,
  tracksOfKind,
  trimItem,
  trimShortEnd,
  trimShortStart,
  unlinkItems,
} from './timeline';

const S = 1_000_000;
const media = (id: string, seconds = 600, audio = true): MediaAsset => ({
  id,
  kind: 'video',
  name: id,
  origin: { type: 'file', path: `C:/${id}.mp4` },
  fingerprint: id,
  durationMicros: seconds * S,
  width: 1920,
  height: 1080,
  hasVideo: true,
  hasAudio: audio,
});
const lookup = (m: MediaAsset[]) => (id: string) => m.find((x) => x.id === id)?.durationMicros ?? Infinity;

/** V1/A1 with clips [0,10) from m1@100s and [10,20) from m2@0s. */
function twoClips(): { short: Short; a: string[]; b: string[] } {
  let short = createShort();
  const r1 = insertClip(short, { media: media('m1'), sourceIn: 100 * S, sourceOut: 110 * S, at: 0 });
  const r2 = insertClip(r1.short, { media: media('m2'), sourceIn: 0, sourceOut: 10 * S, at: 10 * S });
  short = r2.short;
  return { short, a: r1.ids, b: r2.ids };
}

const v1 = (s: Short) => tracksOfKind(s, 'video')[0]!.track;
const a1 = (s: Short) => tracksOfKind(s, 'audio')[0]!.track;

describe('insertClip', () => {
  it('creates linked video + audio items', () => {
    const { short, a } = twoClips();
    expect(a).toHaveLength(2);
    const [v, au] = a.map((id) => findItem(short, id)!.item);
    expect(v!.type).toBe('video');
    expect(au!.type).toBe('audio');
    expect(v!.linkGroupId).toBeDefined();
    expect(v!.linkGroupId).toBe(au!.linkGroupId);
    expect(shortDuration(short)).toBe(20 * S);
  });

  it('video-only media makes one unlinked item', () => {
    const r = insertClip(createShort(), { media: media('m', 60, false), sourceIn: 0, sourceOut: 5 * S, at: 0 });
    expect(r.ids).toHaveLength(1);
    expect(findItem(r.short, r.ids[0]!)!.item.linkGroupId).toBeUndefined();
  });

  it('puts a clip on a new top layer and its sound on a free row', () => {
    // A short starts with V1, V2, A1 and A2; V1 and A1 are taken here.
    const { short } = twoClips();
    const r = insertClip(short, {
      media: media('m3'),
      sourceIn: 0,
      sourceOut: 5 * S,
      at: 0,
      videoTrackIndex: 'new',
      audioTrackIndex: 'free',
    });
    const video = tracksOfKind(r.short, 'video');
    const audio = tracksOfKind(r.short, 'audio');
    expect(video.map((v) => v.track.name)).toEqual(['V1', 'V2', 'V3']);
    // The free sound row is used, so no new one is made.
    expect(audio.map((x) => x.track.name)).toEqual(['A1', 'A2']);
    expect(video[0]!.track.items).toHaveLength(2);
    expect(audio[0]!.track.items).toHaveLength(2);
    expect(video[2]!.track.items.map((i) => i.start)).toEqual([0]);
    expect(audio[1]!.track.items.map((i) => i.start)).toEqual([0]);
    // Picture stays on picture rows and sound on sound rows.
    for (const t of r.short.tracks) for (const i of t.items) expect(i.type).toBe(t.kind);
  });

  it('makes a new sound row when every one is in the way, and lets two sounds share a row', () => {
    let short = createShort();
    for (let k = 0; k < 3; k++)
      short = insertClip(short, {
        media: media(`m${k}`),
        sourceIn: 0,
        sourceOut: 5 * S,
        at: 0,
        videoTrackIndex: 'new',
        audioTrackIndex: 'free',
      }).short;
    // Three clips at the same time need three sound rows.
    expect(tracksOfKind(short, 'audio').map((x) => x.track.name)).toEqual(['A1', 'A2', 'A3']);
    // A clip that starts after them fits the first row.
    short = insertClip(short, {
      media: media('late'),
      sourceIn: 0,
      sourceOut: 5 * S,
      at: 5 * S,
      videoTrackIndex: 'new',
      audioTrackIndex: 'free',
    }).short;
    expect(tracksOfKind(short, 'audio')).toHaveLength(3);
    expect(tracksOfKind(short, 'audio')[0]!.track.items).toHaveLength(2);
    expect(tracksOfKind(short, 'video')).toHaveLength(6);
  });

  it('can leave the picture out and put only the sound on a new row', () => {
    const { short } = twoClips();
    const r = insertClip(short, {
      media: media('m3'),
      sourceIn: 0,
      sourceOut: 5 * S,
      at: 0,
      videoTrackIndex: 'none',
      audioTrackIndex: 'new',
    });
    expect(r.ids).toHaveLength(1);
    expect(tracksOfKind(r.short, 'video')).toHaveLength(2);
    expect(tracksOfKind(r.short, 'audio').map((x) => x.track.name)).toEqual(['A1', 'A2', 'A3']);
    expect(tracksOfKind(r.short, 'audio')[2]!.track.items).toHaveLength(1);
  });

  it('overwrite mode trims what is underneath', () => {
    const { short } = twoClips();
    const r = insertClip(short, { media: media('m3'), sourceIn: 0, sourceOut: 4 * S, at: 8 * S });
    const items = v1(r.short).items;
    expect(items.map((i) => [i.start / S, itemEnd(i) / S])).toEqual([
      [0, 8],
      [8, 12],
      [12, 20],
    ]);
    // The second clip's source start moved forward by the 2 s that were overwritten.
    expect(items[2]!.type === 'video' && items[2]!.sourceIn).toBe(2 * S);
  });

  it('insert mode pushes later clips right and splits a clip under the insert point', () => {
    const { short } = twoClips();
    const r = insertClip(short, { media: media('m3'), sourceIn: 0, sourceOut: 4 * S, at: 5 * S, mode: 'insert' });
    expect(v1(r.short).items.map((i) => [i.start / S, itemEnd(i) / S])).toEqual([
      [0, 5],
      [5, 9],
      [9, 14],
      [14, 24],
    ]);
    // Audio stays in sync.
    expect(a1(r.short).items.map((i) => [i.start / S, itemEnd(i) / S])).toEqual(
      v1(r.short).items.map((i) => [i.start / S, itemEnd(i) / S]),
    );
  });
});

describe('clearRange', () => {
  it('splits an item spanning the range', () => {
    const { short } = twoClips();
    const t = clearRange(v1(short), 2 * S, 4 * S);
    expect(t.items.map((i) => [i.start / S, itemEnd(i) / S])).toEqual([
      [0, 2],
      [4, 10],
      [10, 20],
    ]);
    expect(t.items[1]!.type === 'video' && t.items[1]!.sourceIn).toBe(104 * S);
  });
});

describe('addTrackOfKind', () => {
  it('adds a video row on top and a sound row at the end, and a clip can move onto it', () => {
    const { short, a } = twoClips();
    const withVideo = addTrackOfKind(short, 'video');
    const video = tracksOfKind(withVideo, 'video');
    expect(video.map((v) => v.track.name)).toEqual(['V1', 'V2', 'V3']);
    expect(video[2]!.track.items).toHaveLength(0);
    const withSound = addTrackOfKind(short, 'audio');
    expect(tracksOfKind(withSound, 'audio').map((x) => x.track.name)).toEqual(['A1', 'A2', 'A3']);
    // The new top row takes the clip when it is moved up past the old top row.
    const moved = moveItems(withVideo, [a[0]!], 0, { video: 2, audio: 0 });
    expect(findItem(moved, a[0]!)!.track.name).toBe('V3');
  });
});

describe('moveItems', () => {
  it('moves linked items together and overwrites at the destination', () => {
    const { short, a } = twoClips();
    const moved = moveItems(short, expandLinked(short, [a[0]!]), 15 * S);
    expect(v1(moved).items.map((i) => [i.start / S, itemEnd(i) / S])).toEqual([
      [10, 15],
      [15, 25],
    ]);
    expect(a1(moved).items.map((i) => [i.start / S, itemEnd(i) / S])).toEqual([
      [10, 15],
      [15, 25],
    ]);
  });

  it('never moves before zero', () => {
    const { short, b } = twoClips();
    const moved = moveItems(short, b, -50 * S);
    expect(findItem(moved, b[0]!)!.item.start).toBe(0);
  });

  it('changes lanes within the same kind only', () => {
    const { short, a } = twoClips();
    const moved = moveItems(short, a, 0, { video: 1, audio: 0 });
    expect(findItem(moved, a[0]!)!.track.name).toBe('V2');
    expect(findItem(moved, a[1]!)!.track.name).toBe('A1');
  });

  it('skips items on locked tracks', () => {
    const { short, a } = twoClips();
    const locked = { ...short, tracks: short.tracks.map((t) => (t.name === 'V1' ? { ...t, locked: true } : t)) };
    const moved = moveItems(locked, a, 30 * S);
    expect(findItem(moved, a[0]!)!.item.start).toBe(0);
    expect(findItem(moved, a[1]!)!.item.start).toBe(30 * S);
  });
});

describe('trimItem', () => {
  it('trims both linked items and adjusts sourceIn on the start edge', () => {
    const { short, b } = twoClips();
    const r = trimItem(short, b[0]!, 'start', 3 * S, lookup([media('m1'), media('m2')]));
    expect(r.applied).toBe(3 * S);
    for (const id of b) {
      const it = findItem(r.short, id)!.item;
      expect([it.start, it.duration]).toEqual([13 * S, 7 * S]);
      expect(it.type !== 'text' && it.sourceIn).toBe(3 * S);
    }
  });

  it('stops at the neighbouring clip and at the source start', () => {
    const { short, b } = twoClips();
    // m2 clip starts at source 0, so extending its start left is impossible.
    expect(trimItem(short, b[0]!, 'start', -5 * S, lookup([])).applied).toBe(0);
    // First clip can't grow past the second.
    const { a } = twoClips();
    const first = twoClips();
    expect(trimItem(first.short, first.a[0]!, 'end', 5 * S, lookup([])).applied).toBe(0);
    expect(a).toHaveLength(2);
  });

  it('stops at the end of the source media', () => {
    let short = createShort();
    const m = media('short', 12);
    const r = insertClip(short, { media: m, sourceIn: 0, sourceOut: 10 * S, at: 0 });
    short = r.short;
    expect(trimItem(short, r.ids[0]!, 'end', 5 * S, lookup([m])).applied).toBe(2 * S);
  });

  it('keeps a minimum duration', () => {
    const { short, a } = twoClips();
    const r = trimItem(short, a[0]!, 'end', -20 * S, lookup([]), { minDuration: S / 30 });
    expect(findItem(r.short, a[0]!)!.item.duration).toBe(Math.ceil(S / 30));
  });
});

describe('splitAt', () => {
  it('splits all tracks and keeps the right halves linked to each other', () => {
    const { short } = twoClips();
    const r = splitAt(short, 4 * S);
    expect(r.rightIds).toHaveLength(2);
    const [rv, ra] = r.rightIds.map((id) => findItem(r.short, id)!.item);
    expect(rv!.linkGroupId).toBe(ra!.linkGroupId);
    expect(rv!.type === 'video' && rv!.sourceIn).toBe(104 * S);
    expect(v1(r.short).items).toHaveLength(3);
  });

  it('only splits the given items', () => {
    const { short, a } = twoClips();
    const r = splitAt(short, 4 * S, [a[0]!]);
    expect(v1(r.short).items).toHaveLength(3);
    expect(a1(r.short).items).toHaveLength(2);
  });
});

describe('delete', () => {
  it('ripple delete closes the gap on all tracks', () => {
    const { short, a, b } = twoClips();
    const r = rippleDelete(short, a);
    expect(findItem(r, b[0]!)!.item.start).toBe(0);
    expect(findItem(r, b[1]!)!.item.start).toBe(0);
  });

  it('plain delete leaves the gap, close gaps removes it', () => {
    const { short, a, b } = twoClips();
    const r = removeItems(short, a);
    expect(findItem(r, b[0]!)!.item.start).toBe(10 * S);
    expect(findItem(closeGaps(r), b[0]!)!.item.start).toBe(0);
  });
});

describe('links', () => {
  it('unlink and relink', () => {
    const { short, a } = twoClips();
    const un = unlinkItems(short, [a[0]!]);
    expect(expandLinked(un, [a[0]!]).size).toBe(1);
    const re = linkItems(un, a);
    expect(expandLinked(re, [a[0]!]).size).toBe(2);
  });
});

describe('clipboard', () => {
  it('pastes with fresh ids, relative timing and new link groups', () => {
    const { short, a } = twoClips();
    const data = copyItems(short, a)!;
    const r = pasteItems(short, data, 30 * S);
    expect(r.ids).toHaveLength(2);
    const pasted = r.ids.map((id) => findItem(r.short, id)!.item);
    expect(pasted.every((p) => p.start === 30 * S)).toBe(true);
    expect(pasted[0]!.linkGroupId).toBe(pasted[1]!.linkGroupId);
    expect(pasted[0]!.linkGroupId).not.toBe(findItem(short, a[0]!)!.item.linkGroupId);
  });
});

describe('snapping', () => {
  it('finds the nearest edge within the threshold', () => {
    const { short, a } = twoClips();
    const targets = snapTargets(short, { playhead: 13 * S, exclude: new Set(a) });
    const hit = snapDelta([12.9 * S, 22.9 * S], targets, 0.2 * S);
    expect(hit?.target.kind).toBe('playhead');
    expect(Math.round(hit!.delta)).toBe(0.1 * S);
    expect(snapDelta([5 * S], targets, 0.2 * S)).toBeNull();
  });
});

describe('evaluation', () => {
  it('maps timeline time to source time and lists audio', () => {
    const { short } = twoClips();
    const vis = activeVisuals(short, 12 * S);
    expect(vis).toHaveLength(1);
    expect(vis[0]!.sourceTime).toBe(2 * S);
    expect(audioSegments(short, 9 * S, 11 * S)).toHaveLength(2);
  });

  it('skips hidden video tracks and muted audio tracks', () => {
    const { short } = twoClips();
    const hidden = { ...short, tracks: short.tracks.map((t) => ({ ...t, hidden: t.kind === 'video', muted: t.kind === 'audio' })) };
    expect(activeVisuals(hidden, 1 * S)).toHaveLength(0);
    expect(audioSegments(hidden, 0, 20 * S)).toHaveLength(0);
  });
});

describe('the short’s start and end anchors', () => {
  it('trimShortEnd cuts the short off, shortening the clip that crosses it and dropping later ones', () => {
    const { short } = twoClips();
    const cut = trimShortEnd(short, 14 * S);
    expect(shortDuration(cut)).toBe(14 * S);
    expect(v1(cut).items.map((i) => [i.start, i.duration])).toEqual([
      [0, 10 * S],
      [10 * S, 4 * S],
    ]);
    expect(a1(cut).items.map((i) => itemEnd(i))).toEqual([10 * S, 14 * S]);
    const early = trimShortEnd(short, 6 * S);
    expect(v1(early).items).toHaveLength(1);
    expect(shortDuration(early)).toBe(6 * S);
    expect(trimShortEnd(short, 30 * S)).toBe(short);
  });

  it('trimShortEnd drops a transition whose clip went', () => {
    let { short } = twoClips();
    short = {
      ...short,
      tracks: short.tracks.map((t) =>
        t === v1(short)
          ? {
              ...t,
              transitions: [
                {
                  id: 't',
                  type: 'cross-dissolve',
                  fromId: t.items[0]!.id,
                  toId: t.items[1]!.id,
                  duration: S,
                  alignment: 'center' as const,
                  params: {},
                },
              ],
            }
          : t,
      ),
    };
    expect(v1(trimShortEnd(short, 14 * S)).transitions).toHaveLength(1);
    expect(v1(trimShortEnd(short, 6 * S)).transitions).toHaveLength(0);
  });

  it('trimShortStart drops the beginning and moves the rest back to 0, keeping the same pictures', () => {
    const { short } = twoClips();
    const cut = trimShortStart(short, 4 * S);
    expect(shortDuration(cut)).toBe(16 * S);
    const [first, second] = v1(cut).items as Array<{ start: number; duration: number; sourceIn: number }>;
    expect(first).toMatchObject({ start: 0, duration: 6 * S, sourceIn: 104 * S });
    expect(second).toMatchObject({ start: 6 * S, duration: 10 * S, sourceIn: 0 });
    // Picture and sound stay together.
    expect(a1(cut).items.map((i) => [i.start, i.duration])).toEqual(v1(cut).items.map((i) => [i.start, i.duration]));
    const past = trimShortStart(short, 12 * S);
    expect(v1(past).items).toHaveLength(1);
    expect(shortDuration(past)).toBe(8 * S);
    expect(trimShortStart(short, 0)).toBe(short);
  });

  it('moves markers with the start and drops the ones that were cut off', () => {
    const { short } = twoClips();
    const marked = {
      ...short,
      markers: [
        { id: 'a', time: 2 * S, name: '', color: '#fff' },
        { id: 'b', time: 8 * S, name: '', color: '#fff' },
      ],
    };
    expect(trimShortStart(marked, 4 * S).markers).toEqual([{ id: 'b', time: 4 * S, name: '', color: '#fff' }]);
    expect(trimShortEnd(marked, 5 * S).markers.map((m) => m.id)).toEqual(['a']);
  });
});

describe('the anchors as a range (nothing is deleted)', () => {
  it('moving them only sets a range; the clips stay as they were', () => {
    const { short } = twoClips();
    const total = shortDuration(short);
    expect(shortRange(short)).toEqual({ start: 0, end: total });
    expect(hasRange(short)).toBe(false);
    const ranged = withRange(short, 3 * S, 14 * S);
    expect(ranged.tracks).toEqual(short.tracks);
    expect(shortDuration(ranged)).toBe(total);
    expect(shortRange(ranged)).toEqual({ start: 3 * S, end: 14 * S });
    expect(hasRange(ranged)).toBe(true);
    // Moving them back out restores everything, and the range is gone.
    const back = withRange(ranged, 0, total);
    expect(back.range).toBeUndefined();
    expect(hasRange(back)).toBe(false);
  });

  it('an export of the selected region is the short cut at the anchors; the whole timeline is the short itself', () => {
    const { short } = twoClips();
    const ranged = withRange(short, 3 * S, 14 * S);
    const cut = cropToRange(ranged);
    expect(shortDuration(cut)).toBe(11 * S);
    expect(cut.range).toBeUndefined();
    expect(shortDuration(ranged)).toBe(shortDuration(short));
  });

  it('keeps the range inside the short', () => {
    const { short } = twoClips();
    const odd = withRange(short, -5, 999 * S);
    expect(odd.range).toBeUndefined();
    const tight = withRange(short, 5 * S, 5 * S);
    expect(shortRange(tight).end).toBeGreaterThan(shortRange(tight).start);
  });
});

describe('shorts inside shorts', () => {
  const clip = (start: number, duration: number) => newVideoItem({ mediaId: 'm', start, duration, sourceIn: 0 });
  const base = (): Short => {
    const s = createShort('Base');
    return { ...s, tracks: [createTrack('video', 'V1'), createTrack('audio', 'A1')] };
  };

  it('freshTracks gives every row, clip and transition a new id and keeps transitions joined to their clips', () => {
    const a = clip(0, 1e6);
    const b = clip(1e6, 1e6);
    const track = {
      ...createTrack('video', 'V1'),
      items: [a, b],
      transitions: [{ id: 't', type: 'fade', fromId: a.id, toId: b.id, duration: 1e5, alignment: 'center' as const, params: {} }],
    };
    const [copy] = freshTracks([track]);
    expect(copy!.id).not.toBe(track.id);
    expect(copy!.items.map((i) => i.id)).not.toContain(a.id);
    expect(copy!.transitions).toHaveLength(1);
    expect(copy!.transitions[0]!.fromId).toBe(copy!.items[0]!.id);
    expect(copy!.transitions[0]!.toId).toBe(copy!.items[1]!.id);
  });

  it('placeShort puts the clips on free rows from the given time and leaves what is there alone', () => {
    const target = base();
    const existing = clip(0, 2e6);
    target.tracks[0] = { ...target.tracks[0]!, items: [existing] };
    const source = base();
    source.tracks[0] = { ...source.tracks[0]!, items: [clip(0, 1e6)] };
    const { short, ids } = placeShort(target, source, 5e5);
    // The first row is busy at 0.5 s, so the clip goes on a new row on top; the old clip is untouched.
    expect(short.tracks.filter((t) => t.kind === 'video')).toHaveLength(2);
    expect(short.tracks[0]!.items).toEqual([existing]);
    expect(ids).toHaveLength(1);
    const placed = short.tracks.flatMap((t) => t.items).find((i) => i.id === ids[0])!;
    expect(placed.start).toBe(5e5);
  });

  it('placeShort uses a free row when there is one, and a row of a kind the target lacks is added', () => {
    const target = { ...base(), tracks: [createTrack('video', 'V1')] };
    const source = base();
    source.tracks[0] = { ...source.tracks[0]!, items: [clip(0, 1e6)] };
    source.tracks[1] = { ...source.tracks[1]!, items: [{ ...newAudioItem({ mediaId: 'm', start: 0, duration: 1e6, sourceIn: 0 }) }] };
    const { short } = placeShort(target, source, 0);
    expect(short.tracks.map((t) => t.kind)).toEqual(['video', 'audio']);
    expect(short.tracks[0]!.items).toHaveLength(1);
    expect(short.tracks[1]!.items).toHaveLength(1);
  });
});

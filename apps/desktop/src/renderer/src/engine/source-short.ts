import { createShort, insertClip, mapItems, secondsToMicros, type MediaAsset, type Short } from '@clipper/core';
import type { MediaRuntime } from '../state/editor';
import type { MediaResolver, ResolvedMedia } from './timeline-player';

const cache = new WeakMap<MediaAsset, Short>();

/** Still images show for this long in Source mode and when added to a short. */
export const STILL_DURATION = secondsToMicros(5);

/** A one-clip short that plays a source file as-is, for Source mode. */
export function sourceShort(media: MediaAsset): Short {
  const hit = cache.get(media);
  if (hit) return hit;
  const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);
  const visual = media.hasVideo || media.kind === 'image';
  const width = visual && media.width ? media.width : 1920;
  const height = visual && media.height ? media.height : 1080;
  // Big sources preview at up to 1920 on the long side; the canvas only sets the aspect.
  const scale = Math.min(1, 1920 / Math.max(width, height));
  const base = createShort('Source', {
    width: even(width * scale),
    height: even(height * scale),
    fps: media.fps ?? { num: 30, den: 1 },
    background: '#000000',
  });
  const length = media.kind === 'image' ? STILL_DURATION : media.durationMicros;
  const { short } = insertClip(base, { media, sourceIn: 0, sourceOut: Math.max(1, length), at: 0 });
  const fitted = mapItems(short, (item) => (item.type === 'video' ? { ...item, fit: 'fit' } : item));
  cache.set(media, fitted);
  return fitted;
}

/** What each media item decodes from. `preview` uses the seek-friendly copy for pictures when there is one. */
export function resolveMedia(rt: MediaRuntime | undefined, preview = true): ResolvedMedia | null {
  const s = rt?.summary;
  if (!s || rt.status !== 'ready') return null;
  const base = {
    durationMicros: s.kind === 'image' || s.durationSec === null ? Infinity : Math.round(s.durationSec * 1e6),
    peaks: s.peaks ? { url: s.peaks.url, perSecond: s.peaksPerSecond } : null,
    denoised: denoisedUrls(rt),
  };
  if (s.kind === 'image') return { ...base, kind: 'image', videoUrl: s.playable.url, audioUrl: null };
  return {
    ...base,
    kind: s.hasVideo ? 'video' : 'audio',
    videoUrl: s.hasVideo ? ((preview ? s.seek?.url : null) ?? s.playable.url) : null,
    audioUrl: s.hasAudio ? s.playable.url : null,
  };
}

function denoisedUrls(rt: MediaRuntime): ResolvedMedia['denoised'] {
  const out: ResolvedMedia['denoised'] = {};
  for (const level of ['light', 'strong'] as const) {
    const url = rt.denoised?.[level]?.url;
    if (url) out[level] = url;
  }
  return out;
}

let lastKey = '';
let lastResolver: MediaResolver = () => null;

/** A resolver that only changes identity when some media's decodable files change. */
export function stableResolver(media: Record<string, MediaRuntime>): MediaResolver {
  const table = new Map<string, ResolvedMedia>();
  const parts: string[] = [];
  for (const [id, rt] of Object.entries(media)) {
    const r = resolveMedia(rt);
    if (!r) continue;
    table.set(id, r);
    parts.push(
      `${id}=${r.kind}|${r.videoUrl ?? ''}|${r.audioUrl ?? ''}|${r.peaks?.url ?? ''}|${r.denoised?.light ?? ''}|${r.denoised?.strong ?? ''}`,
    );
  }
  const key = parts.sort().join(';');
  if (key !== lastKey) {
    lastKey = key;
    lastResolver = (id) => table.get(id) ?? null;
  }
  return lastResolver;
}

/** Export always decodes the full-quality file, never the seek-friendly preview copy. */
export function exportResolver(media: Record<string, MediaRuntime>): MediaResolver {
  return (id) => resolveMedia(media[id], false);
}

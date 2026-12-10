import {
  instantiateTemplate,
  isMediaSlot,
  isMediaValue,
  mainSlotOf,
  shortDuration,
  slotDefaults,
  visualsAt,
  type MediaInfo,
  type MediaLookup,
  type Short,
  type SlotValues,
  type Template,
} from '@clipper/core';
import { ShortRenderer, type FrameSource } from '../../engine/short-renderer';
import { loadFontsFor } from '../../fonts';
import { previewPhoto } from './preview-photos';

/**
 * Pictures of templates without any real media (gallery thumbnails and the preview in the fill
 * form). Media slots get stand-in pictures, everything else is the template's own content or what
 * has been typed, drawn by the same renderer as the editor so it looks like the result.
 */

const PREVIEW_PREFIX = 'preview:';
/** Stand-in clips are this long, so templates that follow their media get a believable length. */
const PREVIEW_MEDIA_MICROS = 30_000_000;
const LOOP_MAX_MICROS = 8_000_000;

const slotOfPreview = (mediaId: string): string => mediaId.slice(PREVIEW_PREFIX.length);

function lookupFor(template: Template): MediaLookup {
  return (id) => {
    if (!id.startsWith(PREVIEW_PREFIX)) return undefined;
    const slot = template.slots.find((s) => s.id === slotOfPreview(id));
    const accept = slot && isMediaSlot(slot) ? slot.accept : 'video';
    const kind: MediaInfo['kind'] = accept === 'audio' ? 'audio' : accept === 'image' ? 'image' : 'video';
    const square = kind === 'image';
    return {
      id,
      kind,
      durationMicros: kind === 'image' ? 0 : PREVIEW_MEDIA_MICROS,
      width: kind === 'audio' ? 0 : square ? 1200 : 1920,
      height: kind === 'audio' ? 0 : square ? 1200 : 1080,
    };
  };
}

/**
 * The template filled with stand-in media. `values` are what the user has typed (defaults for
 * the rest). Optional media slots stay empty unless `fillOptional` (the gallery shows everything).
 */
export function previewShort(template: Template, values: SlotValues = {}, fillOptional = true): Short {
  const merged: SlotValues = { ...slotDefaults(template), ...values };
  for (const slot of template.slots) {
    if (!isMediaSlot(slot)) continue;
    // A picked file, a required slot, an audio slot (it sets the length) or the gallery view gets a stand-in.
    if (isMediaValue(merged[slot.id]) || fillOptional || !slot.optional || slot.accept === 'audio') {
      merged[slot.id] = { mediaId: `${PREVIEW_PREFIX}${slot.id}`, sourceIn: 0 };
    } else {
      delete merged[slot.id];
    }
  }
  return instantiateTemplate(template, merged, { media: lookupFor(template) });
}

// -------------------------------------------------------------------------------------------
// Stand-in pictures
// -------------------------------------------------------------------------------------------

const pictures = new Map<string, Promise<ImageBitmap>>();

const PALETTES: Array<[string, string, string]> = [
  ['#2a3f7a', '#6d5bd0', '#f0a35e'],
  ['#14594a', '#2fa58a', '#e8d27a'],
  ['#6a2745', '#c2527a', '#f4b183'],
  ['#273b52', '#4a86b8', '#cfe3f2'],
];

function stand(width: number, height: number, variant: number): Promise<ImageBitmap> {
  const key = `${width}x${height}:${variant}`;
  let hit = pictures.get(key);
  if (!hit) {
    const c = new OffscreenCanvas(width, height);
    const g = c.getContext('2d')!;
    const [a, b, accent] = PALETTES[variant % PALETTES.length]!;
    const sky = g.createLinearGradient(0, 0, width, height);
    sky.addColorStop(0, a);
    sky.addColorStop(1, b);
    g.fillStyle = sky;
    g.fillRect(0, 0, width, height);
    // A soft sun and two hills: enough to see how a crop or an effect treats a picture.
    g.fillStyle = `${accent}cc`;
    g.beginPath();
    g.arc(width * 0.7, height * 0.3, Math.min(width, height) * 0.14, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.moveTo(0, height);
    g.lineTo(0, height * 0.72);
    g.quadraticCurveTo(width * 0.3, height * 0.52, width * 0.58, height * 0.76);
    g.quadraticCurveTo(width * 0.8, height * 0.62, width, height * 0.74);
    g.lineTo(width, height);
    g.fill();
    // A figure, so a face-cam or a talking-head slot reads as a person.
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.beginPath();
    g.arc(width * 0.34, height * 0.5, Math.min(width, height) * 0.1, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(width * 0.34, height * 0.86, Math.min(width, height) * 0.2, Math.min(width, height) * 0.3, 0, 0, Math.PI * 2);
    g.fill();
    hit = createImageBitmap(c);
    pictures.set(key, hit);
  }
  return hit;
}

/** A photo cut to cover the size of the stand-in media; null when it can't be read. */
async function photo(url: string, width: number, height: number): Promise<ImageBitmap | null> {
  const key = `${url}@${width}x${height}`;
  let hit = pictures.get(key);
  if (!hit) {
    // An <img> and not fetch(): the packaged app loads its files from disk, where fetch is refused.
    const img = new Image();
    img.src = url;
    hit = img.decode().then(() => {
      const c = new OffscreenCanvas(width, height);
      const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      c.getContext('2d')!.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
      return createImageBitmap(c);
    });
    pictures.set(key, hit);
  }
  return hit.catch(() => {
    pictures.delete(key);
    return null;
  });
}

async function picturesFor(short: Short, template: Template): Promise<{ frames: Map<string, ImageBitmap>; complete: boolean }> {
  const out = new Map<string, ImageBitmap>();
  let complete = true;
  const lookup = lookupFor(template);
  let n = 0;
  for (const item of short.tracks.flatMap((t) => t.items)) {
    if (item.type !== 'video' || !item.mediaId.startsWith(PREVIEW_PREFIX)) continue;
    const info = lookup(item.mediaId);
    if (!info || info.kind === 'audio') continue;
    // The video of a preset is its own photo (the light and dark version share it).
    const main = slotOfPreview(item.mediaId) === mainSlotOf(template)?.id;
    const url = main ? previewPhoto(`preset-${template.id.replace(/-(light|dark)$/, '')}`) : null;
    const picture = url ? await photo(url, info.width / 2, info.height / 2) : null;
    if (url && !picture) complete = false;
    out.set(item.id, picture ?? (await stand(info.width / 2, info.height / 2, n++)));
  }
  return { frames: out, complete };
}

// -------------------------------------------------------------------------------------------
// Rendering
// -------------------------------------------------------------------------------------------

export interface PreviewScene {
  short: Short;
  frames: Map<string, ImageBitmap>;
  duration: number;
  /** False when a photo could not be read and a drawn stand-in took its place. */
  complete: boolean;
}

export async function buildScene(template: Template, values?: SlotValues, fillOptional = true): Promise<PreviewScene> {
  const short = previewShort(template, values, fillOptional);
  await loadFontsFor(short);
  return { short, ...(await picturesFor(short, template)), duration: Math.max(1, shortDuration(short)) };
}

const renderers = new Map<string, ShortRenderer>();

function rendererFor(width: number, height: number): ShortRenderer {
  const key = `${width}x${height}`;
  let r = renderers.get(key);
  if (!r) {
    // Keep a handful at most: each owns a GL context.
    if (renderers.size >= 3) {
      const [oldKey, old] = renderers.entries().next().value as [string, ShortRenderer];
      old.dispose(true);
      renderers.delete(oldKey);
    }
    r = new ShortRenderer(new OffscreenCanvas(width, height));
    renderers.set(key, r);
  }
  return r;
}

/** Output size for a canvas shape: 360 px on the long side keeps cards readable and stays cheap. */
export function thumbSize(short: Short, longSide = 360): { width: number; height: number } {
  const { width, height } = short.canvas;
  const scale = longSide / Math.max(width, height);
  return { width: Math.max(2, Math.round((width * scale) / 2) * 2), height: Math.max(2, Math.round((height * scale) / 2) * 2) };
}

/** Draws one moment into a 2D canvas. Synchronous, so the shared GL canvas can't change in between. */
export function drawScene(
  scene: PreviewScene,
  time: number,
  target: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  size = thumbSize(scene.short),
): void {
  const renderer = rendererFor(size.width, size.height);
  const visuals = visualsAt(scene.short, Math.min(Math.max(0, time), scene.duration - 1), { mediaDuration: () => Infinity });
  renderer.render(scene.short, visuals, (id) => (scene.frames.get(id) as FrameSource | undefined) ?? null);
  const canvas = target.canvas;
  if (canvas.width !== size.width) canvas.width = size.width;
  if (canvas.height !== size.height) canvas.height = size.height;
  target.drawImage(renderer.compositor.canvas, 0, 0);
}

/** Frees the GPU textures a scene used. */
export function releaseScene(scene: PreviewScene): void {
  for (const r of renderers.values()) for (const item of scene.short.tracks.flatMap((t) => t.items)) r.forget(item.id);
}

/** Plays a scene on a loop (at most 8 s of it), calling `onFrame` each frame; returns a stop function. */
export function loopScene(scene: PreviewScene, draw: (time: number) => void): () => void {
  const length = Math.min(scene.duration, LOOP_MAX_MICROS);
  const begin = performance.now();
  let raf = 0;
  let stopped = false;
  const tick = (): void => {
    if (stopped) return;
    draw(((performance.now() - begin) * 1000) % length);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}

// Stills: rendered once per template, one at a time.

const stills = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();

/** A picture (object URL) of the template at its chosen moment. */
export function templateStill(template: Template, plain = false): Promise<string> {
  const picture = previewPhoto(`preset-${template.id.replace(/-(light|dark)$/, '')}`) ?? '';
  const key = `${template.id}@${template.version}:${JSON.stringify(template.short).length}${plain ? ':plain' : ''}:${picture}`;
  const hit = stills.get(key);
  if (hit) return hit;
  const made = queue.then(async () => {
    let scene = await buildScene(template, undefined, !plain);
    // A photo that failed to load gets one more go, so the tile doesn't show the stand-in until it is hovered.
    if (!scene.complete) {
      releaseScene(scene);
      scene = await buildScene(template, undefined, !plain);
    }
    const size = thumbSize(scene.short);
    const c = new OffscreenCanvas(size.width, size.height);
    const ctx = c.getContext('2d')!;
    drawScene(scene, template.thumbnailAt, ctx, size);
    releaseScene(scene);
    if (!scene.complete) stills.delete(key);
    return URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.86 }));
  });
  queue = made.catch(() => undefined);
  stills.set(key, made);
  made.catch(() => stills.delete(key));
  return made;
}

/** Releases the pictures made so far (the user's templates change, the pack updates). */
export function disposePreviews(): void {
  for (const r of renderers.values()) r.dispose(true);
  renderers.clear();
}

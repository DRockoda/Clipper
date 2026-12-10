import {
  activeEffects,
  animatedLayer,
  coverUv,
  effectValues,
  layerGeometry,
  resolveMasks,
  resolveStatic,
  transitionDef,
  type VideoItem,
} from '@clipper/core';
import { Compositor, FrameComposer, type LayerTexture, type PreparedLayer } from '@clipper/render';

/**
 * The little pictures on the filter and transition tiles, drawn by the compositor the editor and the export use, so a tile
 * shows what the video will look like. One drawing surface serves every tile.
 */

export const TILE = { width: 256, height: 192 };

export type Picture = ImageBitmap | HTMLVideoElement;

let engine: { composer: FrameComposer; a: LayerTexture; b: LayerTexture } | null = null;

function drawer(): { composer: FrameComposer; a: LayerTexture; b: LayerTexture } {
  if (!engine) {
    const compositor = new Compositor(new OffscreenCanvas(TILE.width, TILE.height));
    engine = { composer: new FrameComposer(compositor), a: compositor.createTexture(), b: compositor.createTexture() };
  }
  return engine;
}

function layer(texture: LayerTexture, picture: Picture, zoom: number, effects: PreparedLayer['effects'], time: number): PreparedLayer {
  const video = picture instanceof HTMLVideoElement;
  const width = video ? picture.videoWidth : picture.width;
  const height = video ? picture.videoHeight : picture.height;
  drawer().composer.c.upload(texture, picture, width, height, 0, !video);
  const cover = coverUv(TILE, { width, height });
  // A still is moved in slowly while it plays, so it reads as footage; a running video needs no help.
  if (video) zoom = 1;
  const crop = {
    x: cover.x + (cover.width * (1 - 1 / zoom)) / 2,
    y: cover.y + (cover.height * (1 - 1 / zoom)) / 2,
    width: cover.width / zoom,
    height: cover.height / zoom,
  };
  return {
    texture,
    crop,
    cx: TILE.width / 2,
    cy: TILE.height / 2,
    width: TILE.width,
    height: TILE.height,
    rotation: 0,
    flipH: false,
    flipV: false,
    opacity: 1,
    blurFill: false,
    effects,
    time,
    duration: 3,
  };
}

const lookEffect = (look: string): PreparedLayer['effects'] => [{ type: 'filter', values: { preset: look, intensity: 1 } }];

function show(target: CanvasRenderingContext2D): void {
  target.drawImage(drawer().composer.c.canvas, 0, 0, target.canvas.width, target.canvas.height);
}

const BLACK: [number, number, number, number] = [0, 0, 0, 1];

/**
 * A filter on a picture. With `reveal` under 1 the filtered picture is wiped over the untouched one, so the two can be
 * compared: 0 is all original, 1 all filtered.
 */
export function drawFilter(
  target: CanvasRenderingContext2D,
  picture: Picture,
  look: string | null,
  { reveal = 1, zoom = 1, time = 0 }: { reveal?: number; zoom?: number; time?: number } = {},
): void {
  const d = drawer();
  const effects = look ? lookEffect(look) : [];
  if (!look || reveal >= 1) {
    d.composer.compose([{ layer: layer(d.a, picture, zoom, effects, time) }], BLACK);
  } else if (reveal <= 0) {
    d.composer.compose([{ layer: layer(d.a, picture, zoom, [], time) }], BLACK);
  } else {
    d.composer.compose(
      [
        {
          layer: layer(d.a, picture, zoom, [], time),
          next: layer(d.b, picture, zoom, effects, time),
          transition: { type: 'wipe', values: resolveStatic(transitionDef('wipe')!.params, {}), progress: reveal },
        },
      ],
      BLACK,
    );
  }
  show(target);
}

/** One moment of a transition from picture `a` to picture `b`: progress 0 is all `a`, 1 all `b`. */
export function drawTransition(
  target: CanvasRenderingContext2D,
  a: Picture,
  b: Picture,
  type: string,
  progress: number,
  { zoom = 1, time = 0 }: { zoom?: number; time?: number } = {},
): void {
  const d = drawer();
  const def = transitionDef(type);
  if (!def || progress <= 0 || progress >= 1) {
    d.composer.compose([{ layer: layer(d.a, progress >= 1 ? b : a, zoom, [], time) }], BLACK);
  } else {
    d.composer.compose(
      [
        {
          layer: layer(d.a, a, zoom, [], time),
          next: layer(d.b, b, zoom, [], time),
          transition: { type, values: resolveStatic(def.params, {}), progress },
        },
      ],
      BLACK,
    );
  }
  show(target);
}

/**
 * A clip's effects on a picture, `local` seconds into the clip: motion and fades move and fade it, the rest is drawn by the
 * effect shaders, exactly as on the timeline.
 */
export function drawStack(target: CanvasRenderingContext2D, picture: Picture, item: VideoItem, local: number): void {
  const d = drawer();
  const at = Math.round(local * 1e6);
  const base = layer(d.a, picture, 1, [], local);
  // The tile's shape cut out of the picture first, so edges (a vignette, a shake) are the tile's edges.
  const { x, y } = base.crop;
  const framed = { ...item, crop: { left: x, right: x, top: y, bottom: y } };
  const anim = animatedLayer(framed, at, TILE);
  const source = { width: d.a.width, height: d.a.height };
  const placed = layerGeometry(TILE, source, { transform: anim.transform, crop: anim.crop, fit: 'fill' });
  const cos = Math.cos(placed.rotation);
  const sin = Math.sin(placed.rotation);
  const sx = anim.shift.x * placed.width;
  const sy = anim.shift.y * placed.height;
  const effects = activeEffects(framed)
    .filter(({ def }) => def.kind === 'pixel')
    .map(({ effect, def }) => ({
      type: effect.type,
      values: effectValues(effect, framed, at),
      scope: effect.scope,
      post: def.stage === 'post-mask',
    }));
  d.composer.compose(
    [
      {
        layer: {
          ...base,
          crop: placed.crop,
          cx: placed.cx + sx * cos - sy * sin,
          cy: placed.cy + sx * sin + sy * cos,
          width: placed.width,
          height: placed.height,
          rotation: placed.rotation,
          flipH: placed.flipH,
          flipV: placed.flipV,
          opacity: placed.opacity,
          effects,
          masks: framed.masks.length ? resolveMasks(framed, at, placed.width / Math.max(1, placed.height)) : undefined,
          duration: framed.duration / 1e6,
        },
      },
    ],
    BLACK,
  );
  show(target);
}

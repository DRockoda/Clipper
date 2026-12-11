import {
  animatedLayer,
  layerCorners,
  layerGeometry,
  type LayerGeometry,
  type Micros,
  type Short,
  type TextItem,
  type VisualItem,
} from '@clipper/core';
import { cardFrameKey, rasterizeCard, rasterizeStyledText } from '@clipper/render';

/** Where a clip is drawn on the canvas: used by the selection box, snapping and alignment. */

interface Size {
  width: number;
  height: number;
}

// Sizes at scale 1 on a 1080-wide frame, measured once (at half size) per look.
const MEASURE_PX = 0.5;
const sizes = new Map<string, Size>();

/** Forget what was measured (fonts that arrived later change the sizes). */
export function clearMeasured(): void {
  sizes.clear();
}

function measured(key: string, measure: () => Size): Size {
  let size = sizes.get(key);
  if (!size) {
    const r = measure();
    size = { width: r.width / MEASURE_PX, height: r.height / MEASURE_PX };
    if (sizes.size > 200) sizes.clear();
    sizes.set(key, size);
  }
  return size;
}

/** The size of a text, card or shape on a 1080-wide frame at scale 1. */
function textSize(item: TextItem): Size {
  const card = item.card;
  if (card) {
    const duration = item.duration / 1e6;
    // Measured as it ends, when everything in it has appeared.
    return measured(
      `card|${cardFrameKey(card, duration, duration)}`,
      () => rasterizeCard({ card, pxScale: MEASURE_PX, time: duration, duration }).face,
    );
  }
  return measured(`text|${item.content}|${JSON.stringify(item.style)}`, () =>
    rasterizeStyledText({ content: item.content, style: item.style, pxScale: MEASURE_PX }),
  );
}

/**
 * The rectangle a clip is drawn in at item-local time `local`, keyframes and motion effects applied, in the pixels of a
 * `box` standing for the whole canvas. `source` is the size of a video clip's picture.
 */
export function itemGeometry(item: VisualItem, local: Micros, box: Size, canvas: Short['canvas'], source: Size): LayerGeometry {
  const anim = animatedLayer(item, local, canvas);
  let g: LayerGeometry;
  if (item.type === 'video' && item.layout) {
    // A layout clip is a canvas-sized picture; its windows have their own handles (LayoutWindows).
    g = layerGeometry(box, box, { transform: anim.transform, crop: anim.crop, fit: 'fill' });
  } else if (item.type === 'video') {
    g = layerGeometry(box, source, { transform: anim.transform, crop: anim.crop, fit: item.fit });
  } else {
    const k = (box.width / 1080) * anim.transform.scale;
    const size = textSize(item);
    g = layerGeometry(
      box,
      { width: 1, height: 1 },
      { transform: anim.transform, crop: { left: 0, top: 0, right: 0, bottom: 0 }, fit: 'fit' },
    );
    g = { ...g, width: size.width * k, height: size.height * k };
  }
  if (anim.shift.x || anim.shift.y) {
    const sx = anim.shift.x * g.width;
    const sy = anim.shift.y * g.height;
    const cos = Math.cos(g.rotation);
    const sin = Math.sin(g.rotation);
    g = { ...g, cx: g.cx + sx * cos - sy * sin, cy: g.cy + sx * sin + sy * cos };
  }
  return g;
}

export type Align = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';

/** How far (in canvas pixels) a clip has to move to sit against that side, or in the middle, of the canvas. */
export function alignDelta(g: LayerGeometry, canvas: Size, to: Align): { x: number; y: number } {
  const corners = layerCorners(g);
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const x =
    to === 'left' ? -Math.min(...xs) : to === 'right' ? canvas.width - Math.max(...xs) : to === 'centre' ? canvas.width / 2 - g.cx : 0;
  const y =
    to === 'top' ? -Math.min(...ys) : to === 'bottom' ? canvas.height - Math.max(...ys) : to === 'middle' ? canvas.height / 2 - g.cy : 0;
  return { x, y };
}

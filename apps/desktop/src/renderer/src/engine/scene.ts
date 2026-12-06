import { containRect, coverCrop, FULL_UV, type Rect } from '@clipper/render';

/**
 * The Stage 0 test composition: the first source fills the frame (blurred background + fitted
 * video), up to two more sources sit on top as picture-in-picture insets, plus a text overlay.
 * It exercises everything the real editor's preview needs: several decoded layers, a blur pass,
 * rounded/bordered insets and text.
 */

export interface SceneSource {
  width: number;
  height: number;
}

export interface SceneOp {
  layer: number;
  kind: 'blur' | 'image';
  dst: Rect;
  crop: Rect;
  cornerRadius?: number;
  borderWidth?: number;
}

export function layoutTestScene(width: number, height: number, sources: SceneSource[]): SceneOp[] {
  const ops: SceneOp[] = [];
  const full: Rect = { x: 0, y: 0, width, height };
  const s0 = sources[0];
  if (s0) {
    const fitted = containRect(s0.width, s0.height, full);
    // Only add the blurred fill when the fitted video leaves empty bands.
    if (fitted.width < width - 1 || fitted.height < height - 1) {
      ops.push({ layer: 0, kind: 'blur', dst: full, crop: coverCrop(s0.width, s0.height, width, height) });
    }
    ops.push({ layer: 0, kind: 'image', dst: fitted, crop: FULL_UV });
  }
  const insetWidth = width * 0.4;
  const margin = width * 0.05;
  const radius = width * 0.03;
  const border = Math.max(2, width * 0.005);
  const s1 = sources[1];
  if (s1) {
    const h = insetWidth * (s1.height / s1.width);
    ops.push({
      layer: 1,
      kind: 'image',
      dst: { x: width - insetWidth - margin, y: height * 0.12, width: insetWidth, height: h },
      crop: FULL_UV,
      cornerRadius: radius,
      borderWidth: border,
    });
  }
  const s2 = sources[2];
  if (s2) {
    const h = insetWidth * (s2.height / s2.width);
    ops.push({
      layer: 2,
      kind: 'image',
      dst: { x: margin, y: height - h - height * 0.14, width: insetWidth, height: h },
      crop: FULL_UV,
      cornerRadius: radius,
      borderWidth: border,
    });
  }
  return ops;
}

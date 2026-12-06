/**
 * Text rasterizer: draws styled text into an OffscreenCanvas that the compositor uploads as a
 * texture. Stage 0 covers the basics (font, fill, stroke, shadow, background box); animations and
 * per-word styling arrive in Stage 1.
 */

export interface TextStyle {
  /** CSS font shorthand, e.g. `800 72px "Segoe UI"`. */
  font: string;
  color: string;
  lineHeight?: number;
  maxWidth?: number;
  align?: 'left' | 'center' | 'right';
  strokeColor?: string;
  strokeWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetY?: number;
  background?: { color: string; padding: number; radius: number };
}

export interface RasterizedText {
  canvas: OffscreenCanvas;
  width: number;
  height: number;
}

export function rasterizeText(text: string, style: TextStyle): RasterizedText {
  const measure = new OffscreenCanvas(1, 1).getContext('2d')!;
  measure.font = style.font;
  const lines = wrapLines(measure, text, style.maxWidth ?? Infinity);
  const metrics = measure.measureText('Mg');
  const ascent = metrics.actualBoundingBoxAscent || parseFontSize(style.font) * 0.8;
  const descent = metrics.actualBoundingBoxDescent || parseFontSize(style.font) * 0.2;
  const lineHeight = (style.lineHeight ?? 1.15) * parseFontSize(style.font);
  const textWidth = Math.max(1, ...lines.map((l) => measure.measureText(l).width));
  const stroke = style.strokeWidth ?? 0;
  const pad = (style.background?.padding ?? 0) + stroke + (style.shadowBlur ?? 0) + Math.abs(style.shadowOffsetY ?? 0);
  const width = Math.ceil(textWidth + pad * 2);
  const height = Math.ceil(lineHeight * (lines.length - 1) + ascent + descent + pad * 2);

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d')!;
  if (style.background) {
    ctx.fillStyle = style.background.color;
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, style.background.radius);
    ctx.fill();
  }
  ctx.font = style.font;
  ctx.textBaseline = 'alphabetic';
  const align = style.align ?? 'center';
  ctx.textAlign = align;
  const x = align === 'center' ? width / 2 : align === 'right' ? width - pad : pad;
  lines.forEach((line, i) => {
    const y = pad + ascent + i * lineHeight;
    if (stroke > 0 && style.strokeColor) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = stroke * 2;
      ctx.strokeStyle = style.strokeColor;
      ctx.strokeText(line, x, y);
    }
    if (style.shadowColor) {
      ctx.shadowColor = style.shadowColor;
      ctx.shadowBlur = style.shadowBlur ?? 0;
      ctx.shadowOffsetY = style.shadowOffsetY ?? 0;
    }
    ctx.fillStyle = style.color;
    ctx.fillText(line, x, y);
    ctx.shadowColor = 'transparent';
  });
  return { canvas, width, height };
}

function wrapLines(ctx: OffscreenCanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(candidate).width > maxWidth) {
        out.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    out.push(line);
  }
  return out;
}

function parseFontSize(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m?.[1] ? Number(m[1]) : 16;
}

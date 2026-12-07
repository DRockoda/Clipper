import type { TextStyle, UnitIndex, UnitState } from '@clipper/core';

/**
 * Styled text rasterizer (SPEC §6.9): draws a text item into an OffscreenCanvas that the
 * compositor uploads as a layer texture. Handles wrapping, highlighted words, several outlines,
 * shadow, background box, gradient fill, letter spacing, emoji, and per-word / per-character
 * animation states. Sizes in the style refer to a 1080-wide frame and are scaled by `pxScale`.
 */

export interface StyledTextOptions {
  content: string;
  style: TextStyle;
  /** Raster pixels per pixel of a 1080-wide frame. */
  pxScale: number;
  /** Per-character animation state (from textAnimationFrame), or null when settled. */
  perUnit?: ((u: UnitIndex) => UnitState) | null;
}

export interface StyledTextRaster {
  canvas: OffscreenCanvas;
  width: number;
  height: number;
  /** Font size in raster pixels (1 em, for block animation offsets). */
  fontPx: number;
}

/** Fallbacks after the chosen font: colour emoji, then a sans-serif that has every glyph. */
const FALLBACK = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", "Segoe UI", sans-serif';

export function textFont(style: Pick<TextStyle, 'font' | 'weight'> & { italic?: boolean }, px: number): string {
  // A family without an italic face is slanted by the browser, so any font can be italic.
  return `${style.italic ? 'italic ' : ''}${style.weight} ${px.toFixed(2)}px "${style.font.replace(/"/g, '')}", ${FALLBACK}`;
}

interface Word {
  text: string;
  index: number;
  x: number;
  baseline: number;
  width: number;
  /** Index of its first character in the whole text (spaces excluded). */
  firstChar: number;
  chars: string[];
}

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const graphemes = (s: string): string[] => (segmenter ? Array.from(segmenter.segment(s), (g) => g.segment) : Array.from(s));

/** Lays out and draws styled text. */
export function rasterizeStyledText(opts: StyledTextOptions): StyledTextRaster {
  const { style, pxScale } = opts;
  const text = style.uppercase ? opts.content.toUpperCase() : opts.content;
  const fontPx = Math.max(1, style.size * pxScale);
  const measure = new OffscreenCanvas(1, 1).getContext('2d')!;
  const font = textFont(style, fontPx);
  const spacing = `${(style.letterSpacing * fontPx).toFixed(2)}px`;
  measure.font = font;
  measure.letterSpacing = spacing;
  const spaceW = measure.measureText(' ').width;
  const wrap = style.maxWidth * 1080 * pxScale;
  const lineH = style.lineHeight * fontPx;
  const m = measure.measureText('Hg');
  const ascent = m.fontBoundingBoxAscent || fontPx * 0.8;
  const descent = m.fontBoundingBoxDescent || fontPx * 0.2;

  // ---- layout: greedy wrap, word by word
  const lines: Array<{ words: Word[]; width: number }> = [];
  let wordIndex = 0;
  let charIndex = 0;
  for (const paragraph of text.split('\n')) {
    let line: { words: Word[]; width: number } = { words: [], width: 0 };
    for (const w of paragraph.split(/\s+/).filter(Boolean)) {
      const width = measure.measureText(w).width;
      const next = line.words.length ? line.width + spaceW + width : width;
      if (line.words.length && next > wrap) {
        lines.push(line);
        line = { words: [], width: 0 };
      }
      const chars = graphemes(w);
      line.words.push({
        text: w,
        index: wordIndex++,
        x: line.words.length ? line.width + spaceW : 0,
        baseline: 0,
        width,
        firstChar: charIndex,
        chars,
      });
      charIndex += chars.length;
      line.width = line.words.length > 1 ? line.width + spaceW + width : width;
    }
    lines.push(line);
  }
  const blockW = Math.max(1, ...lines.map((l) => l.width));
  const blockH = Math.max(lineH, lines.length * lineH);

  const box = style.box;
  const pad = box ? box.padding * pxScale : 0;
  const strokeTotal = style.strokes.reduce((s, k) => s + k.width, 0) * pxScale;
  const shadowExt = style.shadow ? (style.shadow.blur + Math.max(Math.abs(style.shadow.x), Math.abs(style.shadow.y))) * pxScale : 0;
  const animMargin = opts.perUnit ? fontPx * 0.9 : 0;
  // A slanted letter leans out past the end of the line.
  const slantExt = style.italic ? fontPx * 0.2 : 0;
  const margin = Math.ceil(pad + strokeTotal + shadowExt + animMargin + slantExt + 2);
  const width = Math.min(8192, Math.ceil(blockW + margin * 2));
  const height = Math.min(8192, Math.ceil(blockH + margin * 2));

  lines.forEach((line, i) => {
    const offset = style.align === 'left' ? 0 : style.align === 'right' ? blockW - line.width : (blockW - line.width) / 2;
    const baseline = margin + i * lineH + (lineH - (ascent + descent)) / 2 + ascent;
    for (const w of line.words) {
      w.x += margin + offset;
      w.baseline = baseline;
    }
  });
  const words = lines.flatMap((l) => l.words);
  const totalChars = charIndex;
  const totalWords = wordIndex;

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d')!;

  // ---- background box
  if (box && box.opacity > 0) {
    ctx.save();
    ctx.globalAlpha = box.opacity;
    ctx.fillStyle = box.color;
    ctx.beginPath();
    ctx.roundRect(margin - pad, margin - pad, blockW + pad * 2, blockH + pad * 2, box.radius * pxScale);
    ctx.fill();
    ctx.restore();
  }

  ctx.font = font;
  ctx.letterSpacing = spacing;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const highlighted = new Set(style.highlightWords);
  const fill = textFill(ctx, style, margin, margin, blockW, blockH);

  // ---- highlight boxes behind highlighted words
  if (style.highlight.box) {
    ctx.fillStyle = style.highlight.box;
    const hp = fontPx * 0.12;
    for (const w of words) {
      if (!highlighted.has(w.index)) continue;
      ctx.beginPath();
      ctx.roundRect(w.x - hp, w.baseline - ascent - hp * 0.5, w.width + hp * 2, ascent + descent + hp, fontPx * 0.18);
      ctx.fill();
    }
  }

  /** Draws every word (or character, when animating per unit) with `paint`. */
  const drawAll = (paint: (s: string, x: number, y: number) => void, only?: (w: Word) => boolean): void => {
    for (const w of words) {
      if (only && !only(w)) continue;
      if (!opts.perUnit) {
        paint(w.text, w.x, w.baseline);
        continue;
      }
      let prefix = '';
      w.chars.forEach((ch, ci) => {
        const x = w.x + (ci ? measure.measureText(prefix).width : 0);
        prefix += ch;
        const cw = measure.measureText(ch).width;
        const s = opts.perUnit!({ char: w.firstChar + ci, chars: totalChars, word: w.index, words: totalWords });
        if (s.opacity <= 0.001) return;
        ctx.save();
        ctx.globalAlpha *= Math.min(1, s.opacity);
        const cx = x + cw / 2 + s.dx * fontPx;
        const cy = w.baseline - (ascent - descent) / 2 + s.dy * fontPx;
        ctx.translate(cx, cy);
        if (s.rotation) ctx.rotate((s.rotation * Math.PI) / 180);
        if (s.scale !== 1) ctx.scale(s.scale, s.scale);
        paint(ch, -cw / 2, (ascent - descent) / 2);
        ctx.restore();
      });
    }
  };

  const shadow = style.shadow;
  const setShadow = (on: boolean): void => {
    if (on && shadow) {
      ctx.shadowColor = shadow.color;
      ctx.shadowBlur = shadow.blur * pxScale;
      ctx.shadowOffsetX = shadow.x * pxScale;
      ctx.shadowOffsetY = shadow.y * pxScale;
    } else {
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
  };

  // ---- outlines, outermost first: each is as wide as itself plus everything inside it
  let remaining = strokeTotal;
  style.strokes.forEach((stroke, i) => {
    if (stroke.width <= 0) return;
    ctx.lineWidth = remaining * 2;
    ctx.strokeStyle = stroke.color;
    setShadow(i === 0);
    drawAll((s, x, y) => ctx.strokeText(s, x, y));
    remaining -= stroke.width * pxScale;
  });

  // ---- fill (highlighted words in their own colour)
  setShadow(style.strokes.every((s) => s.width <= 0));
  // Underlines sit just below the baseline, as thick as a stem of a light weight; they are drawn word by word in
  // the colour of the word (and letter by letter while text is animated), with the spaces between words bridged.
  const underlineY = fontPx * 0.12;
  const underlineH = Math.max(1, fontPx * 0.06);
  const paintFill = (s: string, x: number, y: number): void => {
    ctx.fillText(s, x, y);
    if (style.underline) ctx.fillRect(x, y + underlineY, ctx.measureText(s).width, underlineH);
  };
  ctx.fillStyle = fill;
  drawAll(paintFill, highlighted.size ? (w) => !highlighted.has(w.index) : undefined);
  if (highlighted.size) {
    ctx.fillStyle = style.highlight.color;
    drawAll(paintFill, (w) => highlighted.has(w.index));
  }
  if (style.underline && !opts.perUnit) {
    ctx.fillStyle = fill;
    for (const line of lines)
      for (let i = 1; i < line.words.length; i++) {
        const a = line.words[i - 1]!;
        const b = line.words[i]!;
        ctx.fillRect(a.x + a.width, a.baseline + underlineY, b.x - (a.x + a.width), underlineH);
      }
  }
  setShadow(false);

  return { canvas, width, height, fontPx };
}

function textFill(
  ctx: OffscreenCanvasRenderingContext2D,
  style: TextStyle,
  x: number,
  y: number,
  w: number,
  h: number,
): string | CanvasGradient {
  const g = style.gradient;
  if (!g) return style.color;
  const a = (g.angle * Math.PI) / 180;
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const half = (Math.abs(dx) * w + Math.abs(dy) * h) / 2;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const grad = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
  grad.addColorStop(0, g.from);
  grad.addColorStop(1, g.to);
  return grad;
}

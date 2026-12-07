import { cardData, cardDef, parseChatLine, parseTierLine, type Card } from '@clipper/core';

/**
 * Card drawing (SPEC §6.10): each card kind (core/cards.ts) is drawn with the 2D canvas into a
 * transparent picture that the compositor uploads like a text texture. Sizes are written for a
 * 1080-wide frame and scaled by `pxScale`. Cards that change with time (messages appearing, a
 * running timer) are drawn again as time passes; `cardFrameKey` tells when the picture would differ,
 * so a still card is drawn once.
 */

export interface CardRasterOptions {
  card: Card;
  /** Raster pixels per pixel of a 1080-wide frame. */
  pxScale: number;
  /** Seconds since the card's start, and its length. */
  time: number;
  duration: number;
}

export interface CardRaster {
  canvas: OffscreenCanvas;
  width: number;
  height: number;
}

type Ctx = OffscreenCanvasRenderingContext2D;
type Data = ReturnType<typeof cardData>;

const EMOJI = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji"';
const SANS = `"Inter", "Segoe UI", ${EMOJI}, sans-serif`;
const BOLD = `"Montserrat", "Inter", "Segoe UI", ${EMOJI}, sans-serif`;

const str = (d: Data, k: string): string => (typeof d[k] === 'string' ? (d[k] as string) : '');
const num = (d: Data, k: string): number => (typeof d[k] === 'number' ? (d[k] as number) : 0);
const bool = (d: Data, k: string): boolean => d[k] === true;
const list = (d: Data, k: string): string[] => (Array.isArray(d[k]) ? (d[k] as unknown[]).map(String) : []);
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const easeOut = (x: number): number => 1 - (1 - clamp01(x)) ** 3;

/** What the pictures of a card depend on, as text: the same key means the same picture. */
export function cardFrameKey(card: Card, time: number, duration: number): string {
  const def = cardDef(card.kind);
  const data = cardData(card);
  const base = JSON.stringify(data);
  if (!def?.dynamic) return base;
  return `${base}|${stateKey(card.kind, data, time, duration)}`;
}

function stateKey(kind: string, d: Data, t: number, dur: number): string {
  const p = clamp01(t / Math.max(0.001, dur));
  switch (kind) {
    case 'chat':
      return String(chatState(d, t, dur).key);
    case 'quiz':
      return `${Math.floor(t * 20)}`;
    case 'ranking':
      return `${Math.floor(p * (list(d, 'items').length + 1))}`;
    case 'tier':
      return `${Math.floor(p * (list(d, 'tiers').length + 1))}`;
    case 'versus':
      return `${p >= num(d, 'reveal') / 100 ? 1 : 0}`;
    case 'waveform':
      return `${Math.floor(t * 20)}`;
    case 'slides': {
      const n = Math.max(1, list(d, 'lines').length);
      const i = Math.min(n - 1, Math.floor(p * n));
      const local = (p * n - i) * (dur / n);
      return `${i}|${local < 0.25 ? Math.floor(local * 40) : 'x'}`;
    }
    case 'karaoke': {
      const n = Math.max(1, list(d, 'lines').length);
      const i = Math.min(n - 1, Math.floor(p * n));
      return `${i}|${Math.floor((p * n - i) * 40)}`;
    }
    default:
      return '';
  }
}

export function rasterizeCard(opts: CardRasterOptions): CardRaster {
  const { card, pxScale: k } = opts;
  const d = cardData(card);
  const def = cardDef(card.kind);
  const W = Math.round((def?.width ?? 900) * k);
  const m = new OffscreenCanvas(1, 1).getContext('2d')!;
  const t = opts.time;
  const dur = opts.duration;
  const g = new Pen(m, k, W);
  const layout = (DRAWERS[card.kind] ?? drawUnknown)(g, d, t, dur);
  const H = Math.max(2, Math.min(8192, Math.ceil(layout.height)));
  const canvas = new OffscreenCanvas(Math.min(8192, W + Math.ceil(layout.bleed * 2)), H + Math.ceil(layout.bleed * 2));
  const ctx = canvas.getContext('2d')!;
  ctx.translate(layout.bleed, layout.bleed);
  ctx.textBaseline = 'alphabetic';
  layout.paint(ctx);
  return { canvas, width: canvas.width, height: canvas.height };
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

interface Layout {
  height: number;
  /** Extra room around the card for shadows, pixels. */
  bleed: number;
  paint: (ctx: Ctx) => void;
}

/** Measures with the scale applied: sizes are given in 1080-wide units. */
class Pen {
  constructor(
    readonly m: Ctx,
    readonly k: number,
    readonly W: number,
  ) {}
  u(n: number): number {
    return n * this.k;
  }
  font(weight: number, size: number, family = SANS): string {
    return `${weight} ${(size * this.k).toFixed(2)}px ${family}`;
  }
  /** Wraps text to `maxW` (units) at the given font; returns the lines. */
  wrap(text: string, font: string, maxW: number, maxLines = 99): string[] {
    this.m.font = font;
    const out: string[] = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (line && this.m.measureText(next).width > maxW * this.k) {
          out.push(line);
          line = word;
        } else line = next;
      }
      out.push(line);
    }
    if (out.length > maxLines) {
      const cut = out.slice(0, maxLines);
      cut[maxLines - 1] = `${cut[maxLines - 1]!.replace(/[\s.,;:!?]+$/, '')}…`;
      return cut;
    }
    return out;
  }
  width(text: string, font: string): number {
    this.m.font = font;
    return this.m.measureText(text).width / this.k;
  }
}

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

function fillRR(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient): void {
  rr(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function text(ctx: Ctx, s: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left'): void {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(s, x, y);
}

function avatar(ctx: Ctx, cx: number, cy: number, r: number, color: string, name: string, k: number): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  const grad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  grad.addColorStop(0, color);
  grad.addColorStop(1, shade(color, -0.35));
  ctx.fillStyle = grad;
  ctx.fill();
  const initial = (name.replace(/^[@/ur]+\/?/i, '').trim()[0] ?? name[0] ?? '?').toUpperCase();
  text(ctx, initial, cx, cy + r * 0.36, `800 ${(r * 1.05).toFixed(1)}px ${BOLD}`, '#ffffff', 'center');
  void k;
}

/** Darkens (negative) or lightens (positive) a #rrggbb colour. */
function shade(hex: string, amount: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6).padEnd(6, '0');
  const v = Number.parseInt(full, 16);
  if (Number.isNaN(v)) return hex;
  const f = (c: number): number => Math.round(Math.min(255, Math.max(0, amount < 0 ? c * (1 + amount) : c + (255 - c) * amount)));
  return `rgb(${f((v >> 16) & 255)},${f((v >> 8) & 255)},${f(v & 255)})`;
}

interface Palette {
  bg: string;
  fg: string;
  sub: string;
  line: string;
  chip: string;
}

function palette(theme: string): Palette {
  if (theme === 'light') return { bg: '#ffffff', fg: '#0f1419', sub: '#667682', line: '#e3e8ec', chip: '#f1f4f6' };
  if (theme === 'dim') return { bg: '#15202b', fg: '#f7f9f9', sub: '#8b98a5', line: '#38444d', chip: '#1e2b38' };
  return { bg: '#16181c', fg: '#eff3f4', sub: '#7f8a94', line: '#2f3336', chip: '#212529' };
}

function shadowCard(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string, k: number): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.38)';
  ctx.shadowBlur = 36 * k;
  ctx.shadowOffsetY = 10 * k;
  fillRR(ctx, x, y, w, h, r, fill);
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Social post cards
// ---------------------------------------------------------------------------------------------

type Drawer = (g: Pen, d: Data, t: number, dur: number) => Layout;

function drawTweet(g: Pen, d: Data): Layout {
  const pal = palette(str(d, 'theme'));
  const k = g.k;
  const pad = 40;
  const body = g.wrap(str(d, 'text'), g.font(400, 44), 940 - pad * 2);
  const lineH = 60;
  const header = 100;
  const stats = bool(d, 'stats');
  const h = pad + header + 18 + body.length * lineH + 22 + 38 + (stats ? 24 + 2 + 24 + 44 : 0) + pad;
  const bleed = 44 * k;
  return {
    height: h * k,
    bleed,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 940 * k, h * k, 36 * k, pal.bg, k);
      avatar(ctx, (pad + 36) * k, (pad + 36) * k, 36 * k, str(d, 'accent'), str(d, 'name'), k);
      const nameFont = g.font(700, 36);
      text(ctx, str(d, 'name'), (pad + 90) * k, (pad + 30) * k, nameFont, pal.fg);
      const nx = pad + 90 + g.width(str(d, 'name'), nameFont) + 10;
      if (bool(d, 'verified')) {
        ctx.beginPath();
        ctx.arc((nx + 16) * k, (pad + 18) * k, 16 * k, 0, Math.PI * 2);
        ctx.fillStyle = '#1d9bf0';
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 3.4 * k;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo((nx + 8) * k, (pad + 19) * k);
        ctx.lineTo((nx + 14) * k, (pad + 25) * k);
        ctx.lineTo((nx + 25) * k, (pad + 12) * k);
        ctx.stroke();
      }
      text(ctx, str(d, 'handle'), (pad + 90) * k, (pad + 72) * k, g.font(400, 31), pal.sub);
      text(ctx, 'X', (940 - pad) * k, (pad + 40) * k, g.font(800, 42, BOLD), pal.fg, 'right');
      let y = pad + header + 18;
      body.forEach((line, i) => text(ctx, line, pad * k, (y + 44 + i * lineH) * k, g.font(400, 44), pal.fg));
      y += body.length * lineH + 22;
      text(ctx, str(d, 'time'), pad * k, (y + 28) * k, g.font(400, 29), pal.sub);
      y += 38;
      if (stats) {
        ctx.fillStyle = pal.line;
        ctx.fillRect(pad * k, (y + 24) * k, (940 - pad * 2) * k, 2 * k);
        const sy = y + 24 + 2 + 24 + 32;
        const font = g.font(500, 32);
        const items: Array<[string, string]> = [
          ['💬', str(d, 'replies')],
          ['🔁', str(d, 'reposts')],
          ['❤️', str(d, 'likes')],
        ];
        items.forEach(([icon, value], i) => {
          const x = pad + i * 260;
          text(ctx, icon, x * k, sy * k, g.font(400, 34), pal.sub);
          text(ctx, value, (x + 52) * k, sy * k, font, pal.sub);
        });
      }
    },
  };
}

function drawReddit(g: Pen, d: Data): Layout {
  const pal = palette(str(d, 'theme'));
  const k = g.k;
  const pad = 40;
  const title = g.wrap(str(d, 'title'), g.font(700, 48), 940 - pad * 2, 6);
  const bodyText = str(d, 'body').trim();
  const body = bodyText ? g.wrap(bodyText, g.font(400, 34), 940 - pad * 2, 7) : [];
  const h = pad + 84 + 20 + title.length * 62 + (body.length ? 18 + body.length * 46 : 0) + 28 + 76 + pad;
  return {
    height: h * k,
    bleed: 44 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 940 * k, h * k, 30 * k, pal.bg, k);
      const accent = str(d, 'accent');
      ctx.beginPath();
      ctx.arc((pad + 30) * k, (pad + 30) * k, 30 * k, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      text(ctx, 'r/', (pad + 30) * k, (pad + 42) * k, g.font(800, 30, BOLD), '#ffffff', 'center');
      text(ctx, str(d, 'subreddit'), (pad + 76) * k, (pad + 28) * k, g.font(700, 32), pal.fg);
      const subW = g.width(str(d, 'subreddit'), g.font(700, 32));
      text(ctx, `· ${str(d, 'age')}`, (pad + 76 + subW + 12) * k, (pad + 28) * k, g.font(400, 30), pal.sub);
      text(ctx, str(d, 'user'), (pad + 76) * k, (pad + 66) * k, g.font(400, 28), pal.sub);
      let y = pad + 84 + 20;
      title.forEach((line, i) => text(ctx, line, pad * k, (y + 46 + i * 62) * k, g.font(700, 48), pal.fg));
      y += title.length * 62;
      if (body.length) {
        y += 18;
        body.forEach((line, i) => text(ctx, line, pad * k, (y + 34 + i * 46) * k, g.font(400, 34), pal.sub));
        y += body.length * 46;
      }
      y += 28;
      const pill = (x: number, label: string, w: number): void => {
        fillRR(ctx, x * k, y * k, w * k, 64 * k, 32 * k, pal.chip);
        text(ctx, label, (x + w / 2) * k, (y + 43) * k, g.font(600, 30), pal.fg, 'center');
      };
      pill(pad, `⬆ ${str(d, 'upvotes')} ⬇`, 270);
      pill(pad + 290, `💬 ${str(d, 'comments')}`, 230);
      pill(pad + 540, '↗ Share', 190);
    },
  };
}

function drawComment(g: Pen, d: Data): Layout {
  const style = str(d, 'style');
  const pal = palette(str(d, 'theme'));
  const k = g.k;
  const pad = 36;
  const textW = 880 - pad * 2 - 110 - (style === 'tiktok' ? 110 : 0);
  const body = g.wrap(str(d, 'text'), g.font(400, 40), textW);
  const lineH = 54;
  const h = pad + 44 + body.length * lineH + 20 + 40 + pad;
  return {
    height: h * k,
    bleed: 40 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 880 * k, h * k, 34 * k, pal.bg, k);
      avatar(ctx, (pad + 40) * k, (pad + 40) * k, 40 * k, str(d, 'accent'), str(d, 'name'), k);
      const x = pad + 110;
      const name = str(d, 'name');
      if (style === 'instagram') {
        // "name text" inline on the first line.
        text(ctx, name, x * k, (pad + 36) * k, g.font(700, 38), pal.fg);
      } else if (style === 'youtube') {
        text(ctx, `@${name} · ${str(d, 'age')}`, x * k, (pad + 30) * k, g.font(600, 30), pal.fg);
      } else {
        text(ctx, name, x * k, (pad + 30) * k, g.font(600, 31), pal.sub);
      }
      const top = pad + 44;
      body.forEach((line, i) => text(ctx, line, x * k, (top + 40 + i * lineH) * k, g.font(400, 40), pal.fg));
      const fy = top + body.length * lineH + 20 + 28;
      const small = g.font(500, 28);
      if (style === 'youtube') {
        text(ctx, `👍 ${str(d, 'likes')}    👎    Reply`, x * k, fy * k, small, pal.sub);
      } else if (style === 'instagram') {
        text(ctx, `${str(d, 'age')}    ${str(d, 'likes')} likes    Reply`, x * k, fy * k, small, pal.sub);
      } else {
        text(ctx, `${str(d, 'age')}    Reply`, x * k, fy * k, small, pal.sub);
        text(ctx, '♡', (880 - pad - 30) * k, (pad + 56) * k, g.font(400, 52), pal.sub, 'center');
        text(ctx, str(d, 'likes'), (880 - pad - 30) * k, (pad + 100) * k, g.font(500, 26), pal.sub, 'center');
      }
    },
  };
}

function drawQuote(g: Pen, d: Data): Layout {
  const theme = str(d, 'theme');
  const accent = str(d, 'accent');
  const pal =
    theme === 'accent'
      ? { bg: accent, fg: '#ffffff', sub: 'rgba(255,255,255,0.75)', line: 'rgba(255,255,255,0.3)', chip: '' }
      : palette(theme);
  const k = g.k;
  const pad = 56;
  const heading = str(d, 'heading').trim();
  const body = g.wrap(str(d, 'text'), g.font(700, 58, BOLD), 900 - pad * 2);
  const author = str(d, 'author').trim();
  const h = pad + (heading ? 56 : 0) + 70 + body.length * 80 + (author ? 36 + 50 : 0) + pad;
  return {
    height: h * k,
    bleed: 44 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 900 * k, h * k, 40 * k, pal.bg, k);
      let y = pad;
      if (heading) {
        text(ctx, heading.toUpperCase(), pad * k, (y + 34) * k, g.font(800, 34, BOLD), theme === 'accent' ? '#ffffff' : accent);
        y += 56;
      }
      text(ctx, '“', pad * k, (y + 110) * k, g.font(800, 150, BOLD), theme === 'accent' ? 'rgba(255,255,255,0.5)' : accent);
      y += 70;
      body.forEach((line, i) => text(ctx, line, pad * k, (y + 60 + i * 80) * k, g.font(700, 58, BOLD), pal.fg));
      y += body.length * 80;
      if (author) text(ctx, `— ${author}`, pad * k, (y + 36 + 36) * k, g.font(600, 36), pal.sub);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Chat story
// ---------------------------------------------------------------------------------------------

function chatState(d: Data, t: number, dur: number): { shown: number; typing: number; key: string } {
  const msgs = list(d, 'messages').filter((m) => m.trim());
  const n = Math.max(1, msgs.length);
  const start = Math.min(0.5, dur * 0.1);
  const step = Math.max(0.2, (dur * 0.88 - start) / n);
  const typingOn = bool(d, 'typing');
  let shown = 0;
  let typing = -1;
  for (let i = 0; i < msgs.length; i++) {
    const at = start + i * step;
    const received = !parseChatLine(msgs[i]!).sent;
    if (t >= at) shown = i + 1;
    else if (typingOn && received && t >= at - step * 0.55) {
      typing = i;
      break;
    } else break;
  }
  const dots = typing >= 0 ? Math.floor(t * 4) % 3 : 0;
  return { shown, typing, key: `${shown}|${typing}|${dots}` };
}

function drawChat(g: Pen, d: Data, t: number, dur: number): Layout {
  const style = str(d, 'style');
  const dark = str(d, 'theme') !== 'light';
  const accent = str(d, 'accent');
  const k = g.k;
  const dialogue = style === 'dialogue';
  const msgs = list(d, 'messages').filter((m) => m.trim());
  const state = chatState(d, t, dur);
  const fontSize = dialogue ? 46 : 38;
  const font = g.font(500, fontSize);
  const maxBubble = (dialogue ? 640 : 640) - 0;
  const padX = 26;
  const padY = 18;
  const lineH = fontSize * 1.28;
  const header = dialogue ? 0 : 130;
  const colors =
    style === 'whatsapp'
      ? {
          bg: dark ? '#0b141a' : '#efeae2',
          recv: dark ? '#202c33' : '#ffffff',
          sent: dark ? '#005c4b' : '#d9fdd3',
          recvText: dark ? '#e9edef' : '#111b21',
          sentText: dark ? '#e9edef' : '#111b21',
        }
      : style === 'messenger'
        ? {
            bg: dark ? '#000000' : '#ffffff',
            recv: dark ? '#303030' : '#e4e6eb',
            sent: accent,
            recvText: dark ? '#ffffff' : '#050505',
            sentText: '#ffffff',
          }
        : dialogue
          ? {
              bg: 'transparent',
              recv: dark ? '#2b2d31' : '#ffffff',
              sent: accent,
              recvText: dark ? '#ffffff' : '#111111',
              sentText: '#ffffff',
            }
          : {
              bg: dark ? '#000000' : '#ffffff',
              recv: dark ? '#26262a' : '#e9e9eb',
              sent: accent,
              recvText: dark ? '#ffffff' : '#000000',
              sentText: '#ffffff',
            };
  const rows = msgs.map((m) => {
    const { sent, text: body } = parseChatLine(m);
    const lines = g.wrap(body, font, maxBubble - padX * 2);
    const w = Math.min(maxBubble, Math.max(...lines.map((l) => g.width(l, font))) + padX * 2);
    return { sent, lines, w, h: lines.length * lineH + padY * 2 };
  });
  const gap = dialogue ? 26 : 14;
  const body = rows.reduce((s, r) => s + r.h + gap, 0);
  const h = header + 24 + body + 24 + (rows.length ? 0 : 60);
  const W = 900;
  return {
    height: h * k,
    bleed: 40 * k,
    paint: (ctx) => {
      if (colors.bg !== 'transparent') shadowCard(ctx, 0, 0, W * k, h * k, 44 * k, colors.bg, k);
      if (!dialogue) {
        fillRR(ctx, 0, 0, W * k, header * k, 44 * k, dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)');
        avatar(ctx, 80 * k, (header / 2) * k, 38 * k, accent, str(d, 'contact'), k);
        text(ctx, str(d, 'contact'), 140 * k, (header / 2 + 12) * k, g.font(700, 38), dark ? '#ffffff' : '#111111');
      }
      let y = header + 24;
      rows.forEach((r, i) => {
        if (i < state.shown) {
          const x = r.sent ? W - 30 - r.w : 30;
          const dx = dialogue ? (r.sent ? -64 : 64) : 0;
          if (dialogue)
            avatar(
              ctx,
              (r.sent ? W - 36 : 36 + 0) * k,
              (y + 40) * k,
              34 * k,
              r.sent ? accent : '#8a8d94',
              r.sent ? 'You' : str(d, 'contact') || 'Them',
              k,
            );
          fillRR(ctx, (x + dx) * k, y * k, r.w * k, r.h * k, 34 * k, r.sent ? colors.sent : colors.recv);
          r.lines.forEach((line, li) =>
            text(
              ctx,
              line,
              (x + dx + padX) * k,
              (y + padY + fontSize * 0.98 + li * lineH) * k,
              font,
              r.sent ? colors.sentText : colors.recvText,
            ),
          );
        } else if (i === state.typing) {
          const w = 130;
          const dx = dialogue ? 64 : 0;
          fillRR(ctx, (30 + dx) * k, y * k, w * k, 78 * k, 39 * k, colors.recv);
          const phase = Math.floor(t * 4) % 3;
          for (let j = 0; j < 3; j++) {
            ctx.beginPath();
            ctx.arc((30 + dx + 36 + j * 30) * k, (y + 39) * k, 9 * k, 0, Math.PI * 2);
            ctx.fillStyle = dark ? (j === phase ? '#ffffff' : '#8a8d94') : j === phase ? '#333333' : '#a0a3aa';
            ctx.fill();
          }
        }
        y += r.h + gap;
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Quiz, ranking, tier list, versus
// ---------------------------------------------------------------------------------------------

function drawQuiz(g: Pen, d: Data, t: number, dur: number): Layout {
  const pal = palette(str(d, 'theme'));
  const k = g.k;
  const accent = str(d, 'accent');
  const pad = 44;
  const revealAt = (num(d, 'reveal') / 100) * dur;
  const revealed = t >= revealAt;
  const remaining = Math.max(0, revealAt - t);
  const question = g.wrap(str(d, 'question'), g.font(800, 54, BOLD), 940 - pad * 2, 5);
  const options = list(d, 'options')
    .filter((o) => o.trim())
    .slice(0, 4);
  const correct = Math.min(options.length, Math.max(1, Math.round(num(d, 'correct')))) - 1;
  const ring = 150;
  const h = pad + ring + 26 + question.length * 70 + 30 + options.length * 118 + pad - 18;
  return {
    height: h * k,
    bleed: 44 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 940 * k, h * k, 40 * k, pal.bg, k);
      const cx = 470 * k;
      const cy = (pad + ring / 2) * k;
      const r = (ring / 2 - 8) * k;
      ctx.lineWidth = 14 * k;
      ctx.lineCap = 'round';
      ctx.strokeStyle = pal.line;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      const frac = revealed ? 0 : clamp01(remaining / Math.max(0.001, revealAt));
      if (frac > 0) {
        ctx.strokeStyle = frac < 0.25 ? '#ff4d4f' : accent;
        ctx.beginPath();
        ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();
      }
      text(
        ctx,
        revealed ? '✓' : String(Math.ceil(remaining)),
        cx,
        cy + 22 * k,
        g.font(800, revealed ? 70 : 64, BOLD),
        revealed ? '#31c48d' : pal.fg,
        'center',
      );
      let y = pad + ring + 26;
      question.forEach((line, i) => text(ctx, line, 470 * k, (y + 50 + i * 70) * k, g.font(800, 54, BOLD), pal.fg, 'center'));
      y += question.length * 70 + 30;
      options.forEach((opt, i) => {
        const isRight = i === correct;
        const fill = revealed ? (isRight ? '#1f9d5c' : pal.chip) : pal.chip;
        fillRR(ctx, pad * k, y * k, (940 - pad * 2) * k, 98 * k, 30 * k, fill);
        if (revealed && !isRight) ctx.globalAlpha = 0.45;
        const badge = revealed && isRight ? '#ffffff' : accent;
        ctx.beginPath();
        ctx.arc((pad + 52) * k, (y + 49) * k, 30 * k, 0, Math.PI * 2);
        ctx.fillStyle = badge;
        ctx.fill();
        text(ctx, 'ABCD'[i]!, (pad + 52) * k, (y + 62) * k, g.font(800, 36, BOLD), revealed && isRight ? '#1f9d5c' : '#111111', 'center');
        text(ctx, opt, (pad + 104) * k, (y + 63) * k, g.font(700, 42), revealed && isRight ? '#ffffff' : pal.fg);
        ctx.globalAlpha = 1;
        y += 118;
      });
    },
  };
}

function drawRanking(g: Pen, d: Data, t: number, dur: number): Layout {
  const pal = palette(str(d, 'theme'));
  const k = g.k;
  const accent = str(d, 'accent');
  const pad = 44;
  const items = list(d, 'items').filter((s) => s.trim());
  const n = items.length;
  const shownCount = Math.min(n, Math.floor(clamp01(t / Math.max(0.001, dur)) * (n + 1)));
  const countdown = str(d, 'order') === 'countdown';
  const title = g.wrap(str(d, 'title'), g.font(800, 62, BOLD), 940 - pad * 2, 3);
  const h = pad + title.length * 78 + 24 + n * 118 + pad - 18;
  return {
    height: h * k,
    bleed: 44 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 940 * k, h * k, 40 * k, pal.bg, k);
      title.forEach((line, i) => text(ctx, line, pad * k, (pad + 58 + i * 78) * k, g.font(800, 62, BOLD), pal.fg));
      ctx.fillStyle = accent;
      fillRR(ctx, pad * k, (pad + title.length * 78 - 6) * k, 150 * k, 10 * k, 5 * k, accent);
      let y = pad + title.length * 78 + 24;
      items.forEach((item, i) => {
        const visible = countdown ? i >= n - shownCount : i < shownCount;
        fillRR(ctx, pad * k, y * k, (940 - pad * 2) * k, 100 * k, 28 * k, visible ? pal.chip : 'transparent');
        ctx.beginPath();
        ctx.arc((pad + 50) * k, (y + 50) * k, 34 * k, 0, Math.PI * 2);
        if (visible) {
          ctx.fillStyle = accent;
          ctx.fill();
        } else {
          ctx.lineWidth = 4 * k;
          ctx.strokeStyle = pal.line;
          ctx.stroke();
        }
        text(ctx, String(i + 1), (pad + 50) * k, (y + 64) * k, g.font(800, 40, BOLD), visible ? '#ffffff' : pal.sub, 'center');
        if (visible) text(ctx, item, (pad + 110) * k, (y + 65) * k, g.font(700, 48), pal.fg);
        y += 118;
      });
    },
  };
}

const TIER_COLORS: Record<string, string> = { S: '#ff7f7f', A: '#ffbf7f', B: '#ffdf7f', C: '#bfff7f', D: '#7fbfff', F: '#c8a2ff' };

function drawTier(g: Pen, d: Data, t: number, dur: number): Layout {
  const pal = palette(str(d, 'theme'));
  const k = g.k;
  const pad = 40;
  const rows = list(d, 'tiers')
    .filter((s) => s.trim())
    .map(parseTierLine);
  const shownCount = Math.min(rows.length, Math.floor(clamp01(t / Math.max(0.001, dur)) * (rows.length + 1)));
  const entryFont = g.font(700, 36);
  const areaW = 940 - pad * 2 - 130 - 18;
  // Entries flow into chips that wrap.
  const laid = rows.map((r) => {
    const chips: Array<{ label: string; x: number; y: number; w: number }> = [];
    let x = 0;
    let y = 0;
    for (const e of r.entries) {
      const w = g.width(e, entryFont) + 36;
      if (x > 0 && x + w > areaW) {
        x = 0;
        y += 64;
      }
      chips.push({ label: e, x, y, w });
      x += w + 12;
    }
    return { ...r, chips, h: Math.max(120, y + 64 + 16) };
  });
  const title = g.wrap(str(d, 'title'), g.font(800, 56, BOLD), 940 - pad * 2, 2);
  const h = pad + title.length * 70 + 24 + laid.reduce((s, r) => s + r.h + 10, 0) + pad - 10;
  return {
    height: h * k,
    bleed: 44 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 940 * k, h * k, 40 * k, pal.bg, k);
      title.forEach((line, i) => text(ctx, line, 470 * k, (pad + 52 + i * 70) * k, g.font(800, 56, BOLD), pal.fg, 'center'));
      let y = pad + title.length * 70 + 24;
      laid.forEach((r, i) => {
        const visible = i < shownCount;
        const color = TIER_COLORS[r.tier.toUpperCase()] ?? '#9aa4b2';
        fillRR(ctx, pad * k, y * k, (940 - pad * 2) * k, r.h * k, 20 * k, pal.chip);
        fillRR(ctx, pad * k, y * k, 130 * k, r.h * k, 20 * k, color);
        text(ctx, r.tier, (pad + 65) * k, (y + r.h / 2 + 24) * k, g.font(800, 72, BOLD), '#1a1a1a', 'center');
        if (visible)
          for (const c of r.chips) {
            const cx = pad + 130 + 18 + c.x;
            const cy = y + 16 + c.y;
            fillRR(ctx, cx * k, cy * k, c.w * k, 52 * k, 26 * k, pal.bg);
            text(ctx, c.label, (cx + 18) * k, (cy + 37) * k, entryFont, pal.fg);
          }
        y += r.h + 10;
      });
    },
  };
}

function drawVersus(g: Pen, d: Data, t: number, dur: number): Layout {
  const k = g.k;
  const pad = 36;
  const revealed = t >= (num(d, 'reveal') / 100) * dur;
  const a = g.wrap(str(d, 'a'), g.font(800, 54, BOLD), 940 - pad * 2 - 60, 4);
  const b = g.wrap(str(d, 'b'), g.font(800, 54, BOLD), 940 - pad * 2 - 60, 4);
  const question = g.wrap(str(d, 'question'), g.font(800, 50, BOLD), 940 - pad * 2, 2);
  const blockH = (lines: string[]): number => Math.max(250, lines.length * 68 + 150);
  const hq = question.length * 64 + 20;
  const h = hq + blockH(a) + 70 + blockH(b);
  const pa = Math.round(num(d, 'aPercent'));
  return {
    height: h * k,
    bleed: 40 * k,
    paint: (ctx) => {
      question.forEach((line, i) => text(ctx, line, 470 * k, (46 + i * 64) * k, g.font(800, 50, BOLD), '#ffffff', 'center'));
      const block = (y: number, lines: string[], color: string, pct: number, win: boolean): number => {
        const bh = blockH(lines);
        shadowCard(ctx, 0, y * k, 940 * k, bh * k, 40 * k, color, k);
        lines.forEach((line, i) => text(ctx, line, 470 * k, (y + 80 + i * 68) * k, g.font(800, 54, BOLD), '#ffffff', 'center'));
        if (revealed) {
          const by = y + bh - 66;
          fillRR(ctx, 60 * k, by * k, 820 * k, 28 * k, 14 * k, 'rgba(0,0,0,0.28)');
          fillRR(ctx, 60 * k, by * k, Math.max(28, (820 * pct) / 100) * k, 28 * k, 14 * k, '#ffffff');
          text(ctx, `${pct}%`, 470 * k, (y + bh - 80) * k, g.font(800, 54, BOLD), '#ffffff', 'center');
          if (win) {
            ctx.lineWidth = 8 * k;
            ctx.strokeStyle = '#ffffff';
            rr(ctx, 4 * k, (y + 4) * k, 932 * k, (bh - 8) * k, 36 * k);
            ctx.stroke();
          }
        }
        return bh;
      };
      let y = hq;
      y += block(y, a, str(d, 'colorA'), pa, pa >= 50);
      ctx.beginPath();
      ctx.arc(470 * k, (y + 35) * k, 38 * k, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      text(ctx, 'OR', 470 * k, (y + 50) * k, g.font(800, 34, BOLD), '#111111', 'center');
      y += 70;
      block(y, b, str(d, 'colorB'), 100 - pa, pa < 50);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Waveform, slides, karaoke
// ---------------------------------------------------------------------------------------------

function drawWaveform(g: Pen, d: Data, t: number, dur: number): Layout {
  const k = g.k;
  const count = Math.round(num(d, 'count'));
  const hgt = num(d, 'height');
  const peaks = Array.isArray(d['peaks']) ? (d['peaks'] as number[]) : [];
  const style = str(d, 'style');
  const p = clamp01(t / Math.max(0.001, dur));
  const value = (i: number): number => {
    if (peaks.length) {
      const a = Math.floor((i / count) * peaks.length);
      const b = Math.max(a + 1, Math.floor(((i + 1) / count) * peaks.length));
      let m = 0;
      for (let j = a; j < b && j < peaks.length; j++) m = Math.max(m, Math.abs(peaks[j]!));
      return clamp01(m);
    }
    // No audio to read yet: a steady, lively pattern.
    return 0.28 + 0.5 * Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.37 + 1.3));
  };
  return {
    height: hgt * k,
    bleed: 0,
    paint: (ctx) => {
      const W = 900 * k;
      const H = hgt * k;
      const slot = W / count;
      const bw = slot * 0.62;
      const color = str(d, 'color');
      const dim = str(d, 'dim');
      ctx.lineCap = 'round';
      if (style === 'line') {
        for (const pass of [0, 1]) {
          ctx.beginPath();
          for (let i = 0; i < count; i++) {
            const v = value(i);
            const x = (i + 0.5) * slot;
            const y = H / 2 + (i % 2 ? -1 : 1) * v * (H / 2) * 0.95;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.lineWidth = 6 * k;
          ctx.strokeStyle = pass ? color : dim;
          if (pass) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, W * p, H);
            ctx.clip();
          }
          ctx.stroke();
          if (pass) ctx.restore();
        }
        return;
      }
      for (let i = 0; i < count; i++) {
        const v = value(i);
        const bh = Math.max(bw, v * H);
        const x = i * slot + (slot - bw) / 2;
        const y = style === 'mirror' ? (H - bh) / 2 : H - bh;
        ctx.fillStyle = (i + 0.5) / count <= p ? color : dim;
        rr(ctx, x, y, bw, bh, bw / 2);
        ctx.fill();
      }
    },
  };
}

function drawSlides(g: Pen, d: Data, t: number, dur: number): Layout {
  const k = g.k;
  const lines = list(d, 'lines').filter((s) => s.trim());
  const n = Math.max(1, lines.length);
  const p = clamp01(t / Math.max(0.001, dur));
  const i = Math.min(n - 1, Math.floor(p * n));
  const local = (p * n - i) * (dur / n);
  const size = num(d, 'size');
  const font = g.font(800, size, BOLD);
  const wrapped = lines.map((l) => g.wrap(l, font, 900 - 80));
  const lineH = size * 1.18;
  const mode = str(d, 'mode');
  const heading = str(d, 'heading').trim();
  const tallest = Math.max(1, ...wrapped.map((w) => w.length));
  const rows = mode === 'build' ? wrapped.reduce((s, w) => s + w.length, 0) + (wrapped.length - 1) * 0.3 : tallest;
  const bodyH = rows * lineH;
  const headH = heading ? size * 0.7 + 30 : 0;
  const pad = bool(d, 'box') ? 44 : 20;
  const h = pad * 2 + headH + bodyH;
  const pop = 0.9 + 0.1 * easeOut(local / 0.22);
  return {
    height: h * k,
    bleed: 20 * k,
    paint: (ctx) => {
      if (bool(d, 'box')) fillRR(ctx, 0, 0, 900 * k, h * k, 40 * k, 'rgba(0,0,0,0.62)');
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 12 * k;
      ctx.shadowOffsetY = 4 * k;
      let y = pad;
      if (heading) {
        text(ctx, heading.toUpperCase(), 450 * k, (y + size * 0.62) * k, g.font(800, size * 0.62, BOLD), str(d, 'accent'), 'center');
        y += headH;
      }
      const drawBlock = (block: string[], top: number, alpha: number, scale: number): void => {
        ctx.globalAlpha = alpha;
        const bh = block.length * lineH;
        ctx.save();
        ctx.translate(450 * k, (top + bh / 2) * k);
        ctx.scale(scale, scale);
        block.forEach((line, li) =>
          text(ctx, line, 0, ((li - block.length / 2) * lineH + size * 0.95) * k, font, str(d, 'color'), 'center'),
        );
        ctx.restore();
        ctx.globalAlpha = 1;
      };
      if (mode === 'build') {
        let yy = y;
        for (let j = 0; j <= i; j++) {
          drawBlock(wrapped[j]!, yy, j === i ? clamp01(local / 0.2) : 1, j === i ? pop : 1);
          yy += wrapped[j]!.length * lineH + lineH * 0.3;
        }
      } else {
        const block = wrapped[i] ?? [];
        drawBlock(block, y + (bodyH - block.length * lineH) / 2, clamp01(local / 0.15), pop);
      }
      ctx.restore();
    },
  };
}

function drawKaraoke(g: Pen, d: Data, t: number, dur: number): Layout {
  const k = g.k;
  const lines = list(d, 'lines').filter((s) => s.trim());
  const n = Math.max(1, lines.length);
  const p = clamp01(t / Math.max(0.001, dur));
  const i = Math.min(n - 1, Math.floor(p * n));
  const f = p * n - i;
  const size = num(d, 'size');
  const font = g.font(800, size, BOLD);
  const shown = Math.round(num(d, 'shown'));
  const lineH = size * 1.2;
  const maxLines = Math.max(1, ...lines.map((l) => g.wrap(l, font, 900 - 40, 3).length));
  const slotH = maxLines * lineH + 18;
  const h = shown * slotH;
  return {
    height: h * k,
    bleed: 16 * k,
    paint: (ctx) => {
      ctx.shadowColor = 'rgba(0,0,0,0.7)';
      ctx.shadowBlur = 14 * k;
      ctx.shadowOffsetY = 4 * k;
      for (let s = 0; s < shown; s++) {
        const li = i + s;
        const line = lines[li];
        if (line === undefined) continue;
        const wrapped = g.wrap(line, font, 900 - 40, 3);
        const words = line.split(/\s+/).filter(Boolean);
        const lit = s === 0 ? Math.floor(f * (words.length + 0.999)) : 0;
        let wordIndex = 0;
        const top = s * slotH;
        ctx.globalAlpha = s === 0 ? 1 : 0.55;
        wrapped.forEach((row, ri) => {
          const rowWords = row.split(/\s+/).filter(Boolean);
          const widths = rowWords.map((w) => g.width(w, font));
          const space = g.width(' ', font);
          const total = widths.reduce((a, b) => a + b, 0) + space * Math.max(0, rowWords.length - 1);
          let x = 450 - total / 2;
          rowWords.forEach((w, wi) => {
            const on = s === 0 && wordIndex < lit;
            text(ctx, w, x * k, (top + ri * lineH + size) * k, font, on ? str(d, 'accent') : str(d, 'color'));
            x += widths[wi]! + space;
            wordIndex++;
          });
        });
        ctx.globalAlpha = 1;
      }
    },
  };
}

function drawUnknown(g: Pen): Layout {
  return {
    height: 120 * g.k,
    bleed: 0,
    paint: (ctx) => {
      fillRR(ctx, 0, 0, g.W, 120 * g.k, 20 * g.k, '#444');
      text(ctx, 'Unknown card', g.W / 2, 72 * g.k, g.font(600, 36), '#fff', 'center');
    },
  };
}

const DRAWERS: Record<string, Drawer> = {
  tweet: drawTweet,
  reddit: drawReddit,
  comment: drawComment,
  chat: drawChat,
  quiz: drawQuiz,
  ranking: drawRanking,
  tier: drawTier,
  versus: drawVersus,
  waveform: drawWaveform,
  slides: drawSlides,
  karaoke: drawKaraoke,
  quote: drawQuote,
};

import {
  cardData,
  cardDef,
  gradientLine,
  isPostKind,
  parseChatLine,
  parseGradient,
  parseTierLine,
  postGeometry,
  type Card,
} from '@clipper/core';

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
  /** The card itself, without the room round it for shadows (centred in the picture). */
  face: { width: number; height: number };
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
    case 'subscribe': {
      // The button is pressed once; after that nothing changes.
      const press = bool(d, 'press') ? Math.min(1.4, dur * 0.4) + 0.5 : 0;
      return `${Math.floor(Math.min(t, press) * 30)}`;
    }
    case 'bignumber':
    case 'percent':
    case 'bars':
    case 'gauge':
      return `${Math.floor(Math.min(t, num(d, 'seconds') + (kind === 'bars' ? 1 : 0.1)) * 30)}`;
    default:
      return '';
  }
}

export function rasterizeCard(opts: CardRasterOptions): CardRaster {
  const { card, pxScale: k } = opts;
  const d = cardData(card);
  const def = cardDef(card.kind);
  // A shape is as wide as it was drawn; every other card has its kind's own width.
  const W = Math.max(2, Math.round((card.kind === 'shape' ? num(d, 'width') : (def?.width ?? 900)) * k));
  const m = new OffscreenCanvas(1, 1).getContext('2d')!;
  const t = opts.time;
  const dur = opts.duration;
  const g = new Pen(m, k, W);
  if (isPostKind(card.kind) || card.kind === 'headline') {
    const family = str(d, 'font');
    if (family && family !== 'default') g.custom = `"${family}", ${SANS}`;
    g.scale = Math.min(1.3, Math.max(0.7, (num(d, 'textSize') || 100) / 100));
  }
  const layout = (DRAWERS[card.kind] ?? drawUnknown)(g, d, t, dur);
  const H = Math.max(2, Math.min(8192, Math.ceil(layout.height)));
  const canvas = new OffscreenCanvas(Math.min(8192, W + Math.ceil(layout.bleed * 2)), H + Math.ceil(layout.bleed * 2));
  const ctx = canvas.getContext('2d')!;
  ctx.translate(layout.bleed, layout.bleed);
  ctx.textBaseline = 'alphabetic';
  layout.paint(ctx);
  return { canvas, width: canvas.width, height: canvas.height, face: { width: W, height: H } };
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
  /** A font family the user picked for the whole card (it replaces the look's own), and the size of its main text. */
  custom = '';
  scale = 1;
  constructor(
    readonly m: Ctx,
    readonly k: number,
    readonly W: number,
  ) {}
  u(n: number): number {
    return n * this.k;
  }
  font(weight: number, size: number, family = SANS): string {
    return `${weight} ${(size * this.k).toFixed(2)}px ${this.custom || family}`;
  }
  /** The main text of a card: the same as `font`, in the size the user chose. */
  body(weight: number, size: number, family = SANS): string {
    return this.font(weight, size * this.scale, family);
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

// ---------------------------------------------------------------------------------------------
// Posts with a picture or video area (X, Instagram, Threads, LinkedIn)
// ---------------------------------------------------------------------------------------------

const ICONS: Record<string, string[]> = {
  heart: [
    'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z',
  ],
  comment: ['M7.9 20A9 9 0 1 0 4 16.1L2 22Z'],
  send: ['m22 2-7 20-4-9-9-4Z', 'M22 2 11 13'],
  bookmark: ['m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z'],
  link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
  repost: ['m17 2 4 4-4 4', 'M3 11v-1a4 4 0 0 1 4-4h14', 'm7 22-4-4 4-4', 'M21 13v1a4 4 0 0 1-4 4H3'],
  thumb: [
    'M7 10v12',
    'M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z',
  ],
};

/** A line icon in a `size` square whose top left corner is (x, y), all in raster pixels. */
function icon(ctx: Ctx, name: keyof typeof ICONS, x: number, y: number, size: number, color: string, fill?: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  for (const d of ICONS[name] ?? []) {
    const p = new Path2D(d);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill(p);
    }
    ctx.stroke(p);
  }
  ctx.restore();
}

function dots(ctx: Ctx, cx: number, cy: number, r: number, gap: number, color: string): void {
  ctx.fillStyle = color;
  for (const dx of [-gap, 0, gap]) {
    ctx.beginPath();
    ctx.arc(cx + dx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function badge(ctx: Ctx, k: number, cx: number, cy: number, r: number, color: string): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = r * 0.22;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.45, cy + r * 0.04);
  ctx.lineTo(cx - r * 0.1, cy + r * 0.4);
  ctx.lineTo(cx + r * 0.5, cy - r * 0.38);
  ctx.stroke();
  void k;
}

/** The empty picture or video area: a soft scene with a play button. A clip laid over it hides it. */
function mediaPlaceholder(ctx: Ctx, k: number, m: { x: number; y: number; width: number; height: number }, radius: number): void {
  const x = m.x * k;
  const y = m.y * k;
  const w = m.width * k;
  const h = m.height * k;
  ctx.save();
  rr(ctx, x, y, w, h, radius * k);
  ctx.clip();
  const grad = ctx.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, '#6f8f6a');
  grad.addColorStop(0.55, '#3f5f7f');
  grad.addColorStop(1, '#1f2a40');
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  const cx = x + w / 2;
  const cy = y + h / 2;
  const r = Math.min(w, h) * 0.12;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.3, cy - r * 0.48);
  ctx.lineTo(cx - r * 0.3, cy + r * 0.48);
  ctx.lineTo(cx + r * 0.52, cy);
  ctx.closePath();
  ctx.fillStyle = '#1f2a40';
  ctx.fill();
}

/** The colours of a post card: light and dark for each app (X also has dim). */
function postPalette(kind: string, theme: string): Palette {
  const light = theme === 'light';
  if (kind === 'post-instagram') {
    return light
      ? { bg: '#ffffff', fg: '#262626', sub: '#737373', line: '#dbdbdb', chip: '#efefef' }
      : { bg: '#000000', fg: '#f5f5f5', sub: '#a8a8a8', line: '#262626', chip: '#1a1a1a' };
  }
  if (kind === 'post-threads') {
    return light
      ? { bg: '#ffffff', fg: '#101010', sub: '#8a8a8a', line: '#e0e0e0', chip: '#f3f3f3' }
      : { bg: '#101010', fg: '#f3f5f7', sub: '#777777', line: '#2e2e2e', chip: '#1c1c1c' };
  }
  if (kind === 'post-linkedin') {
    return light
      ? { bg: '#ffffff', fg: '#191919', sub: '#666666', line: '#e0dfdc', chip: '#f3f2ef' }
      : { bg: '#1b1f23', fg: '#e9e9e9', sub: '#a0a4a8', line: '#38434f', chip: '#2a3138' };
  }
  return palette(theme);
}

/** The text lines of a post: wrapped to the space reserved for them. */
function postLines(g: Pen, d: Data, font: string, width: number): string[] {
  return g.wrap(str(d, 'text'), font, width, Math.max(1, Math.round(num(d, 'textLines'))));
}

/** X, and Threads when it is flat: an avatar with the name and a line under it, the text and the picture. */
function drawXLike(g: Pen, d: Data, kind: 'post-x' | 'post-threads'): Layout {
  const k = g.k;
  const flat = kind === 'post-threads' || bool(d, 'flat');
  const pal = postPalette(kind, str(d, 'theme'));
  const geo = postGeometry(kind, num(d, 'textLines'), flat);
  const pad = flat ? 20 : 40;
  const bodyFont = g.body(400, 44);
  const body = postLines(g, d, bodyFont, geo.bodyWidth);
  const sub = kind === 'post-threads' ? 'threads.net' : str(d, 'handle');
  const H = geo.height;
  return {
    height: H * k,
    bleed: 44 * k,
    paint: (ctx) => {
      if (!flat) shadowCard(ctx, 0, 0, 940 * k, H * k, 36 * k, pal.bg, k);
      avatar(ctx, (pad + 36) * k, (pad + 36) * k, 36 * k, str(d, 'accent'), str(d, 'name'), k);
      const nameFont = g.font(700, 36);
      text(ctx, str(d, 'name'), (pad + 90) * k, (pad + 30) * k, nameFont, pal.fg);
      if (bool(d, 'verified')) badge(ctx, k, (pad + 90 + g.width(str(d, 'name'), nameFont) + 28) * k, (pad + 19) * k, 16 * k, '#1d9bf0');
      text(ctx, sub, (pad + 90) * k, (pad + 72) * k, g.font(400, 31), pal.sub);
      if (!flat) text(ctx, 'X', (940 - pad) * k, (pad + 40) * k, g.font(800, 42, BOLD), pal.fg, 'right');
      body.forEach((line, i) => text(ctx, line, geo.bodyX * k, (geo.bodyTop + i * geo.lineHeight + 44) * k, bodyFont, pal.fg));
      mediaPlaceholder(ctx, k, geo.media, geo.mediaRadius);
      if (flat) return;
      const timeY = geo.media.y + geo.media.height + 22;
      text(ctx, str(d, 'time'), pad * k, (timeY + 28) * k, g.font(400, 29), pal.sub);
      const ruleY = timeY + 38 + 24;
      ctx.fillStyle = pal.line;
      ctx.fillRect(pad * k, ruleY * k, (940 - pad * 2) * k, 2 * k);
      const rowY = ruleY + 2 + 24;
      const font = g.font(500, 32);
      const cy = rowY + 22;
      icon(ctx, 'heart', pad * k, (cy - 16) * k, 32 * k, '#f91880', '#f91880');
      text(ctx, str(d, 'likes'), (pad + 46) * k, (cy + 11) * k, font, pal.sub);
      icon(ctx, 'comment', (pad + 250) * k, (cy - 16) * k, 32 * k, pal.sub);
      text(ctx, 'Reply', (pad + 296) * k, (cy + 11) * k, font, pal.sub);
      icon(ctx, 'link', (pad + 520) * k, (cy - 16) * k, 32 * k, pal.sub);
      text(ctx, 'Copy link', (pad + 566) * k, (cy + 11) * k, font, pal.sub);
    },
  };
}

function drawPostX(g: Pen, d: Data): Layout {
  return drawXLike(g, d, 'post-x');
}

function drawPostInstagram(g: Pen, d: Data): Layout {
  const k = g.k;
  const pal = postPalette('post-instagram', str(d, 'theme'));
  const geo = postGeometry('post-instagram', num(d, 'textLines'));
  const name = str(d, 'name');
  const nameFont = g.font(700, 34);
  const bodyFont = g.font(400, 34);
  const lead = `${name} `;
  const lines = Math.max(1, Math.round(num(d, 'textLines')));
  const caption = g.wrap(`${lead}${str(d, 'text')}`, bodyFont, geo.bodyWidth, lines);
  const H = geo.height;
  return {
    height: H * k,
    bleed: 44 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 940 * k, H * k, 30 * k, pal.bg, k);
      // Header: avatar with a ring, username, place and the menu dots.
      const ax = 32 + 38;
      ctx.beginPath();
      ctx.arc(ax * k, 60 * k, 41 * k, 0, Math.PI * 2);
      const ring = ctx.createLinearGradient(ax * k - 40 * k, 100 * k, ax * k + 40 * k, 20 * k);
      ring.addColorStop(0, '#feda75');
      ring.addColorStop(0.5, '#d62976');
      ring.addColorStop(1, '#4f5bd5');
      ctx.fillStyle = ring;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ax * k, 60 * k, 37 * k, 0, Math.PI * 2);
      ctx.fillStyle = pal.bg;
      ctx.fill();
      avatar(ctx, ax * k, 60 * k, 33 * k, str(d, 'accent'), name, k);
      const tx = 32 + 76 + 22;
      const place = str(d, 'location').trim();
      text(ctx, name, tx * k, (place ? 52 : 70) * k, nameFont, pal.fg);
      if (bool(d, 'verified')) badge(ctx, k, (tx + g.width(name, nameFont) + 20) * k, (place ? 41 : 59) * k, 12 * k, '#0095f6');
      if (place) text(ctx, place, tx * k, 88 * k, g.font(400, 26), pal.sub);
      dots(ctx, (940 - 48) * k, 60 * k, 4.5 * k, 14 * k, pal.fg);
      mediaPlaceholder(ctx, k, geo.media, 0);
      // Icons under the picture.
      const iy = geo.media.y + geo.media.height + 24;
      icon(ctx, 'heart', 32 * k, iy * k, 52 * k, pal.fg);
      icon(ctx, 'comment', (32 + 82) * k, iy * k, 52 * k, pal.fg);
      icon(ctx, 'send', (32 + 164) * k, iy * k, 52 * k, pal.fg);
      icon(ctx, 'bookmark', (940 - 32 - 52) * k, iy * k, 52 * k, pal.fg);
      text(ctx, `${str(d, 'likes')} likes`, 32 * k, (iy + 52 + 52) * k, g.font(700, 33), pal.fg);
      caption.forEach((line, i) => {
        const y = (geo.bodyTop + i * geo.lineHeight + 34) * k;
        if (i === 0 && line.startsWith(lead)) {
          text(ctx, name, geo.bodyX * k, y, nameFont, pal.fg);
          text(ctx, line.slice(lead.length), (geo.bodyX + g.width(lead, nameFont)) * k, y, bodyFont, pal.fg);
        } else text(ctx, line, geo.bodyX * k, y, bodyFont, pal.fg);
      });
      text(ctx, str(d, 'time'), 32 * k, (geo.bodyTop + geo.lineHeight * lines + 12 + 28) * k, g.font(400, 24), pal.sub);
    },
  };
}

function drawPostThreads(g: Pen, d: Data): Layout {
  if (bool(d, 'flat')) return drawXLike(g, d, 'post-threads');
  const k = g.k;
  const pal = postPalette('post-threads', str(d, 'theme'));
  const geo = postGeometry('post-threads', num(d, 'textLines'));
  const pad = 40;
  const bodyFont = g.body(400, 38);
  const body = postLines(g, d, bodyFont, geo.bodyWidth);
  const H = geo.height;
  return {
    height: H * k,
    bleed: 44 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 940 * k, H * k, 36 * k, pal.bg, k);
      const name = str(d, 'name');
      avatar(ctx, (pad + 36) * k, (pad + 36) * k, 36 * k, str(d, 'accent'), name, k);
      // The thread line runs down from the avatar beside the text and the picture.
      const lineTop = pad + 36 + 36 + 12;
      const lineBottom = geo.media.y + geo.media.height - 30;
      fillRR(ctx, (pad + 34) * k, lineTop * k, 4 * k, (lineBottom - lineTop) * k, 2 * k, pal.line);
      const nameFont = g.font(700, 34);
      text(ctx, name, geo.bodyX * k, (pad + 34) * k, nameFont, pal.fg);
      if (bool(d, 'verified')) badge(ctx, k, (geo.bodyX + g.width(name, nameFont) + 20) * k, (pad + 23) * k, 12 * k, '#0095f6');
      text(ctx, str(d, 'time'), (940 - pad - 70) * k, (pad + 34) * k, g.font(400, 30), pal.sub, 'right');
      dots(ctx, (940 - pad - 20) * k, (pad + 22) * k, 3.6 * k, 12 * k, pal.sub);
      body.forEach((line, i) => text(ctx, line, geo.bodyX * k, (geo.bodyTop + i * geo.lineHeight + 36) * k, bodyFont, pal.fg));
      mediaPlaceholder(ctx, k, geo.media, geo.mediaRadius);
      const iy = geo.media.y + geo.media.height + 24 + 12;
      const size = 44;
      ['heart', 'comment', 'repost', 'send'].forEach((glyph, i) => icon(ctx, glyph, (geo.bodyX + i * 94) * k, iy * k, size * k, pal.fg));
      text(ctx, `${str(d, 'replies')} replies · ${str(d, 'likes')} likes`, geo.bodyX * k, (iy + size + 46) * k, g.font(400, 30), pal.sub);
    },
  };
}

function drawPostLinkedIn(g: Pen, d: Data): Layout {
  const k = g.k;
  const pal = postPalette('post-linkedin', str(d, 'theme'));
  const flat = bool(d, 'flat');
  const geo = postGeometry('post-linkedin', num(d, 'textLines'), flat);
  const bodyFont = g.body(400, 36);
  const body = postLines(g, d, bodyFont, geo.bodyWidth);
  const H = geo.height;
  const dx = flat ? -16 : 0;
  return {
    height: H * k,
    bleed: 44 * k,
    paint: (ctx) => {
      if (!flat) shadowCard(ctx, 0, 0, 940 * k, H * k, 22 * k, pal.bg, k);
      ctx.save();
      ctx.translate(dx * k, 0);
      avatar(ctx, 76 * k, 72 * k, 44 * k, str(d, 'accent'), str(d, 'name'), k);
      text(ctx, str(d, 'name'), 140 * k, 62 * k, g.font(700, 36), pal.fg);
      const head = g.wrap(str(d, 'headline'), g.font(400, 27), 940 - 140 - 90, 1)[0] ?? '';
      text(ctx, head, 140 * k, 96 * k, g.font(400, 27), pal.sub);
      text(ctx, `${str(d, 'time')} · 🌐`, 140 * k, 126 * k, g.font(400, 25), pal.sub);
      dots(ctx, (940 - 56 - dx) * k, 52 * k, 4 * k, 13 * k, pal.sub);
      ctx.restore();
      body.forEach((line, i) => text(ctx, line, geo.bodyX * k, (geo.bodyTop + i * geo.lineHeight + 38) * k, bodyFont, pal.fg));
      mediaPlaceholder(ctx, k, geo.media, 0);
      if (flat) return;
      const ry = geo.media.y + geo.media.height;
      // Reactions: two round marks, the count and the comments.
      for (const [i, color] of ['#378fe9', '#e0555f'].entries()) {
        ctx.beginPath();
        ctx.arc((40 + 16 + i * 22) * k, (ry + 33) * k, 16 * k, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = pal.bg;
        ctx.lineWidth = 3 * k;
        ctx.stroke();
      }
      text(ctx, str(d, 'reactions'), (40 + 80) * k, (ry + 43) * k, g.font(400, 28), pal.sub);
      text(ctx, str(d, 'comments'), (940 - 40) * k, (ry + 43) * k, g.font(400, 28), pal.sub, 'right');
      ctx.fillStyle = pal.line;
      ctx.fillRect(40 * k, (ry + 64) * k, 860 * k, 2 * k);
      const ay = ry + 64 + 2;
      const actions: Array<[keyof typeof ICONS, string]> = [
        ['thumb', 'Like'],
        ['comment', 'Comment'],
        ['repost', 'Repost'],
        ['send', 'Send'],
      ];
      actions.forEach(([name, label], i) => {
        const cx = 940 / 8 + (i * 940) / 4;
        const font = g.font(600, 27);
        const labelW = g.width(label, font);
        const start = cx - (36 + 12 + labelW) / 2;
        icon(ctx, name, start * k, (ay + 22) * k, 36 * k, pal.sub);
        text(ctx, label, (start + 36 + 12) * k, (ay + 50) * k, font, pal.sub);
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Whole-video frames: a bold hook, podcast, news, quote, phone, glow, terminal, channel and comment layouts
// ---------------------------------------------------------------------------------------------

/** Colours for the whole-video looks: white writing on the dark screens, ink on the light ones. */
function inkOf(d: Data): { light: boolean; fg: string; sub: string; soft: string; chip: string; chipEdge: string } {
  const light = str(d, 'theme') === 'light';
  return light
    ? {
        light,
        fg: '#0f172a',
        sub: 'rgba(15,23,42,0.68)',
        soft: 'rgba(15,23,42,0.55)',
        chip: 'rgba(15,23,42,0.07)',
        chipEdge: 'rgba(15,23,42,0.35)',
      }
    : {
        light,
        fg: '#ffffff',
        sub: 'rgba(255,255,255,0.72)',
        soft: 'rgba(255,255,255,0.55)',
        chip: 'rgba(255,255,255,0.12)',
        chipEdge: 'rgba(255,255,255,0.5)',
      };
}

const SERIF = '"Playfair Display", "Georgia", "Times New Roman", serif';
const MONO = '"Cascadia Mono", "Consolas", "Menlo", "Courier New", monospace';

function drawPostHook(g: Pen, d: Data): Layout {
  const k = g.k;
  const ink = inkOf(d);
  const geo = postGeometry('post-hook', num(d, 'textLines'));
  const font = g.body(800, 60, BOLD);
  const body = postLines(g, d, font, geo.bodyWidth);
  return {
    height: geo.height * k,
    bleed: 20 * k,
    paint: (ctx) => {
      const label = str(d, 'badge').toUpperCase();
      const bf = g.font(800, 30, BOLD);
      const bw = g.width(label, bf) + 60;
      fillRR(ctx, 0, 0, bw * k, 60 * k, 14 * k, str(d, 'accent'));
      text(ctx, label, 30 * k, 42 * k, bf, '#ffffff');
      text(ctx, str(d, 'handle'), 0, 100 * k, g.font(600, 30), ink.sub);
      body.forEach((line, i) => text(ctx, line, 0, (geo.bodyTop + i * geo.lineHeight + 58) * k, font, ink.fg));
      mediaPlaceholder(ctx, k, geo.media, geo.mediaRadius);
    },
  };
}

function drawPostPodcast(g: Pen, d: Data): Layout {
  const k = g.k;
  const ink = inkOf(d);
  const geo = postGeometry('post-podcast', num(d, 'textLines'));
  const font = g.body(800, 54, BOLD);
  const body = postLines(g, d, font, geo.bodyWidth);
  return {
    height: geo.height * k,
    bleed: 20 * k,
    paint: (ctx) => {
      const pf = g.font(800, 24, BOLD);
      const show = str(d, 'show').toUpperCase();
      const ep = str(d, 'episode').toUpperCase();
      const sw = g.width(show, pf) + 44;
      fillRR(ctx, 0, 0, sw * k, 50 * k, 12 * k, ink.chip);
      rr(ctx, 1 * k, 1 * k, (sw - 2) * k, 48 * k, 11 * k);
      ctx.strokeStyle = ink.chipEdge;
      ctx.lineWidth = 2 * k;
      ctx.stroke();
      text(ctx, show, 22 * k, 34 * k, pf, ink.fg);
      const ew = g.width(ep, pf) + 44;
      fillRR(ctx, (sw + 14) * k, 0, ew * k, 50 * k, 12 * k, str(d, 'accent'));
      text(ctx, ep, (sw + 14 + 22) * k, 34 * k, pf, '#06121c');
      text(ctx, str(d, 'hosts'), 0, 96 * k, g.font(500, 30), ink.sub);
      body.forEach((line, i) => text(ctx, line, 0, (geo.bodyTop + i * geo.lineHeight + 52) * k, font, ink.fg));
      mediaPlaceholder(ctx, k, geo.media, geo.mediaRadius);
    },
  };
}

function drawPostNews(g: Pen, d: Data): Layout {
  const k = g.k;
  const ink = inkOf(d);
  const geo = postGeometry('post-news', num(d, 'textLines'));
  const font = g.body(800, 52, BOLD);
  const body = postLines(g, d, font, geo.bodyWidth);
  const red = str(d, 'accent');
  return {
    height: geo.height * k,
    bleed: 20 * k,
    paint: (ctx) => {
      const label = str(d, 'badge').toUpperCase();
      const bf = g.font(800, 28, BOLD);
      const bw = g.width(label, bf) + 78;
      fillRR(ctx, 0, 0, bw * k, 56 * k, 8 * k, red);
      ctx.beginPath();
      ctx.arc(30 * k, 28 * k, 8 * k, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      text(ctx, label, 52 * k, 38 * k, bf, '#ffffff');
      const kicker = str(d, 'kicker').toUpperCase();
      if (kicker) text(ctx, kicker, 940 * k, 38 * k, g.font(700, 26, BOLD), ink.sub, 'right');
      body.forEach((line, i) => text(ctx, line, 0, (geo.bodyTop + i * geo.lineHeight + 50) * k, font, ink.fg));
      ctx.fillStyle = red;
      ctx.fillRect(0, (geo.media.y - 10) * k, 940 * k, 6 * k);
      mediaPlaceholder(ctx, k, geo.media, 0);
      const by = geo.media.y + geo.media.height;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, by * k, 940 * k, 84 * k);
      ctx.fillStyle = red;
      ctx.fillRect(0, by * k, 190 * k, 84 * k);
      text(ctx, 'NEWS', 95 * k, (by + 56) * k, g.font(800, 38, BOLD), '#ffffff', 'center');
      const ticker = g.wrap(str(d, 'ticker').toUpperCase(), g.font(800, 30, BOLD), 940 - 190 - 50, 1)[0] ?? '';
      text(ctx, ticker, 220 * k, (by + 55) * k, g.font(800, 30, BOLD), '#101418');
    },
  };
}

function drawPostQuote(g: Pen, d: Data): Layout {
  const k = g.k;
  const ink = inkOf(d);
  const geo = postGeometry('post-quote', num(d, 'textLines'));
  const font = `italic 500 ${(52 * g.scale * k).toFixed(2)}px ${g.custom || SERIF}`;
  const body = postLines(g, d, font, geo.bodyWidth);
  const accent = str(d, 'accent');
  return {
    height: geo.height * k,
    bleed: 20 * k,
    paint: (ctx) => {
      text(ctx, '“', 12 * k, 190 * k, `700 ${(230 * k).toFixed(1)}px ${SERIF}`, accent);
      body.forEach((line, i) => text(ctx, line, geo.bodyX * k, (geo.bodyTop + i * geo.lineHeight + 52) * k, font, ink.fg));
      const ay = geo.bodyTop + body.length * geo.lineHeight + 36;
      const lead = `— ${str(d, 'author')}`;
      const af = g.font(700, 32);
      text(ctx, lead, geo.bodyX * k, ay * k, af, accent);
      const role = str(d, 'role');
      if (role) text(ctx, role, (geo.bodyX + g.width(lead, af) + 18) * k, ay * k, g.font(400, 28), ink.sub);
      mediaPlaceholder(ctx, k, geo.media, geo.mediaRadius);
    },
  };
}

function drawPostPhone(g: Pen, d: Data): Layout {
  const k = g.k;
  const ink = inkOf(d);
  const geo = postGeometry('post-phone', num(d, 'textLines'));
  const font = g.body(700, 40, BOLD);
  const body = postLines(g, d, font, geo.bodyWidth);
  const H = geo.height;
  return {
    height: H * k,
    bleed: 44 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 940 * k, H * k, 96 * k, '#0b0b10', k);
      rr(ctx, 2 * k, 2 * k, 936 * k, (H - 4) * k, 94 * k);
      ctx.strokeStyle = '#3a3a46';
      ctx.lineWidth = 4 * k;
      ctx.stroke();
      const screen = ctx.createLinearGradient(0, 0, 0, H * k);
      screen.addColorStop(0, ink.light ? shade(str(d, 'accent'), 0.72) : shade(str(d, 'accent'), -0.45));
      screen.addColorStop(1, ink.light ? '#ffffff' : '#14121f');
      fillRR(ctx, 16 * k, 16 * k, 908 * k, (H - 32) * k, 80 * k, screen);
      text(ctx, str(d, 'time'), 84 * k, 66 * k, g.font(700, 32), ink.fg);
      fillRR(ctx, (470 - 95) * k, 24 * k, 190 * k, 52 * k, 26 * k, '#000000');
      // Signal bars and the battery.
      [10, 16, 22, 28].forEach((h, i) => fillRR(ctx, (730 + i * 12) * k, (62 - h) * k, 8 * k, h * k, 2 * k, ink.fg));
      rr(ctx, 800 * k, 40 * k, 56 * k, 26 * k, 8 * k);
      ctx.strokeStyle = ink.sub;
      ctx.lineWidth = 2.5 * k;
      ctx.stroke();
      fillRR(ctx, 804 * k, 44 * k, 44 * k, 18 * k, 5 * k, ink.fg);
      body.forEach((line, i) => text(ctx, line, 470 * k, (geo.bodyTop + i * geo.lineHeight + 44) * k, font, ink.fg, 'center'));
      mediaPlaceholder(ctx, k, geo.media, geo.mediaRadius);
      fillRR(ctx, (470 - 130) * k, (H - 44) * k, 260 * k, 10 * k, 5 * k, ink.sub);
    },
  };
}

function drawPostGlow(g: Pen, d: Data): Layout {
  const k = g.k;
  const ink = inkOf(d);
  const geo = postGeometry('post-glow', num(d, 'textLines'));
  const font = g.body(800, 50, BOLD);
  const body = postLines(g, d, font, geo.bodyWidth);
  const H = geo.height;
  const a = str(d, 'accent');
  const b = str(d, 'accent2');
  return {
    height: H * k,
    bleed: 90 * k,
    paint: (ctx) => {
      ctx.save();
      ctx.shadowColor = a;
      ctx.shadowBlur = 70 * k;
      fillRR(ctx, 0, 0, 940 * k, H * k, 42 * k, ink.light ? 'rgba(255,255,255,0.95)' : 'rgba(26,16,56,0.94)');
      ctx.restore();
      const glass = ctx.createLinearGradient(0, 0, 940 * k, H * k);
      glass.addColorStop(0, 'rgba(255,255,255,0.14)');
      glass.addColorStop(1, 'rgba(255,255,255,0.03)');
      fillRR(ctx, 0, 0, 940 * k, H * k, 42 * k, glass);
      const edge = ctx.createLinearGradient(0, 0, 940 * k, H * k);
      edge.addColorStop(0, a);
      edge.addColorStop(1, b);
      rr(ctx, 2 * k, 2 * k, 936 * k, (H - 4) * k, 40 * k);
      ctx.strokeStyle = edge;
      ctx.lineWidth = 4 * k;
      ctx.stroke();
      const tag = `✦ ${str(d, 'tag')}`;
      const tf = g.font(700, 26);
      fillRR(ctx, 40 * k, 30 * k, (g.width(tag, tf) + 40) * k, 44 * k, 22 * k, ink.chip);
      text(ctx, tag, 60 * k, 60 * k, tf, ink.fg);
      body.forEach((line, i) => text(ctx, line, geo.bodyX * k, (geo.bodyTop + i * geo.lineHeight + 48) * k, font, ink.fg));
      mediaPlaceholder(ctx, k, geo.media, geo.mediaRadius);
    },
  };
}

function drawPostTerminal(g: Pen, d: Data): Layout {
  const k = g.k;
  const ink = inkOf(d);
  const geo = postGeometry('post-terminal', num(d, 'textLines'));
  const mono = (weight: number, size: number): string => `${weight} ${(size * k).toFixed(2)}px ${g.custom || MONO}`;
  const bodyFont = mono(700, 34 * g.scale);
  const body = postLines(g, d, bodyFont, geo.bodyWidth);
  const H = geo.height;
  const accent = ink.light ? shade(str(d, 'accent'), -0.35) : str(d, 'accent');
  return {
    height: H * k,
    bleed: 44 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 940 * k, H * k, 20 * k, ink.light ? '#ffffff' : '#0d1117', k);
      ctx.save();
      rr(ctx, 0, 0, 940 * k, H * k, 20 * k);
      ctx.clip();
      ctx.fillStyle = ink.light ? '#eef0f3' : '#161b22';
      ctx.fillRect(0, 0, 940 * k, 64 * k);
      ctx.restore();
      rr(ctx, 2 * k, 2 * k, 936 * k, (H - 4) * k, 19 * k);
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 3 * k;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => {
        ctx.beginPath();
        ctx.arc((40 + i * 34) * k, 32 * k, 9 * k, 0, Math.PI * 2);
        ctx.fillStyle = c;
        ctx.fill();
      });
      text(ctx, str(d, 'title'), 470 * k, 41 * k, mono(500, 24), ink.light ? '#57606a' : '#8b949e', 'center');
      text(ctx, '$', geo.bodyX * k, 104 * k, mono(600, 28), accent);
      text(ctx, str(d, 'command'), (geo.bodyX + 36) * k, 104 * k, mono(500, 28), ink.light ? '#1f2328' : '#e6edf3');
      body.forEach((line, i) => text(ctx, line, geo.bodyX * k, (geo.bodyTop + 12 + i * geo.lineHeight + 38) * k, bodyFont, accent));
      mediaPlaceholder(ctx, k, geo.media, geo.mediaRadius);
    },
  };
}

function drawPostYouTube(g: Pen, d: Data): Layout {
  const k = g.k;
  const ink = inkOf(d);
  const geo = postGeometry('post-youtube', num(d, 'textLines'));
  const font = g.body(800, 50, BOLD);
  const body = postLines(g, d, font, geo.bodyWidth);
  return {
    height: geo.height * k,
    bleed: 20 * k,
    paint: (ctx) => {
      avatar(ctx, 46 * k, 46 * k, 46 * k, str(d, 'accent'), str(d, 'channel'), k);
      text(ctx, str(d, 'channel'), 112 * k, 44 * k, g.font(700, 36), ink.fg);
      text(ctx, str(d, 'handle'), 112 * k, 84 * k, g.font(400, 27), ink.sub);
      const label = str(d, 'badge').toUpperCase();
      if (label) {
        const bf = g.font(800, 24, BOLD);
        const w = g.width(label, bf) + 36;
        fillRR(ctx, (940 - w) * k, 20 * k, w * k, 46 * k, 10 * k, '#ff0000');
        text(ctx, label, (940 - w / 2) * k, 52 * k, bf, '#ffffff', 'center');
      }
      body.forEach((line, i) => text(ctx, line, 0, (geo.bodyTop + i * geo.lineHeight + 48) * k, font, ink.fg));
      mediaPlaceholder(ctx, k, geo.media, geo.mediaRadius);
    },
  };
}

function drawPostComment(g: Pen, d: Data): Layout {
  const k = g.k;
  const ink = inkOf(d);
  const geo = postGeometry('post-comment', num(d, 'textLines'));
  const font = g.body(500, 32);
  const body = postLines(g, d, font, geo.bodyWidth);
  const stickerH = geo.bodyTop + geo.lineHeight * Math.max(1, Math.round(num(d, 'textLines'))) + 30;
  return {
    height: geo.height * k,
    bleed: 44 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, 940 * k, stickerH * k, 34 * k, ink.light ? 'rgba(255,255,255,0.97)' : 'rgba(17,24,39,0.94)', k);
      rr(ctx, 1 * k, 1 * k, 938 * k, (stickerH - 2) * k, 33 * k);
      ctx.strokeStyle = ink.light ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 2 * k;
      ctx.stroke();
      text(ctx, str(d, 'label').toUpperCase(), 40 * k, 44 * k, g.font(700, 22), ink.soft);
      avatar(ctx, 70 * k, 92 * k, 32 * k, str(d, 'accent'), str(d, 'name'), k);
      const nf = g.font(700, 30);
      const name = str(d, 'name');
      text(ctx, name, 120 * k, 88 * k, nf, ink.fg);
      if (bool(d, 'verified')) badge(ctx, k, (120 + g.width(name, nf) + 22) * k, 78 * k, 12 * k, '#3b9cff');
      icon(ctx, 'heart', (940 - 40 - 28 - g.width(str(d, 'likes'), g.font(600, 28)) - 10) * k, 64 * k, 28 * k, '#ff3b5c', '#ff3b5c');
      text(ctx, str(d, 'likes'), (940 - 40) * k, 88 * k, g.font(600, 28), ink.fg, 'right');
      body.forEach((line, i) => text(ctx, line, geo.bodyX * k, (geo.bodyTop + i * geo.lineHeight + 34) * k, font, ink.fg));
      mediaPlaceholder(ctx, k, geo.media, geo.mediaRadius);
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

// ---------------------------------------------------------------------------------------------
// Graphics: follow and subscribe prompts, reviews and data
// ---------------------------------------------------------------------------------------------

const THUMB =
  'M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z';
const BELL =
  'M12 22c1.1 0 2-.9 2-2h-4c0 1.1.89 2 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z';
const CHECK = 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z';

/** Draws a 24-unit icon path centred at (cx, cy), `size` pixels tall. */
function pathIcon(ctx: Ctx, path: string, cx: number, cy: number, size: number, color: string): void {
  ctx.save();
  const s = size / 24;
  ctx.translate(cx - 12 * s, cy - 12 * s);
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.fill(new Path2D(path));
  ctx.restore();
}

function star(ctx: Ctx, cx: number, cy: number, r: number, fill: string): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? r : r * 0.45;
    ctx.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/** The colours of a graphic: a card in the light or dark look, or "clear" (no card: white lettering with a shadow). */
function graphicPalette(theme: string): Palette & { clear: boolean } {
  if (theme === 'clear')
    return {
      bg: '',
      fg: '#ffffff',
      sub: 'rgba(255,255,255,0.82)',
      line: 'rgba(255,255,255,0.35)',
      chip: 'rgba(255,255,255,0.22)',
      clear: true,
    };
  return { ...palette(theme), clear: false };
}

/** A graphic that sits on a card (or on nothing, when it is "clear"). */
function graphicCard(ctx: Ctx, pal: Palette & { clear: boolean }, w: number, h: number, r: number, k: number): void {
  if (pal.clear) {
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 16 * k;
    ctx.shadowOffsetY = 3 * k;
  } else shadowCard(ctx, 0, 0, w * k, h * k, r * k, pal.bg, k);
}

function drawFollow(g: Pen, d: Data): Layout {
  const pal = palette(str(d, 'theme'));
  const k = g.k;
  const W = 880;
  const h = 164;
  const accent = str(d, 'accent') || '#8b5cf6';
  const following = str(d, 'state') !== 'follow';
  return {
    height: h * k,
    bleed: 40 * k,
    paint: (ctx) => {
      shadowCard(ctx, 0, 0, W * k, h * k, (h / 2) * k, pal.bg, k);
      avatar(ctx, 82 * k, (h / 2) * k, 52 * k, accent, str(d, 'name'), k);
      const nameFont = g.font(700, 38);
      text(ctx, str(d, 'name'), 160 * k, 70 * k, nameFont, pal.fg);
      if (bool(d, 'verified')) {
        const bx = 160 + g.width(str(d, 'name'), nameFont) + 26;
        ctx.beginPath();
        ctx.arc(bx * k, 56 * k, 17 * k, 0, Math.PI * 2);
        ctx.fillStyle = '#1d9bf0';
        ctx.fill();
        pathIcon(ctx, CHECK, bx * k, 56 * k, 22 * k, '#ffffff');
      }
      text(ctx, `${str(d, 'handle')}  ·  ${str(d, 'followers')}`, 160 * k, 114 * k, g.font(500, 28), pal.sub);
      const bw = following ? 210 : 170;
      const bx = W - 36 - bw;
      if (following) {
        fillRR(ctx, bx * k, (h / 2 - 34) * k, bw * k, 68 * k, 34 * k, pal.chip);
        ctx.lineWidth = 2 * k;
        ctx.strokeStyle = pal.line;
        rr(ctx, bx * k, (h / 2 - 34) * k, bw * k, 68 * k, 34 * k);
        ctx.stroke();
        text(ctx, 'Following', (bx + bw / 2) * k, (h / 2 + 11) * k, g.font(700, 31), pal.fg, 'center');
      } else {
        fillRR(ctx, bx * k, (h / 2 - 34) * k, bw * k, 68 * k, 34 * k, '#1d9bf0');
        text(ctx, 'Follow', (bx + bw / 2) * k, (h / 2 + 11) * k, g.font(700, 31), '#ffffff', 'center');
      }
    },
  };
}

/** How far the subscribe button has been pressed at time t: 0 not yet, 1 done (it dips and turns grey over a short while). */
function pressedAt(d: Data, t: number, dur: number): number {
  if (!bool(d, 'press')) return 0;
  const at = Math.min(1.4, dur * 0.4);
  return clamp01((t - at) / 0.35);
}

function drawSubscribe(g: Pen, d: Data, t: number, dur: number): Layout {
  const pal = palette(str(d, 'theme'));
  const k = g.k;
  const variant = str(d, 'variant');
  const accent = str(d, 'accent') || '#e5192b';
  const done = pressedAt(d, t, dur);
  const label = str(d, 'label') || 'SUBSCRIBE';
  const doneLabel = 'SUBSCRIBED';
  const dim = pal.chip;
  const W = 880;
  const widths: Record<string, number> = { card: 880, like: 880, bar: 640, button: 560 };
  const heights: Record<string, number> = { card: 164, like: 140, bar: 120, button: 128 };
  const w = widths[variant] ?? 880;
  const h = heights[variant] ?? 164;
  const ox = (W - w) / 2;

  /** The button: red until pressed, then grey with a tick; a small dip as it is pressed. */
  const button = (ctx: Ctx, x: number, y: number, bw: number, bh: number, bell: boolean): void => {
    const dip = done > 0 && done < 1 ? 1 - 0.07 * Math.sin(done * Math.PI) : 1;
    ctx.save();
    ctx.translate((x + bw / 2) * k, (y + bh / 2) * k);
    ctx.scale(dip, dip);
    ctx.translate(-(x + bw / 2) * k, -(y + bh / 2) * k);
    const pressed = done >= 0.5;
    fillRR(ctx, x * k, y * k, bw * k, bh * k, (bh / 2) * k, pressed ? dim : accent);
    const fg = pressed ? pal.fg : '#ffffff';
    // The words are made smaller until they fit the button (a long label, or "SUBSCRIBED" on a short one).
    const room = bw - (pressed ? 100 : 56);
    let fs = bh * 0.4;
    while (fs > 16 && g.width(pressed ? doneLabel : label, g.font(800, fs, BOLD)) > room) fs -= 1.5;
    const font = g.font(800, fs, BOLD);
    if (bell && !pressed) {
      text(ctx, label, (x + bw / 2) * k, (y + bh / 2 + bh * 0.14) * k, font, fg, 'center');
    } else if (pressed) {
      pathIcon(ctx, CHECK, (x + 34) * k, (y + bh / 2) * k, bh * 0.44 * k, fg);
      text(ctx, doneLabel, (x + bw / 2 + 14) * k, (y + bh / 2 + bh * 0.14) * k, font, fg, 'center');
    } else text(ctx, label, (x + bw / 2) * k, (y + bh / 2 + bh * 0.14) * k, font, fg, 'center');
    ctx.restore();
  };
  const bellIcon = (ctx: Ctx, cx: number, cy: number, r: number): void => {
    ctx.beginPath();
    ctx.arc(cx * k, cy * k, r * k, 0, Math.PI * 2);
    ctx.fillStyle = dim;
    ctx.fill();
    ctx.save();
    // A short ring once the channel is subscribed.
    if (done > 0.5) {
      ctx.translate(cx * k, (cy - r * 0.4) * k);
      ctx.rotate(Math.sin(Math.min(1, (done - 0.5) * 2) * Math.PI * 4) * 0.28 * (1 - Math.min(1, (done - 0.5) * 2)));
      ctx.translate(-cx * k, -(cy - r * 0.4) * k);
    }
    pathIcon(ctx, BELL, cx * k, cy * k, r * 1.05 * k, done >= 0.5 ? accent : pal.fg);
    ctx.restore();
  };

  return {
    height: h * k,
    bleed: 40 * k,
    paint: (ctx) => {
      ctx.save();
      ctx.translate(ox * k, 0);
      shadowCard(ctx, 0, 0, w * k, h * k, (h / 2) * k, pal.bg, k);
      if (variant === 'button') {
        // Only the button, on a card of its own.
        button(ctx, 26, 22, w - 52, h - 44, false);
      } else if (variant === 'bar') {
        pathIcon(ctx, THUMB, 66 * k, (h / 2) * k, 40 * k, pal.fg);
        button(ctx, 120, 20, 330, h - 40, true);
        bellIcon(ctx, w - 66, h / 2, 34);
      } else if (variant === 'like') {
        ctx.beginPath();
        ctx.arc(70 * k, (h / 2) * k, 38 * k, 0, Math.PI * 2);
        ctx.fillStyle = dim;
        ctx.fill();
        pathIcon(ctx, THUMB, 70 * k, (h / 2) * k, 38 * k, pal.fg);
        avatar(ctx, 168 * k, (h / 2) * k, 38 * k, accent, str(d, 'channel'), k);
        text(ctx, str(d, 'channel'), 226 * k, (h / 2 - 4) * k, g.font(700, 34), pal.fg);
        text(ctx, str(d, 'subs'), 226 * k, (h / 2 + 34) * k, g.font(500, 26), pal.sub);
        button(ctx, w - 66 - 310 - 46, 28, 310, h - 56, true);
        bellIcon(ctx, w - 66, h / 2, 30);
      } else {
        avatar(ctx, 86 * k, (h / 2) * k, 54 * k, accent, str(d, 'channel'), k);
        text(ctx, str(d, 'channel'), 164 * k, (h / 2 - 6) * k, g.font(700, 38), pal.fg);
        text(ctx, str(d, 'subs'), 164 * k, (h / 2 + 36) * k, g.font(500, 27), pal.sub);
        button(ctx, w - 70 - 74 - 290, 38, 290, h - 76, true);
        bellIcon(ctx, w - 74, h / 2, 34);
      }
      ctx.restore();
    },
  };
}

/** Wraps a review's words and works out how tall each look is, so the card fits whatever is written. */
function drawReview(g: Pen, d: Data): Layout {
  const variant = str(d, 'variant');
  const theme = str(d, 'theme');
  const pal = palette(theme);
  const accent = str(d, 'accent') || '#f5b301';
  const k = g.k;
  const W = 900;
  const pad = variant === 'quote' ? 64 : 48;
  const stars = Math.round(num(d, 'stars'));
  const big = variant === 'quote';
  const bodyFont = big ? g.font(700, 54, BOLD) : g.font(500, 38);
  const lineH = big ? 72 : 54;
  const inner = W - pad * 2 - (variant === 'quote' ? 14 : 0);
  const lines = g.wrap(str(d, 'text'), bodyFont, inner);
  const starsH = stars > 0 ? 62 : 0;
  const who = 96;
  const topGap = big ? 100 : 0;
  const tail = variant === 'bubble' ? 30 : 0;
  const bubbleH = pad + topGap + starsH + lines.length * lineH + 20 + 2 + 28 + who - 20 + pad - 28;
  const h = variant === 'bubble' ? bubbleH + tail : bubbleH;
  const cardH = bubbleH;
  const glass = variant === 'glass';
  const fg = glass ? '#ffffff' : pal.fg;
  const sub = glass ? 'rgba(255,255,255,0.78)' : pal.sub;
  return {
    height: h * k,
    bleed: 44 * k,
    paint: (ctx) => {
      if (glass) {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.35)';
        ctx.shadowBlur = 40 * k;
        ctx.shadowOffsetY = 12 * k;
        const grad = ctx.createLinearGradient(0, 0, W * k, cardH * k);
        grad.addColorStop(0, 'rgba(40,44,60,0.62)');
        grad.addColorStop(1, 'rgba(20,22,34,0.46)');
        fillRR(ctx, 0, 0, W * k, cardH * k, 40 * k, grad);
        ctx.restore();
        ctx.lineWidth = 2.5 * k;
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        rr(ctx, 0, 0, W * k, cardH * k, 40 * k);
        ctx.stroke();
      } else {
        shadowCard(ctx, 0, 0, W * k, cardH * k, (big ? 28 : 40) * k, pal.bg, k);
        if (big) fillRR(ctx, 0, 0, 16 * k, cardH * k, 8 * k, accent);
      }
      let y = pad;
      if (big) {
        text(ctx, '“', pad * k, (y + 96) * k, g.font(800, 170, BOLD), accent);
        y += topGap;
      }
      if (stars > 0) {
        for (let i = 0; i < 5; i++)
          star(ctx, (pad + 24 + i * 56) * k, (y + 26) * k, 24 * k, i < stars ? accent : glass ? 'rgba(255,255,255,0.3)' : pal.chip);
        y += starsH;
      }
      lines.forEach((line, i) => text(ctx, line, (pad + (big ? 14 : 0)) * k, (y + 40 + i * lineH) * k, bodyFont, fg));
      y += lines.length * lineH;
      const name = str(d, 'name');
      const role = str(d, 'role');
      const who2 = y + 20 + 28 + 36;
      const ax = pad - 6 + (big ? 14 : 0);
      if (variant === 'bubble') {
        ctx.beginPath();
        ctx.moveTo(70 * k, (bubbleH - 2) * k);
        ctx.lineTo(112 * k, (bubbleH - 2) * k);
        ctx.lineTo(80 * k, (bubbleH + tail) * k);
        ctx.closePath();
        ctx.fillStyle = pal.bg;
        ctx.fill();
      }
      if (!glass) {
        ctx.fillStyle = pal.line;
        ctx.fillRect(pad * k, (y + 14) * k, (W - pad * 2) * k, 2 * k);
      }
      avatar(ctx, (ax + 30) * k, (who2 - 6) * k, 30 * k, accent, name, k);
      const tx = ax + 84;
      text(ctx, name, tx * k, (who2 - 6) * k, g.font(700, 33), fg);
      if (role) text(ctx, role, tx * k, (who2 + 28) * k, g.font(500, 26), sub);
    },
  };
}

/** A 0–1 number that grows over `seconds` (the whole thing at once when that is 0). */
function grow(d: Data, t: number, delay = 0): number {
  const s = num(d, 'seconds');
  return s <= 0 ? 1 : easeOut((t - delay) / s);
}

function drawBigNumber(g: Pen, d: Data, t: number): Layout {
  const pal = graphicPalette(str(d, 'theme'));
  const k = g.k;
  const W = 900;
  // At least as many decimals as the number that was typed has (1.8 is never shown as 2).
  const typed = String(num(d, 'value')).split('.')[1]?.length ?? 0;
  const decimals = Math.min(3, Math.max(Math.round(num(d, 'decimals')), typed));
  const v = num(d, 'value') * grow(d, t);
  const shown = `${str(d, 'prefix')}${v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${str(d, 'suffix')}`;
  const label = g.wrap(str(d, 'label'), g.font(600, 42), W - 100, 3);
  let size = 200;
  const widest = (): number => g.width(shown, g.font(800, size, BOLD));
  while (size > 70 && widest() > W - 80) size -= 6;
  const h = 70 + size * 0.8 + (label.length ? 30 + label.length * 56 : 0) + 56;
  const accent = str(d, 'accent') || '#37d67a';
  return {
    height: h * k,
    bleed: 44 * k,
    paint: (ctx) => {
      graphicCard(ctx, pal, W, h, 44, k);
      text(ctx, shown, (W / 2) * k, (70 + size * 0.78) * k, g.font(800, size, BOLD), accent, 'center');
      label.forEach((line, i) =>
        text(ctx, line, (W / 2) * k, (70 + size * 0.78 + 30 + 40 + i * 56) * k, g.font(600, 42), pal.sub, 'center'),
      );
    },
  };
}

function drawPercent(g: Pen, d: Data, t: number): Layout {
  const pal = graphicPalette(str(d, 'theme'));
  const k = g.k;
  const W = 900;
  const pct = Math.min(100, Math.max(0, num(d, 'value')));
  const frac = (pct / 100) * grow(d, t);
  const label = g.wrap(str(d, 'label'), g.font(600, 40), W - 100 - 260, 2);
  const h = 56 + Math.max(110, label.length * 52) + 70 + 56;
  const accent = str(d, 'accent') || '#3b9cff';
  return {
    height: h * k,
    bleed: 44 * k,
    paint: (ctx) => {
      graphicCard(ctx, pal, W, h, 40, k);
      label.forEach((line, i) => text(ctx, line, 50 * k, (56 + 60 + i * 52) * k, g.font(600, 40), pal.fg));
      text(ctx, `${Math.round(pct * grow(d, t))}%`, (W - 50) * k, (56 + 80) * k, g.font(800, 104, BOLD), accent, 'right');
      const y = h - 56 - 52;
      fillRR(ctx, 50 * k, y * k, (W - 100) * k, 52 * k, 26 * k, pal.chip);
      if (frac > 0.002) fillRR(ctx, 50 * k, y * k, Math.max(52, (W - 100) * frac) * k, 52 * k, 26 * k, accent);
    },
  };
}

function drawBars(g: Pen, d: Data, t: number): Layout {
  const pal = graphicPalette(str(d, 'theme'));
  const k = g.k;
  const W = 900;
  const rows = list(d, 'items')
    .map((line) => {
      const i = line.lastIndexOf(':');
      const label = (i < 0 ? line : line.slice(0, i)).trim();
      const value = Number.parseFloat(i < 0 ? '' : line.slice(i + 1));
      return { label, value: Number.isFinite(value) ? Math.max(0, value) : 0 };
    })
    .filter((r) => r.label || r.value)
    .slice(0, 8);
  const title = str(d, 'title').trim();
  const chartH = 380;
  const top = title ? 56 + 66 : 56;
  const h = top + chartH + 50 + 56;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const accent = str(d, 'accent') || '#ff7a3d';
  const n = Math.max(1, rows.length);
  const gap = 26;
  const bw = Math.min(110, (W - 100 - gap * (n - 1)) / n);
  const total = bw * n + gap * (n - 1);
  const x0 = (W - total) / 2;
  const base = top + chartH;
  return {
    height: h * k,
    bleed: 44 * k,
    paint: (ctx) => {
      graphicCard(ctx, pal, W, h, 40, k);
      if (title) text(ctx, title, 50 * k, (56 + 40) * k, g.font(700, 42), pal.fg);
      ctx.fillStyle = pal.line;
      ctx.fillRect(40 * k, base * k, (W - 80) * k, 2.5 * k);
      rows.forEach((r, i) => {
        const bh = Math.max(6, (r.value / max) * (chartH - 52) * grow(d, t, i * 0.12));
        const x = x0 + i * (bw + gap);
        const top2 = base - bh;
        const hot = r.value === max;
        fillRR(ctx, x * k, top2 * k, bw * k, bh * k, Math.min(18, bw / 3) * k, hot ? accent : shade(accent, pal.clear ? 0.1 : 0.35));
        text(ctx, String(Math.round(r.value * grow(d, t, i * 0.12))), (x + bw / 2) * k, (top2 - 14) * k, g.font(700, 32), pal.fg, 'center');
        text(ctx, r.label, (x + bw / 2) * k, (base + 42) * k, g.font(500, 28), pal.sub, 'center');
      });
    },
  };
}

function drawGauge(g: Pen, d: Data, t: number): Layout {
  const pal = graphicPalette(str(d, 'theme'));
  const k = g.k;
  const W = 800;
  const pct = Math.min(100, Math.max(0, num(d, 'value')));
  const frac = (pct / 100) * grow(d, t);
  const label = g.wrap(str(d, 'label'), g.font(600, 40), W - 120, 2);
  const R = 270;
  const cx = W / 2;
  const cy = 70 + R;
  const h = cy + 46 + 30 + label.length * 52 + 40;
  const accent = str(d, 'accent') || '#ffcc33';
  const shownValue = `${Math.round(pct * grow(d, t))}${str(d, 'suffix')}`;
  return {
    height: h * k,
    bleed: 44 * k,
    paint: (ctx) => {
      graphicCard(ctx, pal, W, h, 44, k);
      ctx.lineCap = 'round';
      ctx.lineWidth = 56 * k;
      ctx.strokeStyle = pal.chip;
      ctx.beginPath();
      ctx.arc(cx * k, cy * k, (R - 40) * k, Math.PI, Math.PI * 2);
      ctx.stroke();
      if (frac > 0.003) {
        ctx.strokeStyle = accent;
        ctx.beginPath();
        ctx.arc(cx * k, cy * k, (R - 40) * k, Math.PI, Math.PI + Math.PI * frac);
        ctx.stroke();
      }
      text(ctx, shownValue, cx * k, (cy - 12) * k, g.font(800, 120, BOLD), pal.fg, 'center');
      label.forEach((line, i) => text(ctx, line, cx * k, (cy + 56 + i * 52) * k, g.font(600, 40), pal.sub, 'center'));
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Headline
// ---------------------------------------------------------------------------------------------

const HEAD_SERIF = `"Playfair Display", Georgia, "Times New Roman", serif`;
const CONDENSED = `"Oswald", "Anton", "Arial Narrow", sans-serif`;
const POSTER = `"Anton", "Oswald", Impact, sans-serif`;
const SCRIPT = `"Dancing Script", "Caveat", cursive`;

interface HeadlineRow {
  text: string;
  weight: number;
  size: number;
  family: string;
  color: string;
  italic?: boolean;
  /** Extra room between letters, in em. */
  spacing?: number;
  upper?: boolean;
  /** Room above the row, units. */
  gap: number;
  lineH: number;
}

/**
 * A headline of up to three lines, each with its own size: a small lead-in, a big middle and a small tail ("The / beauty /
 * of slowing down"). The look sets the fonts and the decoration; the words and colours are the user's.
 */
function drawHeadline(g: Pen, d: Data): Layout {
  const k = g.k;
  const look = str(d, 'variant');
  const color = str(d, 'color');
  const accent = str(d, 'accent');
  const scale = Math.min(1.4, Math.max(0.6, (num(d, 'textSize') || 100) / 100));
  const W = 900;
  const maxW = 840;
  const dark = '#101114';
  const lines = [str(d, 'line1'), str(d, 'line2'), str(d, 'line3')].map((s) => s.trim());
  const [a, b, c] = lines as [string, string, string];

  const rows: HeadlineRow[] = [];
  const add = (r: Omit<HeadlineRow, 'gap' | 'lineH'> & { gap?: number; lineH?: number }): void => {
    if (!r.text) return;
    rows.push({ ...r, gap: rows.length ? (r.gap ?? 14) : 0, lineH: r.lineH ?? 1.08 });
  };
  switch (look) {
    case 'statement':
      add({ text: a, weight: 600, size: 66, family: CONDENSED, color });
      add({ text: b, weight: 700, size: 168, family: CONDENSED, color, lineH: 0.98, gap: 6 });
      add({ text: c, weight: 600, size: 66, family: CONDENSED, color });
      break;
    case 'classic':
      // One block of words, each line on its own bar.
      add({ text: lines.filter(Boolean).join(' ').toUpperCase(), weight: 800, size: 76, family: BOLD, color, lineH: 1.32 });
      break;
    case 'stack':
      add({ text: a.toUpperCase(), weight: 700, size: 46, family: BOLD, color: accent, spacing: 0.3 });
      add({ text: b.toUpperCase(), weight: 400, size: 190, family: POSTER, color, lineH: 1, gap: 10 });
      add({ text: c, weight: 600, size: 58, family: BOLD, color });
      break;
    case 'script':
      add({ text: a, weight: 700, size: 128, family: SCRIPT, color: accent, lineH: 0.95 });
      add({ text: b.toUpperCase(), weight: 900, size: 150, family: BOLD, color, lineH: 1, gap: -6 });
      add({ text: c, weight: 600, size: 58, family: BOLD, color });
      break;
    case 'boxed':
      add({ text: a.toUpperCase(), weight: 800, size: 40, family: BOLD, color: accent, spacing: 0.22 });
      add({ text: b, weight: 800, size: 96, family: BOLD, color: dark, lineH: 1.08, gap: 16 });
      add({ text: c, weight: 500, size: 50, family: BOLD, color: '#4a4f57' });
      break;
    default:
      add({ text: a, weight: 500, size: 84, family: HEAD_SERIF, color });
      add({ text: b, weight: 600, size: 190, family: HEAD_SERIF, color, lineH: 1, gap: -6 });
      add({ text: c, weight: 500, size: 78, family: HEAD_SERIF, color });
  }

  const pad = look === 'boxed' ? 52 : 0;
  const width = maxW - pad * 2;
  const fontOf = (r: HeadlineRow, size: number): string =>
    `${r.italic ? 'italic ' : ''}${r.weight} ${(size * k).toFixed(2)}px ${g.custom || r.family}`;
  const spacingPx = (r: HeadlineRow, size: number): string => `${((r.spacing ?? 0) * size * k).toFixed(2)}px`;
  const measured = rows.map((r) => {
    let size = r.size * scale;
    const spaced = (): void => {
      g.m.letterSpacing = spacingPx(r, size);
    };
    let wrapped = g.wrap(r.text, fontOf(r, size), width);
    // A line that is too wide for the card is made smaller until it fits (a long word on its own is not wrapped).
    for (let i = 0; i < 12; i++) {
      spaced();
      g.m.font = fontOf(r, size);
      const widest = Math.max(...wrapped.map((s) => g.m.measureText(s).width / k));
      if (widest <= width + 0.5) break;
      size *= Math.max(0.5, (width / widest) * 0.99);
      wrapped = g.wrap(r.text, fontOf(r, size), width);
    }
    g.m.letterSpacing = '0px';
    return { r, size, wrapped, h: wrapped.length * size * r.lineH };
  });

  let top = pad;
  const placed = measured.map((m) => {
    top += m.r.gap * scale;
    const y = top;
    top += m.h;
    return { ...m, y };
  });
  const height = top + pad;
  const bleed = 60 * k;

  return {
    height: height * k,
    bleed,
    paint: (ctx) => {
      if (look === 'boxed') shadowCard(ctx, 0, 0, W * k, height * k, 36 * k, '#ffffff', k);
      for (const m of placed) {
        const { r, size } = m;
        ctx.font = fontOf(r, size);
        ctx.letterSpacing = spacingPx(r, size);
        ctx.textAlign = 'center';
        m.wrapped.forEach((line, i) => {
          const base = (m.y + i * size * r.lineH + size * (0.5 + r.lineH * 0.3)) * k;
          const x = (W / 2) * k + ((r.spacing ?? 0) * size * k) / 2;
          if (look === 'classic') {
            const w = ctx.measureText(line).width;
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.3)';
            ctx.shadowBlur = 14 * k;
            ctx.shadowOffsetY = 4 * k;
            fillRR(ctx, x - w / 2 - 18 * k, base - size * 0.86 * k, w + 36 * k, size * 1.12 * k, 14 * k, accent);
            ctx.restore();
          }
          ctx.save();
          if (look !== 'boxed' && look !== 'classic') {
            ctx.shadowColor = 'rgba(0,0,0,0.5)';
            ctx.shadowBlur = 18 * k;
            ctx.shadowOffsetY = 4 * k;
          }
          ctx.fillStyle = r.color;
          ctx.fillText(line, x, base);
          ctx.restore();
        });
      }
      ctx.letterSpacing = '0px';
    },
  };
}

/** The corners of a regular outline, stretched to fill a w × h box. */
function fitted(points: Array<[number, number]>, w: number, h: number): Array<[number, number]> {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return points.map(([x, y]) => [((x - x0) / (x1 - x0)) * w, ((y - y0) / (y1 - y0)) * h]);
}

/** Points on a circle, the first at the top; `inner` makes every second one a star's notch. */
function ring(sides: number, inner = 1): Array<[number, number]> {
  const n = inner === 1 ? sides : sides * 2;
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const radius = i % 2 === 1 ? inner : 1;
    return [Math.cos(a) * radius, Math.sin(a) * radius];
  });
}

function shapePath(shape: string, w: number, h: number, radius: number): Path2D {
  const p = new Path2D();
  const polygon = (points: Array<[number, number]>): Path2D => {
    points.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
    p.closePath();
    return p;
  };
  const r = Math.min(radius, w / 2, h / 2);
  switch (shape) {
    case 'ellipse':
      p.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      return p;
    case 'triangle':
      return polygon([
        [w / 2, 0],
        [w, h],
        [0, h],
      ]);
    case 'diamond':
      return polygon(fitted(ring(4), w, h));
    case 'pentagon':
      return polygon(fitted(ring(5), w, h));
    case 'hexagon':
      return polygon([
        [w * 0.25, 0],
        [w * 0.75, 0],
        [w, h / 2],
        [w * 0.75, h],
        [w * 0.25, h],
        [0, h / 2],
      ]);
    case 'star':
      return polygon(fitted(ring(5, 0.45), w, h));
    case 'heart':
      p.moveTo(w / 2, h);
      p.bezierCurveTo(w * 0.1, h * 0.7, 0, h * 0.5, 0, h * 0.28);
      p.bezierCurveTo(0, h * 0.1, w * 0.12, 0, w * 0.27, 0);
      p.bezierCurveTo(w * 0.38, 0, w * 0.47, h * 0.07, w / 2, h * 0.18);
      p.bezierCurveTo(w * 0.53, h * 0.07, w * 0.62, 0, w * 0.73, 0);
      p.bezierCurveTo(w * 0.88, 0, w, h * 0.1, w, h * 0.28);
      p.bezierCurveTo(w, h * 0.5, w * 0.9, h * 0.7, w / 2, h);
      p.closePath();
      return p;
    case 'arrow': {
      const head = Math.min(h, w * 0.6);
      return polygon([
        [0, h * 0.3],
        [w - head, h * 0.3],
        [w - head, 0],
        [w, h / 2],
        [w - head, h],
        [w - head, h * 0.7],
        [0, h * 0.7],
      ]);
    }
    case 'line':
      p.roundRect(0, 0, w, h, Math.min(w, h) / 2);
      return p;
    case 'bubble': {
      // The body, with a tail pointing down to the left.
      const body = h * 0.8;
      const c = Math.min(radius, w / 2, body / 2);
      p.moveTo(c, 0);
      p.arcTo(w, 0, w, body, c);
      p.arcTo(w, body, 0, body, c);
      p.lineTo(Math.max(c, w * 0.36), body);
      p.lineTo(w * 0.14, h);
      p.lineTo(Math.max(c, w * 0.2), body);
      p.arcTo(0, body, 0, 0, c);
      p.arcTo(0, 0, w, 0, c);
      p.closePath();
      return p;
    }
    default:
      p.roundRect(0, 0, w, h, r);
      return p;
  }
}

/** A colour, or a gradient across a w × h box, as something a canvas can fill or stroke with. */
function paintFor(ctx: Ctx, value: string, w: number, h: number): string | CanvasGradient {
  const grad = parseGradient(value);
  if (!grad) return value;
  const line = gradientLine(grad.angle, w, h);
  const out = ctx.createLinearGradient(line.x0, line.y0, line.x1, line.y1);
  out.addColorStop(0, grad.from);
  out.addColorStop(1, grad.to);
  return out;
}

function drawShape(g: Pen, d: Data): Layout {
  const height = Math.max(2, g.u(num(d, 'height')));
  const filled = bool(d, 'filled');
  // With neither a fill nor an outline there would be nothing to see.
  const outline = num(d, 'outline') || (filled ? 0 : 8);
  return {
    height,
    bleed: 2,
    paint: (ctx) => {
      const path = shapePath(str(d, 'shape'), g.W, height, g.u(num(d, 'radius')));
      if (filled) {
        ctx.fillStyle = paintFor(ctx, str(d, 'fill'), g.W, height);
        ctx.fill(path);
      }
      if (outline > 0) {
        // Inside the edge, so the shape stays the size it was drawn.
        ctx.save();
        ctx.clip(path);
        ctx.strokeStyle = paintFor(ctx, str(d, 'outlineColor'), g.W, height);
        ctx.lineWidth = g.u(outline) * 2;
        ctx.stroke(path);
        ctx.restore();
      }
    },
  };
}

const DRAWERS: Record<string, Drawer> = {
  shape: drawShape,
  tweet: drawTweet,
  'post-x': drawPostX,
  'post-instagram': drawPostInstagram,
  'post-threads': drawPostThreads,
  'post-linkedin': drawPostLinkedIn,
  'post-hook': drawPostHook,
  'post-podcast': drawPostPodcast,
  'post-news': drawPostNews,
  'post-quote': drawPostQuote,
  'post-phone': drawPostPhone,
  'post-glow': drawPostGlow,
  'post-terminal': drawPostTerminal,
  'post-youtube': drawPostYouTube,
  'post-comment': drawPostComment,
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
  headline: drawHeadline,
  follow: drawFollow,
  subscribe: drawSubscribe,
  review: drawReview,
  bignumber: drawBigNumber,
  percent: drawPercent,
  bars: drawBars,
  gauge: drawGauge,
};

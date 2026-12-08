import {
  addEffect,
  addMask,
  addTransition,
  cornerPoint,
  ellipsePoints,
  maskPath,
  newMask,
  popOutMask,
  rectPoints,
  roundRectPoints,
  setPointSmooth,
  buildLayout,
  CARD_DEFS,
  GRAPHIC_PRESETS,
  graphicItem,
  HEADLINE_PRESETS,
  headlineItem,
  TEXT_PRESETS,
  textItemFromPreset,
  defaultCardData,
  createShort,
  defaultTextStyle,
  FILTER_PRESETS,
  listTransitions,
  nearestCut,
  newEffect,
  newTextItem,
  newVideoItem,
  rearrange,
  setKeyframe,
  visualsAt,
  type Item,
  type Layout,
  type LayoutMode,
  type Mask,
  type Params,
  type Short,
  type TextItem,
  type TextStyle,
} from '@clipper/core';
import { loadBundledFonts } from '../fonts';
import { ShortRenderer } from '../engine/short-renderer';

/**
 * Golden frames (SPEC §9.6): every effect, transition, text style and text animation rendered from
 * a fixed synthetic scene through the real renderer. dev-capture compares them with the
 * references in tests/golden, so a change can't silently alter how an effect looks.
 */

export interface GoldenCase {
  name: string;
  short: Short;
  /** Timeline time to render, microseconds. */
  time: number;
}

const S = 1_000_000;

function withItems(items: Item[][]): Short {
  const short = createShort('Golden');
  return {
    ...short,
    tracks: short.tracks.map((t, i) => (i < items.length ? { ...t, items: items[i]! } : t)),
  };
}

const scaled = (scale: number) => ({ x: 0.5, y: 0.5, scale, rotation: 0, opacity: 1, flipH: false, flipV: false });

const clip = (mediaId: string, start: number, duration: number, extra: Partial<Parameters<typeof newVideoItem>[0]> = {}) =>
  newVideoItem({ mediaId, start, duration, sourceIn: 0, ...extra });

function effectCase(name: string, type: string, params: Params, time = S, duration = 4 * S): GoldenCase {
  return { name, time, short: withItems([[addEffect(clip('a', 0, duration), newEffect(type, params))]]) };
}

function transitionCase(type: string, progress: number, params: Params = {}, suffix = ''): GoldenCase {
  let short = withItems([[clip('a', 0, 2 * S), clip('b', 2 * S, 2 * S)]]);
  short = addTransition(short, nearestCut(short, 0, 2 * S)!, type, S, { params }).short;
  return { name: `tr-${type}${suffix}-${Math.round(progress * 100)}`, time: Math.round(1.5 * S + progress * S), short };
}

/** A transition on the free start or end of a clip: it comes from, or goes to, nothing (here the clip under it, or the canvas). */
function edgeTransitionCase(name: string, type: string, edgeTime: number, time: number, params: Params = {}, over = false): GoldenCase {
  let short = over ? withItems([[clip('a', 0, 4 * S)], [clip('b', S, 3 * S)]]) : withItems([[clip('a', 0, 4 * S)]]);
  const track = over ? 1 : 0;
  short = addTransition(short, nearestCut(short, track, edgeTime, S / 4)!, type, S, { params }).short;
  return { name, time, short };
}

function textCase(
  name: string,
  content: string,
  style: Partial<TextStyle>,
  time = S,
  animation?: TextItem['animation'],
  y = 0.5,
): GoldenCase {
  const text = newTextItem({
    start: 0,
    duration: 3 * S,
    content,
    style: { ...defaultTextStyle(), ...style },
    transform: { x: 0.5, y, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false },
    animation: animation ?? { in: null, out: null, loop: null },
  });
  return { name, time, short: withItems([[clip('a', 0, 3 * S)], [text]]) };
}

const HOOK: Partial<TextStyle> = {
  font: 'Montserrat',
  weight: 900,
  size: 110,
  uppercase: true,
  strokes: [
    { color: '#000000', width: 10 },
    { color: '#ffffff', width: 0 },
  ],
  shadow: { color: 'rgba(0,0,0,0.6)', blur: 12, x: 0, y: 6 },
};

export function goldenCases(): GoldenCase[] {
  const cases: GoldenCase[] = [];
  cases.push({ name: 'base', time: S, short: withItems([[clip('a', 0, 4 * S)]]) });
  cases.push({ name: 'fit-blur-fill', time: S, short: withItems([[clip('a', 0, 4 * S, { fit: 'blur-fill' })]]) });
  cases.push({ name: 'fit-blur-fill-soft', time: S, short: withItems([[clip('a', 0, 4 * S, { fit: 'blur-fill', fillBlur: 0.1 })]]) });
  cases.push({
    name: 'fit-blur-fill-strong-zoom',
    time: S,
    short: withItems([[clip('a', 0, 4 * S, { fit: 'blur-fill', fillBlur: 1, fillZoom: 2 })]]),
  });

  // Keyframed transform, halfway between two keyframes.
  let kf = clip('a', 0, 4 * S, { fit: 'fit' });
  kf = setKeyframe(setKeyframe(kf, 'transform.scale', 0, 0.6), 'transform.scale', 2 * S, 1.2);
  kf = setKeyframe(setKeyframe(kf, 'transform.rotation', 0, 0), 'transform.rotation', 2 * S, 20);
  kf = setKeyframe(setKeyframe(kf, 'transform.y', 0, 0.3), 'transform.y', 2 * S, 0.6);
  cases.push({ name: 'kf-transform', time: S, short: withItems([[kf]]) });

  // ---- effects
  cases.push(effectCase('fx-blur', 'blur', { radius: 24 }));
  cases.push(effectCase('fx-motion-blur', 'motion-blur', { amount: 60, angle: 20 }));
  cases.push(effectCase('fx-fade', 'fade', { in: 1, out: 0 }, 0.5 * S));
  cases.push(effectCase('fx-dip', 'dip', { color: '#ffffff', in: 1, out: 0 }, 0.5 * S));
  cases.push(effectCase('fx-flash', 'flash', { at: 0, duration: 0.5, intensity: 1 }, 0.1 * S));
  cases.push(effectCase('fx-punch-in', 'punch-in', { scale: 1.5, ramp: 0, anchorX: 0.3, anchorY: 0.3 }));
  cases.push(effectCase('fx-ken-burns', 'ken-burns', { startScale: 1, endScale: 1.4, startX: 0, endX: 0.15, endY: -0.1 }, 2.5 * S));
  cases.push(effectCase('fx-shake', 'shake', { amount: 60, speed: 6, rotation: 4 }, 1.37 * S));
  cases.push(effectCase('fx-color', 'color', { exposure: 0.3, contrast: 0.3, saturation: 0.5, temperature: 0.6, hue: 25 }));
  for (const [preset] of FILTER_PRESETS) cases.push(effectCase(`fx-filter-${preset}`, 'filter', { preset, intensity: 1 }));
  cases.push(effectCase('fx-vignette', 'vignette', { amount: 0.85, size: 0.4, softness: 0.6 }));
  cases.push(effectCase('fx-sharpen', 'sharpen', { amount: 1.6 }));
  cases.push(effectCase('fx-grain', 'grain', { amount: 0.7, size: 2 }));
  cases.push(effectCase('fx-glitch', 'glitch', { split: 24, blocks: 0.7, speed: 10 }));
  // The extra effects, each with its default look (time 1.37 s so the moving ones are mid-motion).
  for (const type of [
    'zoom-blur',
    'tilt-shift',
    'invert',
    'sepia',
    'duotone',
    'posterize',
    'threshold',
    'fade-colour',
    'glow',
    'chromatic-aberration',
    'scanlines',
    'vhs',
    'halftone',
    'edges',
    'flicker',
    'letterbox',
    'wave-warp',
    'swirl',
    'bulge',
    'mirror',
    'kaleidoscope',
    'colorize',
    'emboss',
  ])
    cases.push(effectCase(`fx-${type}`, type, {}, 1.37 * S));
  // The colour bars picture has a pure green bar: keyed out, the canvas shows through.
  cases.push({
    name: 'fx-chroma-key',
    time: S,
    short: withItems([
      [
        addEffect(
          clip('a', 0, 4 * S, { fit: 'fit' }),
          newEffect('chroma-key', { key: '#00ff00', similarity: 0.35, smoothness: 0.08, spill: 0.3 }),
        ),
      ],
    ]),
  });

  // ---- speaker layouts (the source is 960×540; the canvas is 9:16)
  {
    const canvas = { width: 1080, height: 1920 };
    const source = { width: 960, height: 540 };
    const layoutCase = (name: string, mode: LayoutMode, tweak?: (l: Layout) => Layout): GoldenCase => {
      let layout = buildLayout(mode, canvas, source);
      if (tweak) layout = tweak(layout);
      return { name, time: S, short: withItems([[clip('a', 0, 4 * S, { layout })]]) };
    };
    cases.push(layoutCase('layout-single', 'single'));
    cases.push(layoutCase('layout-stack', 'stack'));
    cases.push(
      layoutCase('layout-stack-divider', 'stack', (l) =>
        rearrange(
          {
            ...l,
            background: { type: 'gradient', from: '#1b1b2f', to: '#6e4fff', angle: 90 },
            params: { ...l.params, gap: 36, split: 0.45, divider: { width: 8, color: '#ffd400' } },
          },
          canvas,
          source,
        ),
      ),
    );
    cases.push(layoutCase('layout-side', 'side'));
    cases.push(layoutCase('layout-pip', 'pip'));
    cases.push(layoutCase('layout-grid3', 'grid3', (l) => ({ ...l, background: { type: 'color', color: '#202020' } })));
    cases.push(layoutCase('layout-grid4', 'grid4'));
  }
  {
    let stacked = clip('a', 0, 4 * S);
    for (const [type, params] of [
      ['filter', { preset: 'teal-orange' }],
      ['vignette', { amount: 0.7 }],
      ['grain', { amount: 0.4 }],
    ] as const)
      stacked = addEffect(stacked, newEffect(type, params));
    cases.push({ name: 'fx-stack', time: S, short: withItems([[stacked]]) });
  }
  cases.push({
    name: 'fx-freeze',
    time: 1.5 * S,
    short: withItems([[clip('a', 0, 2 * S, { freeze: true, sourceIn: 0 })]]),
  });

  // ---- masks (the picture is 16:9 and sits in the middle of the 9:16 frame; the target is at 0.5, 0.56)
  cases.push(effectCase('fx-pixelate', 'pixelate', { size: 40 }));
  // Outline and shadow work on the shape the masks leave, so they are shown on a masked clip.
  for (const [name, effect] of [
    ['fx-outline', newEffect('outline', { width: 14, color: '#ffd400' })],
    ['fx-drop-shadow', newEffect('drop-shadow', { blur: 40, distance: 40, opacity: 0.8 })],
  ] as const) {
    const m = newMask('roundrect', roundRectPoints(0.25, 0.2, 0.75, 0.8, 0.2, 16 / 9));
    cases.push({ name, time: S, short: withItems([[addEffect(addMask(clip('a', 0, 4 * S, { fit: 'fit' }), m), effect)]]) });
  }
  {
    const AS = 16 / 9;
    const masked = (masks: Mask[], extra: Partial<Parameters<typeof newVideoItem>[0]> = {}) =>
      masks.reduce((item, m) => addMask(item, m), clip('a', 0, 4 * S, { fit: 'fit', ...extra }));
    const maskCase = (name: string, masks: Mask[], extra?: Partial<Parameters<typeof newVideoItem>[0]>, time = S): GoldenCase => ({
      name: `mask-${name}`,
      time,
      short: withItems([[masked(masks, extra)]]),
    });
    const ring = ellipsePoints(0.5, 0.56, 0.28, 0.45);
    cases.push(maskCase('rect', [newMask('rect', rectPoints(0.2, 0.15, 0.8, 0.85))]));
    cases.push(maskCase('roundrect', [newMask('roundrect', roundRectPoints(0.2, 0.15, 0.8, 0.85, 0.3, AS))]));
    cases.push(maskCase('ellipse-feather', [newMask('ellipse', ring, { feather: 60 })]));
    let blob = newMask('pen', [
      cornerPoint(0.5, 0.1),
      cornerPoint(0.85, 0.4),
      cornerPoint(0.7, 0.9),
      cornerPoint(0.3, 0.9),
      cornerPoint(0.15, 0.4),
    ]);
    for (let i = 0; i < 5; i++) blob = setPointSmooth(blob, i, true, AS);
    cases.push(maskCase('pen', [blob]));
    const star = Array.from({ length: 10 }, (_, i) => {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 ? 0.2 : 0.46;
      return cornerPoint(0.5 + (Math.cos(a) * r) / AS, 0.56 + Math.sin(a) * r);
    });
    cases.push(maskCase('polygon', [newMask('polygon', star)]));
    cases.push(maskCase('invert-expand', [newMask('ellipse', ring, { invert: true, expansion: 40, feather: 24 })]));
    cases.push(
      maskCase('subtract', [
        newMask('rect', rectPoints(0.1, 0.1, 0.9, 0.9)),
        newMask('ellipse', ellipsePoints(0.5, 0.56, 0.2, 0.3), { mode: 'subtract' }),
      ]),
    );
    cases.push(
      maskCase('intersect', [
        newMask('ellipse', ellipsePoints(0.4, 0.5, 0.3, 0.4)),
        newMask('ellipse', ellipsePoints(0.6, 0.6, 0.3, 0.4), { mode: 'intersect' }),
      ]),
    );
    cases.push(
      maskCase('difference', [
        newMask('ellipse', ellipsePoints(0.4, 0.5, 0.3, 0.4)),
        newMask('ellipse', ellipsePoints(0.6, 0.6, 0.3, 0.4), { mode: 'difference' }),
      ]),
    );
    cases.push(maskCase('opacity', [newMask('ellipse', ring, { opacity: 0.5 })]));
    cases.push(
      maskCase('rotated-picture', [newMask('rect', rectPoints(0.3, 0.2, 0.7, 0.8))], { transform: { ...scaled(0.7), rotation: 25 } }),
    );
    cases.push(maskCase('fill', [newMask('ellipse', ellipsePoints(0.5, 0.56, 0.1, 0.2))], { fit: 'fill' }));
    // The outline is keyframed: a quarter of the way along its move.
    {
      const m = newMask('rect', rectPoints(0.1, 0.2, 0.4, 0.8));
      let item = addMask(clip('a', 0, 4 * S, { fit: 'fit' }), m);
      item = setKeyframe(setKeyframe(item, maskPath(m.id, 'x'), 0, 0), maskPath(m.id, 'x'), 2 * S, 0.5);
      cases.push({ name: 'mask-keyframed', time: S, short: withItems([[item]]) });
    }
    // Masks that only mark where an effect works: the picture stays whole.
    const region = (type: string, params: Params, scope: 'inside' | 'outside', name: string): GoldenCase => {
      const item = addEffect(masked([newMask('ellipse', ring, { cut: false, feather: 16 })]), { ...newEffect(type, params), scope });
      return { name, time: S, short: withItems([[item]]) };
    };
    cases.push(region('blur', { radius: 60 }, 'outside', 'mask-spotlight'));
    cases.push(region('pixelate', { size: 36 }, 'inside', 'mask-censor-pixelate'));
    cases.push(region('blur', { radius: 40 }, 'inside', 'mask-censor-blur'));
    cases.push(region('color', { saturation: -1, exposure: -0.4 }, 'outside', 'mask-grey-outside'));
    // Copy masked area to new layer, once the grow has finished.
    {
      const m = newMask('rect', rectPoints(0.38, 0.3, 0.62, 0.72));
      const base = addMask(clip('a', 0, 4 * S, { id: 'base', fit: 'fit' }), m);
      const { short } = popOutMask(withItems([[base]]), 'base', m.id);
      cases.push({ name: 'mask-pop-out', time: Math.round(1.5 * S), short });
      cases.push({ name: 'mask-pop-out-rise', time: Math.round(0.12 * S), short });
    }
  }

  // ---- transitions: every one partway through, some variants
  for (const def of listTransitions('video')) cases.push(transitionCase(def.type, 0.35));
  cases.push(transitionCase('slide', 0.6, { direction: 'up', push: false }, '-up'));
  cases.push(transitionCase('wipe', 0.5, { direction: 'down', softness: 0.6 }, '-down'));
  cases.push(transitionCase('zoom', 0.7, { direction: 'out' }, '-out'));
  cases.push(transitionCase('spin', 0.65, { direction: 'ccw' }, '-ccw'));
  cases.push(transitionCase('whip-pan', 0.5, { direction: 'right' }, '-right'));
  cases.push(edgeTransitionCase('tr-edge-in-dissolve', 'cross-dissolve', 0, Math.round(0.4 * S)));
  cases.push(edgeTransitionCase('tr-edge-out-wipe', 'wipe', 4 * S, Math.round(3.5 * S), { direction: 'down', softness: 0.6 }));
  cases.push(edgeTransitionCase('tr-edge-over-slide', 'slide', 4 * S, Math.round(3.6 * S), { direction: 'up', push: false }, true));

  // ---- text styles
  cases.push(
    textCase(
      'text-hook',
      'Wait for the ending',
      { ...HOOK, highlightWords: [3], highlight: { color: '#ffd400', box: null } },
      S,
      undefined,
      0.22,
    ),
  );
  cases.push(
    textCase('text-box', 'This changed everything', {
      font: 'Poppins',
      weight: 800,
      size: 72,
      color: '#111111',
      box: { color: '#ffffff', opacity: 0.92, padding: 28, radius: 24 },
      highlightWords: [1],
      highlight: { color: '#ffffff', box: '#ff3b5c' },
    }),
  );
  cases.push(
    textCase('text-gradient', 'NEW RECORD', {
      font: 'Bebas Neue',
      weight: 400,
      size: 180,
      gradient: { from: '#ffe259', to: '#ff7a00', angle: 90 },
      strokes: [{ color: '#2a1300', width: 6 }],
      letterSpacing: 0.05,
    }),
  );
  cases.push(
    textCase('text-emoji', '🔥 hot take 🔥', { font: 'Lilita One', weight: 400, size: 96, strokes: [{ color: '#000000', width: 8 }] }),
  );
  cases.push(
    textCase(
      'text-left-lines',
      'Lower third\nSubtitle line',
      {
        font: 'Inter',
        weight: 600,
        size: 56,
        align: 'left',
        lineHeight: 1.3,
        box: { color: '#000000', opacity: 0.6, padding: 20, radius: 8 },
      },
      S,
      undefined,
      0.75,
    ),
  );

  // ---- text animations
  const anim = (type: string, slot: 'in' | 'out' | 'loop', duration = 0.6 * S): TextItem['animation'] => ({
    in: slot === 'in' ? { type, duration } : null,
    out: slot === 'out' ? { type, duration } : null,
    loop: slot === 'loop' ? { type, speed: 1 } : null,
  });
  for (const [type, t] of [
    ['pop', 0.15],
    ['bounce', 0.25],
    ['slide', 0.2],
    ['scale-up', 0.2],
    ['fade', 0.25],
    ['typewriter', 0.35],
    ['word-by-word', 0.3],
    ['wave', 0.3],
  ] as const) {
    cases.push(textCase(`text-in-${type}`, 'Big hook here', HOOK, t * S, anim(type, 'in')));
  }
  cases.push(textCase('text-out-fade', 'Big hook here', HOOK, 2.8 * S, anim('fade', 'out')));
  for (const type of ['pop', 'bounce', 'wave'])
    cases.push(textCase(`text-loop-${type}`, 'Big hook here', HOOK, 1.3 * S, anim(type, 'loop')));
  // ---- cards (social posts, chat, quiz, tier list ...): each kind with its default content, part way through
  for (const def of CARD_DEFS) {
    const text = newTextItem({
      start: 0,
      duration: 4 * S,
      content: def.name,
      style: { ...defaultTextStyle() },
      transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false },
      animation: { in: null, out: null, loop: null },
      card: { kind: def.kind, data: defaultCardData(def.kind) },
    });
    cases.push({ name: `card-${def.kind}`, time: Math.round(2.6 * S), short: withItems([[clip('a', 0, 4 * S)], [text]]) });
  }
  // ---- every text style, headline and graphic of the library, once it has settled: what the Text and Graphics tabs add
  for (const preset of TEXT_PRESETS) {
    const item = textItemFromPreset(preset, { start: 0, canvas: { width: 1080, height: 1920 } });
    cases.push({
      name: `preset-${preset.id}`,
      time: Math.round(1.8 * S),
      short: withItems([[clip('a', 0, item.duration)], [item]]),
    });
  }
  for (const preset of HEADLINE_PRESETS) {
    const item = headlineItem(preset, { start: 0, canvas: { width: 1080, height: 1920 } });
    cases.push({ name: `headline-${preset.id}`, time: Math.round(1.8 * S), short: withItems([[clip('a', 0, item.duration)], [item]]) });
  }
  for (const preset of GRAPHIC_PRESETS) {
    const item = graphicItem(preset, { start: 0, canvas: { width: 1080, height: 1920 } });
    cases.push({ name: `graphic-${preset.id}`, time: Math.round(3 * S), short: withItems([[clip('a', 0, item.duration)], [item]]) });
  }
  // ---- a number counts up to the number that was typed (not to the one the preset came with), whatever its size
  const counter = GRAPHIC_PRESETS.find((g) => g.id === 'data-number-clear')!;
  for (const [name, value, t] of [
    ['count-250-start', 250, 0.5],
    ['count-250-end', 250, 3],
    ['count-big-end', 4_800_000, 3],
  ] as const) {
    const item = graphicItem(
      { ...counter, data: { ...counter.data, value, suffix: '', prefix: '', decimals: 0 } },
      { start: 0, canvas: { width: 1080, height: 1920 } },
    );
    cases.push({ name: `graphic-${name}`, time: Math.round(t * S), short: withItems([[clip('a', 0, item.duration)], [item]]) });
  }
  return cases;
}

/** Synthetic source pictures: 'a' is cool colour bars, 'b' warm stripes, so transitions show which is which. */
async function patterns(): Promise<Record<string, ImageBitmap>> {
  const make = (warm: boolean): OffscreenCanvas => {
    const w = 960;
    const h = 540;
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d')!;
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, warm ? '#ff9a3c' : '#1e3c72');
    bg.addColorStop(1, warm ? '#a8173c' : '#6a2c91');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    if (warm) {
      g.fillStyle = 'rgba(255,255,255,0.18)';
      for (let x = -h; x < w; x += 60) {
        g.beginPath();
        g.moveTo(x, h);
        g.lineTo(x + 30, h);
        g.lineTo(x + 30 + h, 0);
        g.lineTo(x + h, 0);
        g.fill();
      }
    } else {
      const bars = ['#ffffff', '#ffff00', '#00ffff', '#00ff00', '#ff00ff', '#ff0000', '#0000ff'];
      bars.forEach((col, i) => {
        g.fillStyle = col;
        g.fillRect(((i * w) / bars.length) | 0, 0, Math.ceil(w / bars.length), h * 0.3);
      });
      for (let i = 0; i < 16; i++) {
        const v = Math.round((i / 15) * 255);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect((i * w) / 16, h * 0.82, w / 16 + 1, h * 0.18);
      }
    }
    // Centre target: fine lines show blur and sharpening.
    g.strokeStyle = warm ? '#2b0a00' : '#ffffff';
    for (let r = 20; r <= 150; r += 10) {
      g.lineWidth = r % 20 === 0 ? 4 : 1.5;
      g.beginPath();
      g.arc(w / 2, h * 0.56, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = warm ? '#ffe6b0' : '#111111';
    g.beginPath();
    g.arc(w / 2, h * 0.56, 14, 0, Math.PI * 2);
    g.fill();
    return c;
  };
  return { a: await createImageBitmap(make(false)), b: await createImageBitmap(make(true)) };
}

export interface GoldenFrame {
  name: string;
  /** PNG, base64. */
  png: string;
}

/** Renders every case at `width`×`height` (a 9:16 frame scaled down) and returns PNGs. */
export async function renderGoldenFrames(width = 144, height = 256, only?: string[]): Promise<GoldenFrame[]> {
  await loadBundledFonts();
  const pics = await patterns();
  const canvas = new OffscreenCanvas(width, height);
  const renderer = new ShortRenderer(canvas, { preserveDrawingBuffer: true });
  const out: GoldenFrame[] = [];
  try {
    for (const c of goldenCases()) {
      if (only && !only.includes(c.name)) continue;
      const visuals = visualsAt(c.short, c.time, { mediaDuration: () => Infinity });
      renderer.render(c.short, visuals, (id) => {
        const item = c.short.tracks.flatMap((t) => t.items).find((i) => i.id === id);
        return item && item.type === 'video' ? (pics[item.mediaId] ?? null) : null;
      });
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      out.push({ name: c.name, png: toBase64(new Uint8Array(await blob.arrayBuffer())) });
    }
  } finally {
    renderer.dispose(true);
  }
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

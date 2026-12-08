import {
  placementFor,
  textAnimationDef,
  textAnimationFrame,
  type TextAnimation,
  type TextItem,
  type TextPreset,
  type TextStyle,
  type UnitState,
} from '@clipper/core';
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from 'react';
import { useElementSize } from './common';

/** A rough CSS look-alike of a text style, for library cards. */
export function previewCss(style: Partial<TextStyle>, scale: number): CSSProperties {
  const css: CSSProperties = {
    fontFamily: `"${style.font ?? 'Montserrat'}", "Segoe UI Emoji", sans-serif`,
    fontWeight: style.weight ?? 800,
    fontSize: Math.max(9, (style.size ?? 96) * scale),
    lineHeight: style.lineHeight ?? 1.1,
    letterSpacing: style.letterSpacing ? `${style.letterSpacing}em` : undefined,
    textTransform: style.uppercase ? 'uppercase' : undefined,
    fontStyle: style.italic ? 'italic' : undefined,
    textDecoration: style.underline ? 'underline' : undefined,
    color: style.color ?? '#ffffff',
  };
  if (style.gradient) {
    css.backgroundImage = `linear-gradient(${style.gradient.angle + 90}deg, ${style.gradient.from}, ${style.gradient.to})`;
    css.backgroundClip = 'text';
    css.WebkitBackgroundClip = 'text';
    css.color = 'transparent';
  }
  const stroke = style.strokes?.[0];
  if (stroke) {
    css.WebkitTextStroke = `${Math.max(0.5, stroke.width * scale)}px ${stroke.color}`;
    css.paintOrder = 'stroke fill';
  }
  if (style.shadow)
    css.textShadow = `${style.shadow.x * scale}px ${style.shadow.y * scale}px ${style.shadow.blur * scale}px ${style.shadow.color}`;
  if (style.box) {
    const { color, opacity, padding, radius } = style.box;
    const alpha = Math.round(opacity * 255)
      .toString(16)
      .padStart(2, '0');
    css.background = `${color}${alpha}`;
    css.padding = `${padding * scale * 0.6}px ${padding * scale}px`;
    css.borderRadius = radius * scale;
  }
  return css;
}

// ---------------------------------------------------------------------------------------------
// One clock for every card
// ---------------------------------------------------------------------------------------------

/** All the animated cards read the same clock, so a screenful of them costs one animation frame loop, not dozens. */
const clock = (() => {
  let now = 0;
  let raf = 0;
  const listeners = new Set<() => void>();
  const tick = (t: number): void => {
    // About 30 frames a second is plenty for a thumbnail.
    if (t - now >= 33) {
      now = t;
      for (const l of listeners) l();
    }
    raf = requestAnimationFrame(tick);
  };
  return {
    subscribe(l: () => void): () => void {
      listeners.add(l);
      if (listeners.size === 1) raf = requestAnimationFrame(tick);
      return () => {
        listeners.delete(l);
        if (listeners.size === 0) cancelAnimationFrame(raf);
      };
    },
    get: (): number => now,
  };
})();

const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const noSubscribe = (): (() => void) => () => undefined;

/** The time, in milliseconds, that the shared clock is at. A card that is scrolled out of view stops following it and keeps its last frame. */
function useClock(live: boolean): number {
  const held = useRef(0);
  const now = useSyncExternalStore(live ? clock.subscribe : noSubscribe, live ? clock.get : () => held.current);
  if (live) held.current = now;
  return now;
}

/** Whether an element is on screen (true until the browser says otherwise). */
function useOnScreen(ref: RefObject<HTMLElement | null>): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => setOn(entries.some((e) => e.isIntersecting)), { rootMargin: '80px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return on;
}

// ---------------------------------------------------------------------------------------------
// The animated card
// ---------------------------------------------------------------------------------------------

/** How long a preview plays before it starts over, and how long it sits still at the end. */
const MIN_CYCLE = 2_400_000;
const MAX_CYCLE = 4_200_000;
const HOLD_AFTER = 700_000;

/** The whole play of a preset in µs: its in-animation, a moment on screen (or loops for a while), its out-animation. */
function cycleOf(animation: TextAnimation, duration: number): number {
  const inD = animation.in?.duration ?? 0;
  const outD = animation.out?.duration ?? 0;
  const base = Math.min(duration, MAX_CYCLE);
  return Math.max(MIN_CYCLE, Math.min(MAX_CYCLE, Math.max(base, inD + outD + 1_100_000)));
}

export interface PreviewText {
  content: string;
  style: Partial<TextStyle>;
  animation?: TextAnimation | TextPreset['animation'];
  placement?: TextPreset['placement'];
  rotation?: number;
  duration?: number;
}

/** What the animations on a preset are called, for the line under its card ("Pop in · Bounce"). */
export function animationNames(animation: PreviewText['animation']): string {
  const names = [animation?.in?.type, animation?.loop?.type, animation?.out?.type]
    .map((t) => (t ? textAnimationDef(t)?.name : undefined))
    .filter((n): n is string => !!n);
  return [...new Set(names)].join(' · ');
}

const px = (em: number, size: number): number => em * size;

/**
 * A small phone screen with the text placed where it would go and playing its animation: it comes in, stays (or loops),
 * goes out, and starts over. It uses the same animation code as the preview and the export, so what the card shows is
 * what the text will do on the short.
 */
export function AnimatedTextCard({ text, className, compact = false }: { text: PreviewText; className?: string; compact?: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(frame);
  const ms = useClock(useOnScreen(frame));
  const animation = (text.animation ?? {}) as TextAnimation;
  const duration = text.duration ?? 3_000_000;
  const cycle = cycleOf(animation, duration);
  const total = cycle + HOLD_AFTER;
  // Time through the preset, as it would be on the timeline; the end of each cycle shows the text gone, then it replays.
  const local = reducedMotion() ? Math.min(cycle / 2, cycle) : Math.min((ms * 1000) % total, cycle);
  // A compact card is a wide strip (a font card): the text sits in the middle, a little larger than on the tall screen.
  const scale = width > 0 ? (width / 1080) * (compact ? 1.15 : 1) : 0;
  const item = { animation, duration: cycle } as unknown as TextItem;
  const anim = textAnimationFrame(item, local);
  const hidden = local >= cycle - 1;

  const css = previewCss(text.style, scale);
  const { background, padding, borderRadius, ...glyph } = css;
  const size = typeof css.fontSize === 'number' ? css.fontSize : 12;
  const place = placementFor(text.placement ?? 'center', { width: 1080, height: 1920 });
  // The frame is shown cropped to 3:4 (the middle of the 9:16 screen), so the text's height is mapped into it.
  const y = compact ? 0.5 : Math.min(0.9, Math.max(0.1, (place.y - 0.125) / 0.75));

  const content = text.style.uppercase ? text.content.toUpperCase() : text.content;
  const words = content.split(' ');
  const chars = [...content].length;
  let charNo = 0;
  const block: UnitState = anim.block;
  const blockStyle: CSSProperties = {
    transform: `translate(${px(block.dx, size)}px, ${px(block.dy, size)}px) rotate(${(text.rotation ?? 0) + block.rotation}deg) scale(${block.scale})`,
    opacity: hidden ? 0 : block.opacity,
    maxWidth: compact ? '92%' : '86%',
    textAlign: 'center',
    background,
    padding,
    borderRadius,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  };

  return (
    <div
      ref={frame}
      className={`relative ${compact ? 'aspect-[2/1]' : 'aspect-[3/4]'} w-full overflow-hidden rounded-md bg-gradient-to-br from-slate-700 via-slate-800 to-slate-950 ${className ?? ''}`}
      data-text-preview
      data-compact={compact || undefined}
    >
      {/* A suggestion of footage behind the words. */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_30%_25%,rgba(120,140,200,0.35),transparent_60%)]" />
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/40 to-transparent" />
      {width > 0 && (
        <div className="absolute inset-x-0 flex justify-center" style={{ top: `${y * 100}%`, transform: 'translateY(-50%)' }}>
          <div style={blockStyle} data-text-block>
            {anim.perUnit ? (
              words.map((word, w) => {
                const letters = [...word].map((ch, c) => {
                  const i = charNo++;
                  const s = anim.perUnit!({ char: i, chars, word: w, words: words.length });
                  return (
                    <span
                      key={c}
                      style={{
                        ...glyph,
                        display: 'inline-block',
                        opacity: hidden ? 0 : s.opacity,
                        transform: `translate(${px(s.dx, size)}px, ${px(s.dy, size)}px) rotate(${s.rotation}deg) scale(${s.scale})`,
                      }}
                    >
                      {ch}
                    </span>
                  );
                });
                charNo++; // the space after the word
                return (
                  <span key={w} style={{ display: 'inline-block', whiteSpace: 'nowrap' }}>
                    {letters}
                    {w < words.length - 1 && <span style={{ ...glyph, display: 'inline-block', whiteSpace: 'pre' }}> </span>}
                  </span>
                );
              })
            ) : (
              <span style={glyph}>{content}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

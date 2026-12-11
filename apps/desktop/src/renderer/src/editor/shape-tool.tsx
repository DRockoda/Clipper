import { cardSummary, defaultCardData, insertText, newTextItem, type Canvas } from '@clipper/core';
import { cn } from '@clipper/ui';
import {
  ArrowRight,
  Circle,
  Diamond,
  Heart,
  Hexagon,
  MessageSquare,
  Minus,
  Pentagon,
  Shapes,
  Square,
  SquareRoundCorner,
  Star,
  Triangle,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { commitShort } from '../state/editor';
import { shortTime } from '../state/playback';

/**
 * The shape tool: pick a shape from the button on the preview, then drag on the canvas to draw it (a click puts one
 * down at its usual size). Lines and arrows go from where the drag starts to where it ends.
 */

export interface ShapePick {
  id: string;
  label: string;
  icon: LucideIcon;
  shape: string;
  /** Usual size, in pixels of a 1080-wide frame. */
  width: number;
  height: number;
  radius?: number;
}

export const SHAPE_PICKS: ShapePick[] = [
  { id: 'rectangle', label: 'Rectangle', icon: Square, shape: 'rectangle', width: 480, height: 320 },
  { id: 'rounded', label: 'Rounded', icon: SquareRoundCorner, shape: 'rectangle', width: 480, height: 320, radius: 48 },
  { id: 'ellipse', label: 'Circle', icon: Circle, shape: 'ellipse', width: 360, height: 360 },
  { id: 'line', label: 'Line', icon: Minus, shape: 'line', width: 480, height: 14 },
  { id: 'arrow', label: 'Arrow', icon: ArrowRight, shape: 'arrow', width: 480, height: 150 },
  { id: 'triangle', label: 'Triangle', icon: Triangle, shape: 'triangle', width: 360, height: 320 },
  { id: 'diamond', label: 'Diamond', icon: Diamond, shape: 'diamond', width: 360, height: 360 },
  { id: 'pentagon', label: 'Pentagon', icon: Pentagon, shape: 'pentagon', width: 360, height: 345 },
  { id: 'hexagon', label: 'Hexagon', icon: Hexagon, shape: 'hexagon', width: 400, height: 350 },
  { id: 'star', label: 'Star', icon: Star, shape: 'star', width: 380, height: 360 },
  { id: 'heart', label: 'Heart', icon: Heart, shape: 'heart', width: 360, height: 330 },
  { id: 'bubble', label: 'Speech bubble', icon: MessageSquare, shape: 'bubble', width: 520, height: 360, radius: 48 },
];

export const useShapeTool = create<{ pick: ShapePick | null }>(() => ({ pick: null }));

const SHAPE_DURATION = 3_000_000;
/** A drag shorter than this (screen pixels) counts as a click. */
const CLICK_PX = 6;

const isStroke = (pick: ShapePick): boolean => pick.shape === 'line' || pick.shape === 'arrow';

function addShape(
  shortId: string,
  pick: ShapePick,
  at: { x: number; y: number; rotation: number },
  size: { width: number; height: number },
): void {
  const start = shortTime(shortId);
  const clamp = (v: number): number => Math.min(4000, Math.max(4, Math.round(v)));
  const card = {
    kind: 'shape',
    data: {
      ...defaultCardData('shape'),
      shape: pick.shape,
      width: clamp(size.width),
      height: clamp(size.height),
      radius: pick.radius ?? 0,
    },
  };
  commitShort('Add shape', (s) => {
    const item = newTextItem({
      start,
      duration: SHAPE_DURATION,
      content: cardSummary(card),
      card,
      transform: { x: at.x, y: at.y, scale: 1, rotation: at.rotation, opacity: 1, flipH: false, flipV: false },
    });
    const r = insertText(s, item);
    return { short: r.short, select: [r.id] };
  });
}

/** The button on the preview and its grid of shapes. */
export function ShapeButton() {
  const [open, setOpen] = useState(false);
  const pick = useShapeTool((s) => s.pick);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);
  // Leaving the preview (Source mode, no short) puts the tool down.
  useEffect(() => () => useShapeTool.setState({ pick: null }), []);

  return (
    <div ref={root} className="absolute bottom-3 left-3 z-30" data-shape-tool>
      {open && (
        <div
          className="absolute bottom-10 left-0 grid w-52 grid-cols-4 gap-1 rounded-xl border border-border bg-surface p-2 shadow-panel"
          role="menu"
          aria-label="Shapes"
        >
          {SHAPE_PICKS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="menuitem"
              aria-label={s.label}
              title={s.label}
              onClick={() => {
                useShapeTool.setState({ pick: s });
                setOpen(false);
              }}
              className="grid h-10 place-items-center rounded-lg text-muted hover:bg-surface-3 hover:text-text"
            >
              <s.icon size={18} />
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        aria-label="Add a shape"
        aria-expanded={open}
        title={pick ? 'Put the shape tool down (Esc)' : 'Draw a shape on the canvas'}
        onClick={() => (pick ? useShapeTool.setState({ pick: null }) : setOpen(!open))}
        className={cn(
          'flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold shadow-panel',
          pick ? 'border-primary bg-primary text-on-primary' : 'border-border-strong bg-surface text-text hover:bg-surface-3',
        )}
      >
        <Shapes size={14} /> {pick ? `Drag to draw: ${pick.label} · Esc` : 'Shape'}
      </button>
    </div>
  );
}

/** While a shape is picked, this covers the preview and takes the drag that draws it. */
export function ShapeDrawLayer({
  shortId,
  canvas,
  picture,
}: {
  shortId: string;
  canvas: Canvas;
  /** Where the canvas's picture is on the stage. */
  picture: { left: number; top: number; width: number; height: number };
}) {
  const pick = useShapeTool((s) => s.pick);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number; shift: boolean } | null>(null);
  useEffect(() => {
    if (!pick) return;
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setDrag(null);
      useShapeTool.setState({ pick: null });
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [pick]);
  if (!pick || !picture.width) return null;

  const point = (e: React.PointerEvent): { x: number; y: number } => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /** The drawn box or line, in screen pixels of the stage. Shift: equal sides, or a line in steps of 15°. */
  const shapeOf = (d: NonNullable<typeof drag>): { cx: number; cy: number; width: number; height: number; rotation: number } => {
    let dx = d.x1 - d.x0;
    let dy = d.y1 - d.y0;
    if (isStroke(pick)) {
      let angle = Math.atan2(dy, dx);
      if (d.shift) angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
      const length = Math.hypot(dx, dy);
      return {
        cx: d.x0 + (Math.cos(angle) * length) / 2,
        cy: d.y0 + (Math.sin(angle) * length) / 2,
        width: length,
        height: 0,
        rotation: (angle * 180) / Math.PI,
      };
    }
    if (d.shift) {
      const side = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx || 1) * side;
      dy = Math.sign(dy || 1) * side;
    }
    return { cx: d.x0 + dx / 2, cy: d.y0 + dy / 2, width: Math.abs(dx), height: Math.abs(dy), rotation: 0 };
  };

  const finish = (d: NonNullable<typeof drag>): void => {
    const click = Math.hypot(d.x1 - d.x0, d.y1 - d.y0) < CLICK_PX;
    const s = shapeOf(d);
    // Screen pixels → pixels of a 1080-wide frame.
    const unit = 1080 / picture.width;
    const size = click
      ? { width: pick.width, height: pick.height }
      : { width: s.width * unit, height: isStroke(pick) ? pick.height : s.height * unit };
    addShape(
      shortId,
      pick,
      {
        x: ((click ? d.x0 : s.cx) - picture.left) / picture.width,
        y: ((click ? d.y0 : s.cy) - picture.top) / picture.height,
        rotation: click ? 0 : Math.round(s.rotation * 10) / 10,
      },
      size,
    );
    useShapeTool.setState({ pick: null });
  };

  const live = drag ? shapeOf(drag) : null;
  return (
    <div
      className="absolute inset-0 z-20 cursor-crosshair"
      data-shape-draw
      data-canvas-width={canvas.width}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = point(e);
        setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, shift: e.shiftKey });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const p = point(e);
        setDrag({ ...drag, x1: p.x, y1: p.y, shift: e.shiftKey });
      }}
      onPointerUp={(e) => {
        if (!drag) return;
        const p = point(e);
        setDrag(null);
        finish({ ...drag, x1: p.x, y1: p.y, shift: e.shiftKey });
      }}
      onPointerCancel={() => setDrag(null)}
    >
      {live && (
        <svg className="pointer-events-none absolute inset-0 size-full">
          {isStroke(pick) ? (
            <line
              x1={drag!.x0}
              y1={drag!.y0}
              x2={2 * live.cx - drag!.x0}
              y2={2 * live.cy - drag!.y0}
              stroke="var(--accent)"
              strokeWidth={2}
            />
          ) : (
            <rect
              x={live.cx - live.width / 2}
              y={live.cy - live.height / 2}
              width={live.width}
              height={live.height}
              fill="var(--accent)"
              fillOpacity={0.15}
              stroke="var(--accent)"
              strokeWidth={1.5}
            />
          )}
        </svg>
      )}
    </div>
  );
}

import { curveFunction, formatCurve, parseCurve, wheelTint, type CurvePoint } from '@clipper/core';
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
/** The closest two curve points may sit. */
const GAP = 0.02;

/**
 * A tone curve: drag a point, press on empty space to add one, double-click a point to take it away. `onChange` gets the
 * stored text ("" for the straight line).
 */
export function CurveEditor({
  value,
  colour,
  label,
  onStart,
  onChange,
}: {
  value: string;
  colour: string;
  label: string;
  onStart: () => void;
  onChange: (value: string, final: boolean) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ index: number; points: CurvePoint[] } | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const points = parseCurve(value);
  const f = curveFunction(points);
  const line = Array.from({ length: 65 }, (_, i) => `${(i / 64) * 100},${100 - f(i / 64) * 100}`).join(' ');

  const at = (e: { clientX: number; clientY: number }): CurvePoint => {
    const box = svg.current!.getBoundingClientRect();
    return { x: clamp01((e.clientX - box.left) / box.width), y: clamp01(1 - (e.clientY - box.top) / box.height) };
  };

  const down = (e: ReactPointerEvent<SVGSVGElement>): void => {
    if (e.button !== 0) return;
    const p = at(e);
    const next = points.map((q) => ({ ...q }));
    let index = next.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.06);
    if (index < 0) {
      index = next.findIndex((q) => q.x > p.x);
      if (index < 0) index = next.length;
      if ((next[index - 1] && p.x - next[index - 1]!.x < GAP) || (next[index] && next[index]!.x - p.x < GAP)) return;
      next.splice(index, 0, p);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { index, points: next };
    setDragging(index);
    onStart();
    onChange(formatCurve(next), false);
  };

  const move = (e: ReactPointerEvent<SVGSVGElement>): void => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    const lo = d.index > 0 ? d.points[d.index - 1]!.x + GAP : 0;
    const hi = d.index < d.points.length - 1 ? d.points[d.index + 1]!.x - GAP : 1;
    d.points[d.index] = { x: Math.min(hi, Math.max(lo, p.x)), y: p.y };
    onChange(formatCurve(d.points), false);
  };

  const up = (): void => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setDragging(null);
    onChange(formatCurve(d.points), true);
  };

  const remove = (e: { clientX: number; clientY: number }): void => {
    const p = at(e);
    const index = points.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.06);
    // The two ends stay.
    if (index <= 0 || index >= points.length - 1) return;
    onStart();
    onChange(formatCurve(points.filter((_, i) => i !== index)), true);
  };

  return (
    <svg
      ref={svg}
      viewBox="-3 -3 106 106"
      role="img"
      aria-label={label}
      data-curve
      className="aspect-square w-full cursor-crosshair touch-none rounded-md border border-border bg-surface-2"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={remove}
    >
      {[25, 50, 75].map((v) => (
        <g key={v} className="stroke-border" strokeWidth={0.4}>
          <line x1={v} y1={0} x2={v} y2={100} />
          <line x1={0} y1={v} x2={100} y2={v} />
        </g>
      ))}
      <line x1={0} y1={100} x2={100} y2={0} className="stroke-border" strokeWidth={0.4} strokeDasharray="2 2" />
      <polyline points={line} fill="none" stroke={colour} strokeWidth={1.2} />
      {points.map((p, i) => (
        <circle
          key={i}
          cx={p.x * 100}
          cy={100 - p.y * 100}
          r={dragging === i ? 3.4 : 2.6}
          fill={dragging === i ? colour : 'var(--color-surface-1, #111)'}
          stroke={colour}
          strokeWidth={1}
        />
      ))}
    </svg>
  );
}

/** A colour wheel: drag the dot toward the colour to push that range of tones to; double-click centres it. */
export function ColourWheel({
  label,
  x,
  y,
  onStart,
  onChange,
}: {
  label: string;
  x: number;
  y: number;
  onStart: () => void;
  onChange: (x: number, y: number, final: boolean) => void;
}) {
  const last = useRef<{ x: number; y: number } | null>(null);

  const at = (e: ReactPointerEvent<HTMLDivElement>): { x: number; y: number } => {
    const box = e.currentTarget.getBoundingClientRect();
    let nx = ((e.clientX - box.left) / box.width) * 2 - 1;
    let ny = 1 - ((e.clientY - box.top) / box.height) * 2;
    const length = Math.hypot(nx, ny);
    if (length > 1) {
      nx /= length;
      ny /= length;
    }
    return { x: Math.round(nx * 100) / 100, y: Math.round(ny * 100) / 100 };
  };

  const [r, g, b] = wheelTint(x, y);
  return (
    <div
      role="slider"
      aria-label={`${label} colour`}
      aria-valuenow={Math.round(Math.hypot(x, y) * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      data-wheel={label}
      className="relative mx-auto aspect-square w-full max-w-32 cursor-crosshair touch-none rounded-full border border-border-strong"
      style={{
        background:
          'radial-gradient(circle closest-side, rgb(128 128 128) 0%, rgb(128 128 128 / 0) 100%), conic-gradient(from 90deg, #f00, #f0f, #00f, #0ff, #0f0, #ff0, #f00)',
        filter: 'saturate(0.75)',
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        onStart();
        last.current = at(e);
        onChange(last.current.x, last.current.y, false);
      }}
      onPointerMove={(e) => {
        if (!last.current) return;
        last.current = at(e);
        onChange(last.current.x, last.current.y, false);
      }}
      onPointerUp={() => {
        if (!last.current) return;
        onChange(last.current.x, last.current.y, true);
        last.current = null;
      }}
      onDoubleClick={() => {
        onStart();
        onChange(0, 0, true);
      }}
      onKeyDown={(e) => {
        const step = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, 0.05], ArrowDown: [0, -0.05] }[e.key];
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        onStart();
        onChange(Math.max(-1, Math.min(1, x + step[0]!)), Math.max(-1, Math.min(1, y + step[1]!)), true);
      }}
    >
      <span
        className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
        style={{
          left: `${(x + 1) * 50}%`,
          top: `${(1 - y) * 50}%`,
          background: `rgb(${128 + r * 255} ${128 + g * 255} ${128 + b * 255})`,
        }}
      />
    </div>
  );
}

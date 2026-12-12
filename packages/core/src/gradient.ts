/**
 * A two-colour linear gradient, kept as text so it fits wherever a colour is stored: `linear-gradient(135deg, #ff4fa3, #8b5cf6)`.
 * It is also valid CSS, so the interface can paint it as it is. The angle follows CSS: 0° runs bottom to top, 90° left to right,
 * 180° top to bottom.
 */
export interface Gradient {
  from: string;
  to: string;
  /** Degrees, CSS style. */
  angle: number;
}

const GRADIENT = /^linear-gradient\(\s*(-?\d+(?:\.\d+)?)deg\s*,\s*(#[0-9a-f]{3,8})\s*,\s*(#[0-9a-f]{3,8})\s*\)$/i;

export function parseGradient(value: string): Gradient | null {
  const m = GRADIENT.exec(value.trim());
  return m ? { angle: Number(m[1]), from: m[2]!, to: m[3]! } : null;
}

export const isGradient = (value: string): boolean => parseGradient(value) !== null;

export function formatGradient(g: Gradient): string {
  const angle = ((Math.round(g.angle) % 360) + 360) % 360;
  return `linear-gradient(${angle}deg, ${g.from}, ${g.to})`;
}

/** The colour a gradient starts with, or the colour itself: for places that can only show one. */
export function firstColour(value: string): string {
  return parseGradient(value)?.from ?? value;
}

/** Direction of a gradient in picture space (x right, y down), as a unit vector. */
export function gradientDirection(angle: number): [number, number] {
  const a = (angle * Math.PI) / 180;
  return [Math.sin(a), -Math.cos(a)];
}

/** The two ends of the gradient line for a box, as CSS draws it: the line through the centre, long enough to reach the corners. */
export function gradientLine(angle: number, width: number, height: number): { x0: number; y0: number; x1: number; y1: number } {
  const [dx, dy] = gradientDirection(angle);
  const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
  const cx = width / 2;
  const cy = height / 2;
  return { x0: cx - dx * half, y0: cy - dy * half, x1: cx + dx * half, y1: cy + dy * half };
}

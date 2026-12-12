import { describe, expect, it } from 'vitest';
import { firstColour, formatGradient, gradientDirection, gradientLine, isGradient, parseGradient } from './gradient';

describe('gradient colours', () => {
  it('reads and writes the text form', () => {
    const g = { from: '#ff4fa3', to: '#8b5cf6', angle: 135 };
    expect(formatGradient(g)).toBe('linear-gradient(135deg, #ff4fa3, #8b5cf6)');
    expect(parseGradient(formatGradient(g))).toEqual(g);
  });

  it('tells a gradient from a plain colour', () => {
    expect(isGradient('#12b5cb')).toBe(false);
    expect(isGradient('linear-gradient(0deg, #000, #fff)')).toBe(true);
    expect(firstColour('linear-gradient(0deg, #111111, #fff)')).toBe('#111111');
    expect(firstColour('#abc')).toBe('#abc');
  });

  it('wraps angles into one turn', () => {
    expect(formatGradient({ from: '#000', to: '#fff', angle: -90 })).toContain('(270deg');
    expect(formatGradient({ from: '#000', to: '#fff', angle: 450 })).toContain('(90deg');
  });

  it('runs 90 degrees left to right and 180 top to bottom, like CSS', () => {
    const [rx, ry] = gradientDirection(90);
    expect(rx).toBeCloseTo(1);
    expect(ry).toBeCloseTo(0);
    const [dx, dy] = gradientDirection(180);
    expect(dx).toBeCloseTo(0);
    expect(dy).toBeCloseTo(1);
    const line = gradientLine(90, 200, 100);
    expect(line.x0).toBeCloseTo(0);
    expect(line.x1).toBeCloseTo(200);
  });
});

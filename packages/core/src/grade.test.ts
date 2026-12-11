import { describe, expect, it } from 'vitest';
import {
  autoGrade,
  buildGradeLut,
  curveFunction,
  decodeLut,
  encodeLut,
  formatCurve,
  gradeFunction,
  hslToRgb,
  isNeutralGrade,
  parseCurve,
  rgbToHsl,
  wheelTint,
  type Rgb,
} from './grade';

const near = (a: Rgb, b: Rgb, digits = 3): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));
const red: Rgb = [0.8, 0.2, 0.2];
const grey: Rgb = [0.5, 0.5, 0.5];

describe('curves', () => {
  it('an untouched curve is the straight line and is stored as nothing', () => {
    const line = parseCurve('');
    expect(formatCurve(line)).toBe('');
    const f = curveFunction(line);
    for (const x of [0, 0.2, 0.5, 0.9, 1]) expect(f(x)).toBeCloseTo(x);
  });

  it('goes through its points without overshooting', () => {
    const f = curveFunction(parseCurve('0,0 0.25,0.1 0.75,0.9 1,1'));
    expect(f(0.25)).toBeCloseTo(0.1);
    expect(f(0.75)).toBeCloseTo(0.9);
    let last = 0;
    for (let x = 0; x <= 1; x += 0.01) {
      expect(f(x)).toBeGreaterThanOrEqual(last - 1e-9);
      last = f(x);
    }
  });
});

describe('grade', () => {
  it('changes nothing when nothing is set', () => {
    near(gradeFunction({})(red), red);
    expect(isNeutralGrade({ exposure: 0, curveRgb: '', sharpen: 0.5, lutAmount: 1 })).toBe(true);
    expect(isNeutralGrade({ exposure: 0.1 })).toBe(false);
  });

  it('exposure, shadows and highlights act on their own part of the range', () => {
    expect(gradeFunction({ exposure: 1 })([0.2, 0.2, 0.2])[0]).toBeCloseTo(0.4);
    const lift = gradeFunction({ shadows: 1 });
    expect(lift([0.2, 0.2, 0.2])[0] - 0.2).toBeGreaterThan(lift([0.8, 0.8, 0.8])[0] - 0.8);
    const dim = gradeFunction({ highlights: -1 });
    expect(0.8 - dim([0.8, 0.8, 0.8])[0]).toBeGreaterThan(0.2 - dim([0.2, 0.2, 0.2])[0]);
  });

  it('saturation takes colour away entirely at -1, and vibrance moves dull colours more than strong ones', () => {
    const [r, g, b] = gradeFunction({ saturation: -1 })(red);
    expect(r).toBeCloseTo(g);
    expect(g).toBeCloseTo(b);
    const v = gradeFunction({ vibrance: 1 });
    const gain = (c: Rgb): number => rgbToHsl(v(c))[1] / rgbToHsl(c)[1];
    expect(gain([0.55, 0.45, 0.45])).toBeGreaterThan(gain([0.9, 0.1, 0.1]));
  });

  it('an HSL band changes its own colour and leaves greys and other colours alone', () => {
    const g = gradeFunction({ hsl_red_s: -1 });
    expect(rgbToHsl(g(red))[1]).toBeCloseTo(0, 1);
    near(g(grey), grey);
    near(g([0.2, 0.2, 0.8]), [0.2, 0.2, 0.8]);
  });

  it('a colour wheel pushes its tones toward the picked hue', () => {
    const [x, y, z] = wheelTint(1, 0);
    expect(x + y + z).toBeCloseTo(0);
    expect(x).toBeGreaterThan(0);
    const warm = gradeFunction({ gammaX: 0.6 })(grey);
    expect(warm[0]).toBeGreaterThan(warm[2]);
  });

  it('applies an imported LUT as strongly as asked', () => {
    // A 2³ table that inverts.
    const rgba = new Uint8Array(32);
    for (let i = 0; i < 8; i++) rgba.set([i & 1 ? 0 : 255, i & 2 ? 0 : 255, i & 4 ? 0 : 255, 255], i * 4);
    const data = encodeLut(rgba);
    expect(decodeLut(data)?.size).toBe(2);
    near(gradeFunction({ lutData: data })(red), [0.2, 0.8, 0.8]);
    near(gradeFunction({ lutData: data, lutAmount: 0.5 })(red), [0.5, 0.5, 0.5]);
    expect(decodeLut('not a lut')).toBeNull();
  });

  it('bakes into a table the compositor can use', () => {
    const lut = buildGradeLut({ exposure: 1 }, 3);
    expect(lut.length).toBe(3 ** 3 * 4);
    expect([...lut.slice(4, 8)]).toEqual([255, 0, 0, 255]);
  });

  it('turns hue and back', () => near(hslToRgb(...rgbToHsl(red)), red));
});

describe('auto', () => {
  const frame = (r: number, g: number, b: number): number[] => Array.from({ length: 400 }, () => [r, g, b, 255]).flat();

  it('brightens a dark frame and cools a warm one', () => {
    expect(autoGrade(frame(40, 40, 40))['exposure']).toBeGreaterThan(0);
    expect(autoGrade(frame(160, 120, 80))['temperature']).toBeLessThan(0);
  });

  it('barely touches a balanced mid-grey frame', () => {
    const v = autoGrade(frame(115, 115, 115));
    expect(Math.abs(v['exposure'] as number)).toBeLessThan(0.05);
    expect(v['temperature']).toBeCloseTo(0);
  });
});

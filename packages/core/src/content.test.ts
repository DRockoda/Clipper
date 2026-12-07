import { describe, expect, it } from 'vitest';
import {
  buildLibrary,
  compareVersions,
  ContentManifestSchema,
  cubeToRgba8,
  frameShape,
  parseCube,
  validatePack,
  type ContentPack,
} from './content';
import { effectDef } from './registry';

const identityCube = (n: number): string => {
  const rows = [`LUT_3D_SIZE ${n}`];
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) rows.push([r, g, b].map((v) => v / (n - 1)).join(' '));
  return rows.join('\n');
};

const pack = (over: Partial<ContentPack>): ContentPack =>
  validatePack({ format: 1, id: 'test', name: 'Test', version: 1, ...over }) as ContentPack;

describe('.cube LUTs', () => {
  it('reads a 3D table with its title and domain', () => {
    const lut = parseCube(`# comment\nTITLE "Look"\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n${identityCube(2)}`);
    expect(lut.title).toBe('Look');
    expect(lut.size).toBe(2);
    expect([...lut.data.slice(-3)]).toEqual([1, 1, 1]);
  });

  it('explains what is wrong with a bad file', () => {
    expect(() => parseCube('LUT_1D_SIZE 1024')).toThrow(/1D/);
    expect(() => parseCube('0 0 0')).toThrow(/LUT_3D_SIZE/);
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0')).toThrow(/needs 8/);
    expect(() => parseCube('LUT_3D_SIZE 99')).toThrow(/between 2 and 65/);
    expect(() => parseCube(`${identityCube(2)}\n0 x 1`)).toThrow();
  });

  it('resamples to the compositor size without changing an identity look', () => {
    const rgba = cubeToRgba8(parseCube(identityCube(3)), 4);
    expect(rgba.length).toBe(4 ** 3 * 4);
    // Texel (r=1, g=2, b=3) of a 4³ table.
    const o = ((3 * 4 + 2) * 4 + 1) * 4;
    expect([...rgba.slice(o, o + 4)]).toEqual([85, 170, 255, 255]);
  });

  it('honours the input domain', () => {
    // Domain 0..2: input 1.0 sits halfway through the table.
    const lut = parseCube(`DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n${identityCube(2)}`);
    const rgba = cubeToRgba8(lut, 2);
    // Texel (r=1, g=0, b=0): input red 1.0 maps to the middle of the table.
    expect(rgba[4]).toBe(128);
  });
});

describe('packs', () => {
  it('compares versions', () => {
    expect(compareVersions('0.3.0', '0.2.9')).toBeGreaterThan(0);
    expect(compareVersions('v1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-beta.1', '1.0.1')).toBeLessThan(0);
  });

  it('merges later packs over earlier ones and over the built-ins', () => {
    const a = pack({
      id: 'a',
      textPresets: [
        { id: 'hook-bold', name: 'Fixed bold hook', category: 'hook', content: 'HI', style: {}, placement: 'top', duration: 1e6 },
      ],
      safeZones: [{ id: 'tiktok', name: 'TikTok', aspect: 'vertical', area: { top: 0.1, bottom: 0.2, left: 0, right: 0.1 }, regions: [] }],
    } as never);
    const b = pack({ id: 'b', looks: [{ id: 'mine', name: 'Mine', cube: identityCube(2) }] });
    const lib = buildLibrary([a, b], { hasEffect: () => true });
    const bold = lib.textPresets.filter((p) => p.id === 'hook-bold');
    expect(bold).toHaveLength(1);
    expect(bold[0]!.name).toBe('Fixed bold hook');
    expect(lib.safeZones.map((z) => z.id)).toContain('all-vertical');
    expect(lib.safeZones.map((z) => z.id)).toContain('tiktok');
    expect(lib.looks.map((l) => [l.id, l.packId])).toEqual([['mine', 'b']]);
  });

  it('leaves out presets this version cannot apply and looks that do not read', () => {
    const p = ContentManifestSchema.safeParse({ format: 1, packs: [] });
    expect(p.success).toBe(true);
    const raw = pack({
      effectPresets: [
        { id: 'ok', name: 'OK', effects: [{ type: 'blur', enabled: true, scope: 'all', params: {} }] },
        { id: 'future', name: 'Future', effects: [{ type: 'hologram', enabled: true, scope: 'all', params: {} }] },
      ],
    });
    const broken = { ...raw, looks: [{ id: 'bad', name: 'Bad', cube: 'LUT_3D_SIZE 2' }] };
    const lib = buildLibrary([broken], { hasEffect: (t) => !!effectDef(t) });
    expect(lib.effectPresets.map((x) => x.id)).toEqual(['ok']);
    expect(lib.looks).toHaveLength(0);
    expect(lib.problems.join('\n')).toMatch(/hologram[\s\S]*Bad/);
    expect(() => validatePack(broken)).toThrow(/Bad/);
  });

  it('sorts frames into shapes', () => {
    expect(frameShape({ width: 1080, height: 1920 })).toBe('vertical');
    expect(frameShape({ width: 1080, height: 1350 })).toBe('square');
    expect(frameShape({ width: 1920, height: 1080 })).toBe('landscape');
  });
});

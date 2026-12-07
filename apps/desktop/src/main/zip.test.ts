import { describe, expect, it } from 'vitest';
import { isSafeEntryName, readZip, writeZip, ZIP_LIMITS } from './zip';

describe('zip', () => {
  it('round-trips text and binary files, deflated or stored', () => {
    const big = Buffer.alloc(100_000, 'abc');
    const random = Buffer.from(Array.from({ length: 200 }, (_, i) => (i * 37 + 11) % 256));
    const entries = [
      { name: 'profile.json', data: Buffer.from('{"a":1}') },
      { name: 'assets/big.bin', data: big },
      { name: 'assets/random.bin', data: random },
      { name: 'assets/café.txt', data: Buffer.from('ünïcode') },
      { name: 'assets/empty', data: Buffer.alloc(0) },
    ];
    const back = readZip(writeZip(entries));
    expect(back.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    for (let i = 0; i < entries.length; i++) expect(back[i]!.data.equals(entries[i]!.data)).toBe(true);
  });

  it('compresses repetitive data', () => {
    const zip = writeZip([{ name: 'a', data: Buffer.alloc(100_000, 'x') }]);
    expect(zip.length).toBeLessThan(2_000);
  });

  it('rejects things that are not zips and damaged ones', () => {
    expect(() => readZip(Buffer.from('hello'))).toThrow(/not a zip/);
    const zip = writeZip([{ name: 'a.txt', data: Buffer.from('some text that is long enough to matter, repeated '.repeat(5)) }]);
    const bad = Buffer.from(zip);
    bad[40] = bad[40]! ^ 0xff; // a byte of the stored/deflated data
    expect(() => readZip(bad)).toThrow();
    expect(() => readZip(zip.subarray(0, zip.length - 30))).toThrow();
  });

  it('refuses names that could escape the folder', () => {
    for (const name of ['../x', 'a/../../x', '/abs', 'C:/x', 'a\\b', 'a//b', '']) expect(isSafeEntryName(name), name).toBe(false);
    expect(isSafeEntryName('assets/logo.png')).toBe(true);
    const evil = writeZip([{ name: '../evil.txt', data: Buffer.from('x') }]);
    expect(() => readZip(evil)).toThrow(/Unsafe/);
  });

  it('enforces size and count limits', () => {
    const zip = writeZip([
      { name: 'a', data: Buffer.alloc(10, 1) },
      { name: 'b', data: Buffer.alloc(10, 2) },
    ]);
    expect(() => readZip(zip, { ...ZIP_LIMITS, entries: 1 })).toThrow(/too many/);
    expect(() => readZip(zip, { ...ZIP_LIMITS, entryBytes: 5 })).toThrow(/too large/);
    expect(() => readZip(zip, { ...ZIP_LIMITS, totalBytes: 15 })).toThrow(/too large/);
  });
});

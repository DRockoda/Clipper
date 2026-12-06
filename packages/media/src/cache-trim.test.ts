import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { trimCache } from './cache-trim';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A media folder of `kb` KB last used `daysAgo` days ago. */
function media(root: string, name: string, kb: number, daysAgo: number): void {
  mkdirSync(join(root, name));
  writeFileSync(join(root, name, 'proxy.mp4'), Buffer.alloc(kb * 1024));
  writeFileSync(join(root, name, 'ingest.json'), '{}');
  const t = new Date(Date.now() - daysAgo * 86_400_000);
  utimesSync(join(root, name, 'ingest.json'), t, t);
}

describe('trimCache', () => {
  it('removes scratch folders, then the least recently used media until under the limit', async () => {
    const root = mkdtempSync(join(tmpdir(), 'clipper-cache-'));
    dirs.push(root);
    media(root, 'old', 40, 30);
    media(root, 'mid', 40, 10);
    media(root, 'new', 40, 1);
    mkdirSync(join(root, 'export-tmp'));
    writeFileSync(join(root, 'export-tmp', 'x.wav'), Buffer.alloc(1024));
    mkdirSync(join(root, 'link-jobs'));
    writeFileSync(join(root, 'link-jobs', 'big.part'), Buffer.alloc(200 * 1024));

    const r = await trimCache(root, 290 * 1024, { keep: ['link-jobs'], scratch: ['export-tmp'] });
    expect(r.removed).toEqual(['export-tmp', 'old']);
    expect(existsSync(join(root, 'mid'))).toBe(true);
    expect(existsSync(join(root, 'link-jobs'))).toBe(true);
    expect(r.sizeBytes).toBeLessThanOrEqual(290 * 1024);
  });

  it('leaves a cache under the limit alone, and copes with a missing folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'clipper-cache-'));
    dirs.push(root);
    media(root, 'a', 10, 5);
    expect((await trimCache(root, 1024 * 1024)).removed).toEqual([]);
    expect(await trimCache(join(root, 'nope'), 0)).toEqual({ removed: [], freedBytes: 0, sizeBytes: 0 });
  });
});

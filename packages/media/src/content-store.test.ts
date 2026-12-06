import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ContentStore } from './content-store';

const BASE = 'https://content.test/c/content-manifest.json';
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const pack = (id: string, version: number, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ format: 1, id, name: id, version, ...extra });
const entry = (id: string, version: number, body: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  version,
  size: Buffer.byteLength(body),
  sha256: sha(body),
  url: `packs/${id}.json`,
  ...over,
});

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function setup(files: Record<string, string>, builtIn: Record<string, string> = {}, appVersion = '0.3.0') {
  const root = mkdtempSync(join(tmpdir(), 'clipper-content-'));
  dirs.push(root);
  const builtInDir = join(root, 'builtin');
  await mkdir(builtInDir, { recursive: true });
  for (const [name, body] of Object.entries(builtIn)) writeFileSync(join(builtInDir, name), body);
  const requests: string[] = [];
  const store = new ContentStore({
    builtInDir,
    cacheDir: join(root, 'cache'),
    manifestUrl: BASE,
    appVersion,
    userAgent: 'TheClipper/test',
    fetch: async (url) => {
      requests.push(url);
      const body = files[url];
      return new Response(body ?? 'nope', { status: body === undefined ? 404 : 200 });
    },
  });
  return { store, requests, root };
}

describe('ContentStore', () => {
  it('loads built-in packs, then installs a newer version from the manifest', async () => {
    const v2 = pack('essentials', 2, { description: 'new' });
    const { store, requests } = await setup(
      {
        [BASE]: JSON.stringify({ format: 1, packs: [entry('essentials', 2, v2)] }),
        'https://content.test/c/packs/essentials.json': v2,
      },
      { 'essentials.json': pack('essentials', 1) },
    );
    expect((await store.getSnapshot()).info.map((p) => `${p.id}@${p.version}:${p.source}`)).toEqual(['essentials@1:built-in']);
    await store.check();
    const snap = await store.getSnapshot();
    expect(snap.info.map((p) => `${p.id}@${p.version}:${p.source}`)).toEqual(['essentials@2:downloaded']);
    expect(snap.state).toBe('idle');
    expect(snap.lastCheck).not.toBeNull();
    // Nothing newer: the second check only reads the manifest.
    await store.check();
    expect(requests.filter((u) => u.endsWith('essentials.json'))).toHaveLength(1);
  });

  it('refuses damaged, oversized and off-site packs, and packs for newer apps', async () => {
    const body = pack('a', 1);
    const { store, requests } = await setup({
      [BASE]: JSON.stringify({
        format: 1,
        packs: [
          entry('a', 1, body, { sha256: '0'.repeat(64) }),
          entry('b', 1, pack('b', 1), { size: 10 }),
          entry('c', 1, pack('c', 1), { url: 'https://evil.test/c.json' }),
          entry('d', 1, pack('d', 1), { minAppVersion: '9.0.0' }),
        ],
      }),
      'https://content.test/c/packs/a.json': body,
      'https://content.test/c/packs/b.json': pack('b', 1),
    });
    await store.check();
    const snap = await store.getSnapshot();
    expect(snap.info).toEqual([]);
    expect(snap.state).toBe('error');
    expect(snap.message).toMatch(/a, b, c/);
    expect(requests.some((u) => u.includes('evil.test') || u.includes('/d.json'))).toBe(false);
  });

  it('ignores a cached pack whose file changed after download', async () => {
    const v1 = pack('x', 1);
    const files = {
      [BASE]: JSON.stringify({ format: 1, packs: [entry('x', 1, v1)] }),
      'https://content.test/c/packs/x.json': v1,
    };
    const first = await setup(files);
    await first.store.check();
    expect((await first.store.getSnapshot()).info).toHaveLength(1);
    const cached = join(first.root, 'cache', 'x-1.json');
    writeFileSync(cached, readFileSync(cached, 'utf8').replace('"x"', '"x" '));
    const again = new ContentStore({
      builtInDir: join(first.root, 'builtin'),
      cacheDir: join(first.root, 'cache'),
      manifestUrl: null,
      appVersion: '0.3.0',
      userAgent: 'TheClipper/test',
      fetch: () => Promise.reject(new Error('offline')),
    });
    expect((await again.getSnapshot()).info).toEqual([]);
  });

  it('reports a manifest it cannot read without changing anything', async () => {
    const { store } = await setup({ [BASE]: '{"format":2}' }, { 'p.json': pack('p', 1) });
    await store.check();
    const snap = await store.getSnapshot();
    expect(snap.state).toBe('error');
    expect(snap.info.map((p) => p.id)).toEqual(['p']);
  });
});

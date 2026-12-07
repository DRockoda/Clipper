import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicSearchRequest } from '../shared/ipc';
import { AudiusClient, audiusLicence } from './audius';

const BASE = 'https://api.example.test/v1';

const raw = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  title: `Song ${id}`,
  duration: 120,
  genre: 'Electronic',
  license: null,
  permalink: `/artist/song-${id}`,
  release_date: '2026-12-01T00:00:00Z',
  is_streamable: true,
  is_available: true,
  is_unlisted: false,
  is_delete: false,
  is_stream_gated: false,
  user: { name: 'An Artist', handle: 'an_artist' },
  ...over,
});

const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });

const request = (over: Partial<MusicSearchRequest> = {}): MusicSearchRequest => ({
  service: 'trending',
  query: '',
  kind: 'music',
  licence: 'any',
  duration: 'any',
  page: 1,
  ...over,
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'clipper-audius-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const NOW = Date.parse('2026-12-07T00:00:00Z');
function client(fetchImpl: typeof fetch) {
  let t = NOW;
  return new AudiusClient({
    dir,
    baseUrl: BASE,
    fetch: fetchImpl,
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  });
}
const address = (c: AudiusClient, r: MusicSearchRequest): URL =>
  new URL((c as unknown as { searchAddress(r: MusicSearchRequest): string }).searchAddress(r));

describe('what an artist chose', () => {
  it('reads Audius licence names', () => {
    expect(audiusLicence('Attribution CC BY')).toEqual({ licence: 'by' });
    expect(audiusLicence('Attribution-ShareAlike CC BY-SA')).toEqual({ licence: 'by-sa' });
    expect(audiusLicence('Attribution-NonCommercial CC BY-NC')).toEqual({ licence: 'by-nc' });
    expect(audiusLicence('Attribution-NonCommercial-NoDerivs CC BY-NC-ND')).toEqual({ licence: 'by-nc-nd' });
    expect(audiusLicence('CC0 Public Domain')).toEqual({ licence: 'cc0', version: '1.0' });
  });
  it('treats none and "all rights reserved" as listening only', () => {
    expect(audiusLicence(null)).toEqual({ licence: 'unknown' });
    expect(audiusLicence('')).toEqual({ licence: 'unknown' });
    expect(audiusLicence('All rights reserved')).toEqual({ licence: 'arr' });
    expect(audiusLicence('Some made-up licence')).toEqual({ licence: 'unknown' });
  });
});

describe('search address', () => {
  const c = client(vi.fn() as unknown as typeof fetch);
  it('is the weekly chart by default, with the app name and paging', () => {
    const u = address(c, request({ page: 3 }));
    expect(u.pathname).toBe('/v1/tracks/trending');
    expect(u.searchParams.get('time')).toBe('week');
    expect(u.searchParams.get('limit')).toBe('20');
    expect(u.searchParams.get('offset')).toBe('40');
    expect(u.searchParams.get('app_name')).toBe('TheClipper');
    expect(u.searchParams.has('query')).toBe(false);
  });
  it('can be the monthly chart, narrowed to a genre', () => {
    const u = address(c, request({ sort: 'month', genre: 'Hip-Hop/Rap' }));
    expect(u.searchParams.get('time')).toBe('month');
    expect(u.searchParams.get('genre')).toBe('Hip-Hop/Rap');
  });
  it('searches when there is a word, and lists the newest with none', () => {
    const q = address(c, request({ query: ' lofi beats ' }));
    expect(q.pathname).toBe('/v1/tracks/search');
    expect(q.searchParams.get('query')).toBe('lofi beats');
    expect(q.searchParams.has('sort_method')).toBe(false);
    const n = address(c, request({ sort: 'newest' }));
    expect(n.pathname).toBe('/v1/tracks/search');
    expect(n.searchParams.get('sort_method')).toBe('recent');
  });
});

describe('reading results', () => {
  it('maps a track, namespaces its id and keeps the file address in main', async () => {
    const c = client(vi.fn(async () => json({ data: [raw('AbC123', { license: 'Attribution CC BY' })] })) as unknown as typeof fetch);
    const r = await c.search(request());
    expect(r.tracks).toHaveLength(1);
    const t = r.tracks[0]!;
    expect(t).toMatchObject({
      id: 'audius:AbC123',
      title: 'Song AbC123',
      creator: 'An Artist',
      creatorUrl: 'https://audius.co/an_artist',
      landingUrl: 'https://audius.co/artist/song-AbC123',
      licence: 'by',
      source: 'audius',
      durationMs: 120_000,
      genres: ['Electronic'],
      canUse: true,
    });
    expect(JSON.stringify(r)).not.toContain('/stream');
  });

  it('marks everything without a Creative Commons licence as listening only', async () => {
    const c = client(
      vi.fn(async () =>
        json({ data: [raw('aaa111'), raw('bbb222', { license: 'All rights reserved' }), raw('ccc333', { license: 'Attribution CC BY' })] }),
      ) as unknown as typeof fetch,
    );
    const r = await c.search(request());
    expect(r.tracks.map((t) => [t.licence, t.canUse])).toEqual([
      ['unknown', false],
      ['arr', false],
      ['by', true],
    ]);
    expect(c.usable('audius:aaa111')).toBe(false);
    expect(c.usable('audius:ccc333')).toBe(true);
    expect(c.usable('audius:neverseen')).toBe(false);
  });

  it('leaves out what cannot be played', async () => {
    const data = [
      raw('ok0001'),
      raw('del001', { is_delete: true }),
      raw('unl001', { is_unlisted: true }),
      raw('gat001', { is_stream_gated: true }),
      raw('str001', { is_streamable: false }),
      raw('ava001', { is_available: false }),
      raw('dur001', { duration: 0 }),
      raw('fut001', { release_date: '2027-05-16T05:00:00Z' }),
      raw('bad id!'),
      raw('x'),
    ];
    const r = await client(vi.fn(async () => json({ data })) as unknown as typeof fetch).search(request());
    expect(r.tracks.map((t) => t.id)).toEqual(['audius:ok0001']);
  });

  it('only builds links to the real site', async () => {
    const c = client(
      vi.fn(async () =>
        json({ data: [raw('lnk001', { permalink: 'javascript:alert(1)', user: { name: 'X', handle: 'a/b' } })] }),
      ) as unknown as typeof fetch,
    );
    const t = (await c.search(request())).tracks[0]!;
    expect(t.landingUrl).toBeUndefined();
    expect(t.creatorUrl).toBeUndefined();
  });

  it('applies the licence filter when asked, and says another page may follow after a full one', async () => {
    const data = Array.from({ length: 20 }, (_, i) =>
      raw(`id${String(i).padStart(4, '0')}`, i % 5 === 0 ? { license: 'Attribution CC BY' } : {}),
    );
    const c = client(vi.fn(async () => json({ data })) as unknown as typeof fetch);
    const r = await c.search(request({ licence: 'safe' }));
    expect(r.tracks).toHaveLength(4);
    expect(r.pageCount).toBe(2);
    const last = await client(vi.fn(async () => json({ data: data.slice(0, 5) })) as unknown as typeof fetch).search(request({ page: 2 }));
    expect(last.pageCount).toBe(2);
  });

  it('keeps a chart for a quarter of an hour, not a day', async () => {
    const f = vi.fn(async () => json({ data: [raw('one001')] }));
    let t = NOW;
    const c = new AudiusClient({ dir, baseUrl: BASE, fetch: f as unknown as typeof fetch, now: () => t, sleep: async () => undefined });
    await c.search(request());
    await c.search(request());
    expect(f).toHaveBeenCalledTimes(1);
    t += 16 * 60_000;
    await c.search(request());
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('turns a 429 into the plain message', async () => {
    const c = client(vi.fn(async () => new Response('', { status: 429, headers: { 'retry-after': '20' } })) as unknown as typeof fetch);
    await expect(c.search(request())).rejects.toMatchObject({ code: 'rate-limited' });
  });
});

describe('downloading', () => {
  const audio = (): Response => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });

  async function found(over: Record<string, unknown>, id: string) {
    const f = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes('/stream')) return new Response(null, { status: 302, headers: { location: 'https://node.example.test/audio/1.mp3' } });
      if (u.startsWith('https://node.example.test/')) return audio();
      return json({ data: [raw(id, over)] });
    });
    const c = client(f as unknown as typeof fetch);
    await c.search(request());
    return { c, f };
  }

  it('puts a track that is only for listening in the preview folder', async () => {
    const { c, f } = await found({}, 'lis001');
    const path = await c.download('audius:lis001');
    expect(path).toBe(join(dir, 'preview', 'audius-lis001.mp3'));
    expect((await stat(path)).size).toBe(4);
    expect(String(f.mock.calls[1]![0])).toContain('/tracks/lis001/stream?app_name=TheClipper');
    expect(await readdir(join(dir, 'files')).catch(() => [])).toEqual([]);
  });

  it('keeps a Creative Commons track with the music', async () => {
    const { c } = await found({ license: 'Attribution CC BY' }, 'ccb001');
    expect(await c.download('audius:ccb001')).toBe(join(dir, 'files', 'audius-ccb001.mp3'));
  });

  it('downloads once, and empties the preview folder when asked', async () => {
    const { c, f } = await found({}, 'one002');
    const a = await c.download('audius:one002');
    const calls = f.mock.calls.length;
    expect(await c.download('audius:one002')).toBe(a);
    expect(f.mock.calls.length).toBe(calls);
    await c.clearPreviews();
    expect(await readdir(dir)).not.toContain('preview');
  });

  it('refuses ids that are not Audius ids', async () => {
    const { c } = await found({}, 'one003');
    await expect(c.download('one003')).rejects.toMatchObject({ code: 'not-found' });
    await expect(c.download('audius:../x')).rejects.toMatchObject({ code: 'not-found' });
    await expect(c.download('audius:never0seen')).rejects.toMatchObject({ code: 'not-found' });
  });

  it('has no outline to fetch', async () => {
    const { c, f } = await found({}, 'wav001');
    const calls = f.mock.calls.length;
    expect(await c.waveform('audius:wav001')).toEqual([]);
    expect(f.mock.calls.length).toBe(calls);
  });
});

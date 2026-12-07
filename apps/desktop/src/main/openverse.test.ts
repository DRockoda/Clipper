import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicSearchRequest } from '../shared/ipc';
import { assertDownloadable, mapTrack, MusicError, OpenverseClient, searchUrl } from './openverse';

const BASE = 'https://api.example.test/v1';
const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const raw = (n: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: ID(n),
  title: `Track ${n}`,
  creator: 'Someone',
  creator_url: 'https://example.test/someone',
  license: 'by',
  license_version: '4.0',
  license_url: 'https://creativecommons.org/licenses/by/4.0/',
  source: 'jamendo',
  foreign_landing_url: `https://example.test/track/${n}`,
  url: `https://cdn.example.test/${n}.mp3`,
  duration: 90_000,
  genres: ['pop'],
  mature: false,
  ...over,
});

const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });

const request = (over: Partial<MusicSearchRequest> = {}): MusicSearchRequest => ({
  query: 'upbeat',
  kind: 'music',
  licence: 'safe',
  duration: 'any',
  page: 1,
  ...over,
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'clipper-music-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A client with a fake clock: sleeping advances time, so pacing shows without waiting. */
function client(fetchImpl: typeof fetch, extra: Partial<ConstructorParameters<typeof OpenverseClient>[0]> = {}) {
  let t = 1_000_000;
  const slept: number[] = [];
  const c = new OpenverseClient({
    dir,
    baseUrl: BASE,
    fetch: fetchImpl,
    now: () => t,
    sleep: async (ms) => {
      slept.push(ms);
      t += ms;
    },
    paceMs: 650,
    ...extra,
  });
  return { c, slept, advance: (ms: number) => (t += ms) };
}

describe('search address', () => {
  it('asks for music in the music category, safe licences only by default', () => {
    const u = new URL(searchUrl(BASE, request()));
    expect(u.pathname).toBe('/v1/audio/');
    expect(u.searchParams.get('q')).toBe('upbeat');
    expect(u.searchParams.get('category')).toBe('music');
    expect(u.searchParams.get('source')).toBeNull();
    expect(u.searchParams.get('license_type')).toBe('commercial,modification');
    expect(u.searchParams.get('page_size')).toBe('20');
    expect(u.searchParams.get('mature')).toBe('false');
  });

  it('searches sound effects among Freesound sounds (the source tags none as effects)', () => {
    const u = new URL(searchUrl(BASE, request({ kind: 'sfx', query: 'whoosh' })));
    expect(u.searchParams.get('source')).toBe('freesound');
    expect(u.searchParams.get('category')).toBeNull();
  });

  it('sets the licence type from the filter, and none for any', () => {
    expect(new URL(searchUrl(BASE, request({ licence: 'commercial' }))).searchParams.get('license_type')).toBe('commercial');
    expect(new URL(searchUrl(BASE, request({ licence: 'any' }))).searchParams.has('license_type')).toBe(false);
  });

  it('puts the page and the query in, safely', () => {
    const u = new URL(searchUrl(BASE, request({ page: 3, query: ' a&b=c ' })));
    expect(u.searchParams.get('page')).toBe('3');
    expect(u.searchParams.get('q')).toBe('a&b=c');
  });
});

describe('reading a result', () => {
  it('keeps what the browser needs', () => {
    const t = mapTrack(raw(1))!;
    expect(t).toMatchObject({
      id: ID(1),
      title: 'Track 1',
      creator: 'Someone',
      licence: 'by',
      licenceVersion: '4.0',
      source: 'jamendo',
      durationMs: 90_000,
      genres: ['pop'],
      url: 'https://cdn.example.test/1.mp3',
    });
  });

  it('leaves out tracks that cannot be used', () => {
    expect(mapTrack(raw(1, { id: 'not-an-id' }))).toBeNull();
    expect(mapTrack(raw(1, { url: null }))).toBeNull();
    expect(mapTrack(raw(1, { url: 'javascript:alert(1)' }))).toBeNull();
    expect(mapTrack(raw(1, { license: undefined }))).toBeNull();
    expect(mapTrack(raw(1, { mature: true }))).toBeNull();
  });

  it('copes with missing optional fields and odd values', () => {
    const t = mapTrack(raw(2, { title: '  ', creator: null, duration: null, genres: 'pop', creator_url: 'ftp://x', license: 'CC0' }))!;
    expect(t.title).toBe('Untitled');
    expect(t.creator).toBeUndefined();
    expect(t.creatorUrl).toBeUndefined();
    expect(t.durationMs).toBe(0);
    expect(t.genres).toEqual([]);
    expect(t.licence).toBe('cc0');
  });
});

describe('search', () => {
  const page = (results: unknown[]): Response => json({ result_count: 240, page_count: 12, page_size: 20, page: 1, results });

  it('returns tracks without their file addresses', async () => {
    const fetchMock = vi.fn(async () => page([raw(1), raw(2)]));
    const { c } = client(fetchMock as unknown as typeof fetch);
    const r = await c.search(request());
    expect(r).toMatchObject({ total: 240, page: 1, pageCount: 12, cached: false });
    expect(r.tracks.map((t) => t.id)).toEqual([ID(1), ID(2)]);
    expect(JSON.stringify(r)).not.toContain('cdn.example.test');
  });

  it('applies the licence filter itself, whatever the source sent', async () => {
    const results = [raw(1, { license: 'by-nc' }), raw(2, { license: 'cc0' }), raw(3, { license: 'by-nd' })];
    const { c } = client((async () => page(results)) as unknown as typeof fetch);
    expect((await c.search(request({ licence: 'safe' }))).tracks.map((t) => t.id)).toEqual([ID(2)]);
    expect((await c.search(request({ licence: 'commercial' }))).tracks.map((t) => t.id)).toEqual([ID(2), ID(3)]);
    expect((await c.search(request({ licence: 'any' }))).tracks).toHaveLength(3);
  });

  it('applies the length filter itself', async () => {
    const results = [raw(1, { duration: 10_000 }), raw(2, { duration: 60_000 }), raw(3, { duration: 200_000 })];
    const { c } = client((async () => page(results)) as unknown as typeof fetch);
    expect((await c.search(request({ duration: 'short', licence: 'any' }))).tracks.map((t) => t.id)).toEqual([ID(1)]);
    expect((await c.search(request({ duration: 'long', licence: 'any' }))).tracks.map((t) => t.id)).toEqual([ID(3)]);
  });

  it('answers the same search from memory, and a different length filter without asking again', async () => {
    const fetchMock = vi.fn(async () => page([raw(1)]));
    const { c } = client(fetchMock as unknown as typeof fetch);
    await c.search(request());
    const again = await c.search(request());
    expect(again.cached).toBe(true);
    await c.search(request({ duration: 'medium' }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps results for a day, on disk too, and asks again after that', async () => {
    const fetchMock = vi.fn(async () => page([raw(1)]));
    const first = client(fetchMock as unknown as typeof fetch);
    await first.c.search(request());
    await vi.waitFor(async () => expect(await readdir(join(dir, 'search'))).toHaveLength(1));
    // A new client (the app restarted) reads the saved results.
    const second = client(fetchMock as unknown as typeof fetch);
    expect((await second.c.search(request())).cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Past a day, it asks again.
    second.advance(24 * 60 * 60 * 1000 + 1);
    await second.c.search(request());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('spaces its requests out', async () => {
    const fetchMock = vi.fn(async () => page([raw(1)]));
    const { c, slept } = client(fetchMock as unknown as typeof fetch);
    await Promise.all([c.search(request({ query: 'a' })), c.search(request({ query: 'b' })), c.search(request({ query: 'c' }))]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // The first goes at once; the next two each wait out the pause.
    expect(slept).toHaveLength(2);
    for (const ms of slept) expect(ms).toBeGreaterThan(0);
    expect(slept.every((ms) => ms <= 650)).toBe(true);
  });

  it('tells the user to wait on a 429', async () => {
    const { c } = client((async () => new Response('', { status: 429, headers: { 'retry-after': '42' } })) as unknown as typeof fetch);
    const err = await c.search(request()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MusicError);
    expect(err).toMatchObject({ code: 'rate-limited', retryAfterSec: 42 });
    expect((err as Error).message).toMatch(/minute/);
  });

  it('says so when offline, and when the answer is not what was expected', async () => {
    const offline = client((async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    await expect(offline.c.search(request())).rejects.toMatchObject({ code: 'offline' });
    const broken = client((async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch);
    await expect(broken.c.search(request())).rejects.toMatchObject({ code: 'bad-response' });
    const shape = client((async () => json({ nope: true })) as unknown as typeof fetch);
    await expect(shape.c.search(request())).rejects.toMatchObject({ code: 'bad-response' });
    const down = client((async () => new Response('', { status: 503 })) as unknown as typeof fetch);
    await expect(down.c.search(request())).rejects.toMatchObject({ code: 'bad-response' });
  });

  it('does not keep a failed search', async () => {
    let fail = true;
    const fetchMock = vi.fn(async () => (fail ? new Response('', { status: 503 }) : page([raw(1)])));
    const { c } = client(fetchMock as unknown as typeof fetch);
    await expect(c.search(request())).rejects.toBeInstanceOf(MusicError);
    fail = false;
    expect((await c.search(request())).tracks).toHaveLength(1);
  });
});

describe('downloading', () => {
  const audioBody = new Uint8Array(4096).fill(7);
  const audio = (headers: Record<string, string> = {}): Response =>
    new Response(audioBody, { status: 200, headers: { 'content-type': 'audio/mpeg', ...headers } });
  const results = (rows: Array<Record<string, unknown>>): Response => json({ result_count: rows.length, page_count: 1, results: rows });

  /** A fetch that answers the search, then files by address. */
  function source(files: Record<string, () => Response>, rows = [raw(1)]) {
    const calls: string[] = [];
    const impl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/audio/?')) return results(rows);
      const make = files[url];
      if (!make) return new Response('', { status: 404 });
      return make();
    });
    return { impl: impl as unknown as typeof fetch, calls };
  }

  it('saves the file in the music folder under the track id, once', async () => {
    const s = source({ 'https://cdn.example.test/1.mp3': () => audio() });
    const { c } = client(s.impl);
    await c.search(request());
    const path = await c.download(ID(1));
    expect(path).toBe(join(dir, 'files', `${ID(1)}.mp3`));
    expect((await readFile(path)).length).toBe(4096);
    expect(await c.download(ID(1))).toBe(path);
    expect(s.calls.filter((u) => u.endsWith('.mp3'))).toHaveLength(1);
    expect(await readdir(join(dir, 'files'))).toEqual([`${ID(1)}.mp3`]);
  });

  it('shares one download between two requests for the same track', async () => {
    const s = source({ 'https://cdn.example.test/1.mp3': () => audio() });
    const { c } = client(s.impl);
    await c.search(request());
    const [a, b] = await Promise.all([c.download(ID(1)), c.download(ID(1))]);
    expect(a).toBe(b);
    expect(s.calls.filter((u) => u.endsWith('.mp3'))).toHaveLength(1);
  });

  it('uses the file type the server names', async () => {
    const s = source({ 'https://cdn.example.test/1.mp3': () => audio({ 'content-type': 'audio/ogg' }) });
    const { c } = client(s.impl);
    await c.search(request());
    expect((await c.download(ID(1))).endsWith('.ogg')).toBe(true);
  });

  it('keeps a saved file across restarts without asking the source', async () => {
    const first = source({ 'https://cdn.example.test/1.mp3': () => audio() });
    const a = client(first.impl);
    await a.c.search(request());
    await a.c.download(ID(1));
    const second = source({});
    const b = client(second.impl);
    expect(await b.c.download(ID(1))).toBe(join(dir, 'files', `${ID(1)}.mp3`));
    expect(second.calls).toHaveLength(0);
  });

  it('only downloads tracks a search found', async () => {
    const { c } = client(source({}).impl);
    await expect(c.download(ID(9))).rejects.toMatchObject({ code: 'not-found' });
    await expect(c.download('../../etc/passwd')).rejects.toMatchObject({ code: 'not-found' });
  });

  it('follows a redirect to another https address', async () => {
    const files = {
      'https://cdn.example.test/1.mp3': () =>
        new Response(null, { status: 302, headers: { location: 'https://files.example.test/real.mp3' } }),
      'https://files.example.test/real.mp3': () => audio(),
    };
    const { c } = client(source(files).impl);
    await c.search(request());
    expect((await c.download(ID(1))).endsWith('.mp3')).toBe(true);
  });

  it('refuses a redirect to this network', async () => {
    const files = {
      'https://cdn.example.test/1.mp3': () => new Response(null, { status: 302, headers: { location: 'http://192.168.1.5/secret.mp3' } }),
      'http://192.168.1.5/secret.mp3': () => audio(),
    };
    const s = source(files);
    const { c } = client(s.impl);
    await c.search(request());
    await expect(c.download(ID(1))).rejects.toMatchObject({ code: 'blocked' });
    expect(s.calls).not.toContain('http://192.168.1.5/secret.mp3');
  });

  it('refuses a track whose address is not https', async () => {
    const s = source({}, [raw(1, { url: 'http://cdn.example.test/1.mp3' })]);
    const { c } = client(s.impl);
    await c.search(request());
    await expect(c.download(ID(1))).rejects.toMatchObject({ code: 'blocked' });
  });

  it('refuses something that is not audio, an empty file and an oversized one', async () => {
    const html = source({
      'https://cdn.example.test/1.mp3': () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    });
    const a = client(html.impl);
    await a.c.search(request());
    await expect(a.c.download(ID(1))).rejects.toMatchObject({ code: 'bad-response' });

    const empty = source({
      'https://cdn.example.test/1.mp3': () => new Response(new Uint8Array(0), { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    });
    const b = client(empty.impl);
    await b.c.search(request());
    await expect(b.c.download(ID(1))).rejects.toMatchObject({ code: 'bad-response' });
    await expect(readdir(join(dir, 'files'))).resolves.toEqual([]);

    const big = source({ 'https://cdn.example.test/1.mp3': () => audio({ 'content-length': String(500 * 1024 * 1024) }) });
    const d = client(big.impl);
    await d.c.search(request());
    await expect(d.c.download(ID(1))).rejects.toMatchObject({ code: 'too-large' });
  });

  it('can be retried after a failure', async () => {
    let fail = true;
    const s = source({ 'https://cdn.example.test/1.mp3': () => (fail ? new Response('', { status: 500 }) : audio()) });
    const { c } = client(s.impl);
    await c.search(request());
    await expect(c.download(ID(1))).rejects.toMatchObject({ code: 'bad-response' });
    fail = false;
    expect((await c.download(ID(1))).endsWith('.mp3')).toBe(true);
  });
});

describe('waveform', () => {
  it('shrinks the source outline to about 100 bars, loudest at 1', async () => {
    const points = Array.from({ length: 1001 }, (_, i) => (i % 100 === 0 ? 0.5 : 0.1));
    const fetchMock = vi.fn(async () => json({ len: 1001, points }));
    const { c } = client(fetchMock as unknown as typeof fetch);
    const bars = await c.waveform(ID(1));
    expect(bars).toHaveLength(100);
    expect(Math.max(...bars)).toBe(1);
    expect(Math.min(...bars)).toBeGreaterThan(0);
    await c.waveform(ID(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives an empty outline when the source has none, and rejects a bad id', async () => {
    const { c } = client((async () => json({ len: 0, points: [] })) as unknown as typeof fetch);
    expect(await c.waveform(ID(1))).toEqual([]);
    await expect(c.waveform('not-an-id')).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('which addresses a download may use', () => {
  it('allows https on the open internet', () => {
    expect(assertDownloadable('https://cdn.freesound.org/previews/1/1.mp3', false).hostname).toBe('cdn.freesound.org');
  });

  it('blocks plain http, this PC and this network', () => {
    for (const u of [
      'http://example.com/a.mp3',
      'https://localhost/a.mp3',
      'https://127.0.0.1/a.mp3',
      'https://10.1.2.3/a.mp3',
      'https://192.168.0.9/a.mp3',
      'https://172.20.0.1/a.mp3',
      'https://169.254.169.254/latest',
      'https://printer.local/a.mp3',
      'https://[::1]/a.mp3',
      'file:///C:/a.mp3',
      'not a url',
    ])
      expect(() => assertDownloadable(u, false), u).toThrow(MusicError);
  });

  it('allows a test server on this PC only when told to', () => {
    expect(assertDownloadable('http://127.0.0.1:8123/a.mp3', true).port).toBe('8123');
    expect(() => assertDownloadable('http://10.0.0.1/a.mp3', true)).toThrow(MusicError);
  });
});

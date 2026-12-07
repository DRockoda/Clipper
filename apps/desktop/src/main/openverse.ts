import { durationMatches, licenceAllowed } from '@clipper/core';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { MusicErrorCode, MusicSearchRequest, MusicSearchResult, MusicTrack } from '../shared/ipc';

/**
 * The music and sound-effect source (SPEC §6.13): Openverse, searched anonymously with no key. Results
 * are kept for a day, files for good in the music folder, and requests are spaced out, because the
 * source allows 100 a minute and 1,000 a day per PC (ADR 0002). Only main talks to the network; the
 * renderer asks for a track by the id it got from a search and never supplies a file address.
 */

export const OPENVERSE_URL = 'https://api.openverse.org/v1';

const RESULT_TTL_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 20;
const MAX_FILE_BYTES = 120 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXTENSIONS = ['mp3', 'ogg', 'wav', 'flac', 'm4a', 'opus'] as const;

/** An error whose `code` says what went wrong, for a message the user can act on. */
export class MusicError extends Error {
  constructor(
    readonly code: MusicErrorCode,
    message: string,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = 'MusicError';
  }
}

/** A found track with the address of its file, which never leaves main. */
interface KnownTrack extends MusicTrack {
  url: string;
}

interface RawResult {
  id?: unknown;
  title?: unknown;
  creator?: unknown;
  creator_url?: unknown;
  license?: unknown;
  license_version?: unknown;
  license_url?: unknown;
  source?: unknown;
  provider?: unknown;
  foreign_landing_url?: unknown;
  url?: unknown;
  duration?: unknown;
  genres?: unknown;
  mature?: unknown;
}

const text = (v: unknown, max = 300): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const webUrl = (v: unknown): string | undefined => {
  const t = text(v, 600);
  return t && /^https?:\/\//i.test(t) ? t : undefined;
};

/** The search address. Music is the source's `music` category; sound effects are what Freesound holds (the source tags none as such). */
export function searchUrl(base: string, req: MusicSearchRequest): string {
  const q = new URLSearchParams();
  q.set('q', req.query.trim());
  q.set('page', String(req.page));
  q.set('page_size', String(PAGE_SIZE));
  if (req.kind === 'music') q.set('category', 'music');
  else q.set('source', 'freesound');
  if (req.licence === 'safe') q.set('license_type', 'commercial,modification');
  else if (req.licence === 'commercial') q.set('license_type', 'commercial');
  q.set('mature', 'false');
  return `${base}/audio/?${q.toString()}`;
}

/** One result in our shape, or null when it can't be used (no id, no file, not for everyone). */
export function mapTrack(raw: RawResult): KnownTrack | null {
  const id = text(raw.id, 60);
  const url = webUrl(raw.url);
  const licence = text(raw.license, 20);
  if (!id || !UUID.test(id) || !url || !licence || raw.mature === true) return null;
  const ms = typeof raw.duration === 'number' && Number.isFinite(raw.duration) ? Math.max(0, Math.round(raw.duration)) : 0;
  return {
    id,
    url,
    title: text(raw.title) ?? 'Untitled',
    creator: text(raw.creator),
    creatorUrl: webUrl(raw.creator_url),
    licence: licence.toLowerCase(),
    licenceVersion: text(raw.license_version, 10),
    licenceUrl: webUrl(raw.license_url),
    source: text(raw.source, 60) ?? text(raw.provider, 60) ?? 'openverse',
    landingUrl: webUrl(raw.foreign_landing_url),
    durationMs: ms,
    genres: Array.isArray(raw.genres) ? raw.genres.filter((g): g is string => typeof g === 'string').slice(0, 6) : [],
  };
}

/** Addresses a download may use: https, not a machine on this network. (Plain http only for a test server on this PC.) */
export function assertDownloadable(raw: string, allowLocal: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MusicError('blocked', 'This track has no usable address.');
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const local =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '::1' ||
    /^(127|10|0)\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^f[cd][0-9a-f]{2}:/.test(host);
  if (allowLocal && (host === 'localhost' || host === '127.0.0.1')) return url;
  if (url.protocol !== 'https:' || local) throw new MusicError('blocked', 'This track is not on a site the app will download from.');
  return url;
}

function extensionFor(contentType: string | null, url: string): (typeof EXTENSIONS)[number] {
  const type = (contentType ?? '').toLowerCase();
  if (type.includes('ogg')) return 'ogg';
  if (type.includes('opus')) return 'opus';
  if (type.includes('wav')) return 'wav';
  if (type.includes('flac')) return 'flac';
  if (type.includes('mp4') || type.includes('m4a') || type.includes('aac')) return 'm4a';
  if (type.includes('mpeg') || type.includes('mp3')) return 'mp3';
  const m = /\.(mp3|ogg|wav|flac|m4a|opus)(?:\?|$)/i.exec(url);
  return (m?.[1]?.toLowerCase() as (typeof EXTENSIONS)[number] | undefined) ?? 'mp3';
}

export interface OpenverseDeps {
  /** Folder for saved search results (`search/`) and downloaded files (`files/`). */
  dir: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Least time between two requests to the source. */
  paceMs?: number;
  /** A test server on this PC: plain http to localhost is fine. */
  allowLocal?: boolean;
}

export class OpenverseClient {
  private readonly dir: string;
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly paceMs: number;
  private readonly allowLocal: boolean;
  private chain: Promise<unknown> = Promise.resolve();
  private lastRequest = 0;
  private readonly memory = new Map<string, { at: number; result: MusicSearchResult & { raw: KnownTrack[] } }>();
  private readonly known = new Map<string, KnownTrack>();
  private readonly downloads = new Map<string, Promise<string>>();
  private readonly waves = new Map<string, number[]>();

  constructor(deps: OpenverseDeps) {
    this.dir = deps.dir;
    this.base = (deps.baseUrl ?? OPENVERSE_URL).replace(/\/+$/, '');
    this.fetchImpl = deps.fetch ?? fetch;
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.paceMs = deps.paceMs ?? 650;
    this.allowLocal = deps.allowLocal ?? false;
  }

  /** Runs a request to the source after the pause that keeps us under its limits. */
  private paced<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const wait = this.lastRequest + this.paceMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastRequest = this.now();
      return fn();
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async getJson(url: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.paced(() => this.fetchImpl(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheClipper' } }));
    } catch {
      throw new MusicError('offline', "Couldn't reach the music library. Check your internet connection.");
    }
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after'));
      throw new MusicError(
        'rate-limited',
        'The music library asks for a short break. Try again in a minute.',
        Number.isFinite(wait) && wait > 0 ? wait : 60,
      );
    }
    if (res.status === 404) throw new MusicError('not-found', "That track isn't in the music library any more.");
    if (!res.ok) throw new MusicError('bad-response', `The music library answered with an error (${res.status}).`);
    try {
      return await res.json();
    } catch {
      throw new MusicError('bad-response', 'The music library sent something the app could not read.');
    }
  }

  private cacheFile(key: string): string {
    return join(this.dir, 'search', `${createHash('sha1').update(key).digest('hex')}.json`);
  }

  async search(req: MusicSearchRequest): Promise<MusicSearchResult> {
    const url = searchUrl(this.base, req);
    const hit = this.memory.get(url);
    if (hit && this.now() - hit.at < RESULT_TTL_MS) return this.view(hit.result, req, true);
    const saved = await this.readSaved(url);
    if (saved) {
      this.memory.set(url, saved);
      for (const t of saved.result.raw) this.known.set(t.id, t);
      return this.view(saved.result, req, true);
    }

    const body = (await this.getJson(url)) as { results?: unknown; result_count?: unknown; page_count?: unknown };
    if (!body || typeof body !== 'object' || !Array.isArray(body.results))
      throw new MusicError('bad-response', 'The music library sent something the app could not read.');
    const raw: KnownTrack[] = [];
    for (const r of body.results as RawResult[]) {
      const t = mapTrack(r ?? {});
      if (t) raw.push(t);
    }
    const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const result = { tracks: [], total: num(body.result_count), page: req.page, pageCount: num(body.page_count), cached: false, raw };
    const entry = { at: this.now(), result };
    this.memory.set(url, entry);
    for (const t of raw) this.known.set(t.id, t);
    void this.writeSaved(url, entry);
    return this.view(result, req, false);
  }

  /** What the renderer gets: the filters the source can't do applied, and no file addresses. */
  private view(result: MusicSearchResult & { raw: KnownTrack[] }, req: MusicSearchRequest, cached: boolean): MusicSearchResult {
    const tracks = result.raw
      .filter((t) => licenceAllowed(t.licence, req.licence) && durationMatches(t.durationMs, req.duration))
      .map(({ url: _url, ...track }) => track);
    return { tracks, total: result.total, page: result.page, pageCount: result.pageCount, cached };
  }

  private async readSaved(url: string): Promise<{ at: number; result: MusicSearchResult & { raw: KnownTrack[] } } | null> {
    try {
      const data = JSON.parse(await readFile(this.cacheFile(url), 'utf8')) as {
        at?: number;
        result?: MusicSearchResult & { raw?: KnownTrack[] };
      };
      if (typeof data.at !== 'number' || this.now() - data.at >= RESULT_TTL_MS || !data.result || !Array.isArray(data.result.raw))
        return null;
      return { at: data.at, result: data.result as MusicSearchResult & { raw: KnownTrack[] } };
    } catch {
      return null;
    }
  }

  private async writeSaved(url: string, entry: { at: number; result: unknown }): Promise<void> {
    try {
      await mkdir(join(this.dir, 'search'), { recursive: true });
      await writeFile(this.cacheFile(url), JSON.stringify(entry));
    } catch {
      /* the saved results are a convenience */
    }
  }

  /** The loudness outline (about 100 bars, 0 to 1), from the source. An empty list when it has none. */
  async waveform(id: string): Promise<number[]> {
    if (!UUID.test(id)) throw new MusicError('not-found', 'Unknown track.');
    const have = this.waves.get(id);
    if (have) return have;
    const body = (await this.getJson(`${this.base}/audio/${id}/waveform/`)) as { points?: unknown };
    const points = Array.isArray(body?.points) ? body.points.filter((p): p is number => typeof p === 'number') : [];
    const bars = 100;
    const out: number[] = [];
    if (points.length) {
      for (let i = 0; i < bars; i++) {
        const from = Math.floor((i * points.length) / bars);
        const to = Math.max(from + 1, Math.floor(((i + 1) * points.length) / bars));
        let peak = 0;
        for (let j = from; j < to && j < points.length; j++) peak = Math.max(peak, points[j]!);
        out.push(peak);
      }
      const top = Math.max(...out, 1e-6);
      for (let i = 0; i < out.length; i++) out[i] = Math.round((out[i]! / top) * 100) / 100;
    }
    this.waves.set(id, out);
    return out;
  }

  private async existing(id: string): Promise<string | null> {
    for (const ext of EXTENSIONS) {
      const path = join(this.dir, 'files', `${id}.${ext}`);
      try {
        if ((await stat(path)).size > 0) return path;
      } catch {
        /* not this one */
      }
    }
    return null;
  }

  /** Downloads a track found by a search, once; the path of the file in the music folder. */
  download(id: string): Promise<string> {
    if (!UUID.test(id)) return Promise.reject(new MusicError('not-found', 'Unknown track.'));
    const pending = this.downloads.get(id);
    if (pending) return pending;
    const run = this.fetchFile(id).finally(() => this.downloads.delete(id));
    this.downloads.set(id, run);
    return run;
  }

  private async fetchFile(id: string): Promise<string> {
    const have = await this.existing(id);
    if (have) return have;
    const track = this.known.get(id);
    if (!track) throw new MusicError('not-found', 'Search again to find this track.');

    let url = assertDownloadable(track.url, this.allowLocal);
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      try {
        res = await this.paced(() => this.fetchImpl(url, { redirect: 'manual', headers: { 'User-Agent': 'TheClipper' } }));
      } catch {
        throw new MusicError('offline', "Couldn't download the track. Check your internet connection.");
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        url = assertDownloadable(new URL(res.headers.get('location')!, url).toString(), this.allowLocal);
        res = null;
        continue;
      }
      break;
    }
    if (!res) throw new MusicError('bad-response', 'The track address kept redirecting.');
    if (res.status === 429) throw new MusicError('rate-limited', 'The music library asks for a short break. Try again in a minute.', 60);
    if (!res.ok || !res.body) throw new MusicError('bad-response', `The track could not be downloaded (${res.status}).`);
    const type = res.headers.get('content-type');
    if (type && !/^(audio\/|application\/(octet-stream|ogg))/i.test(type))
      throw new MusicError('bad-response', 'The address did not give an audio file.');
    const length = Number(res.headers.get('content-length'));
    if (Number.isFinite(length) && length > MAX_FILE_BYTES) throw new MusicError('too-large', 'This track is too large to download.');

    const dir = join(this.dir, 'files');
    await mkdir(dir, { recursive: true });
    const part = join(dir, `${id}.part`);
    const final = join(dir, `${id}.${extensionFor(type, url.toString())}`);
    let bytes = 0;
    const source = Readable.fromWeb(res.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
    source.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_FILE_BYTES) source.destroy(new MusicError('too-large', 'This track is too large to download.'));
    });
    try {
      await pipeline(source, createWriteStream(part));
      if (bytes === 0) throw new MusicError('bad-response', 'The track came through empty.');
      await rename(part, final);
    } catch (err) {
      await rm(part, { force: true });
      if (err instanceof MusicError) throw err;
      throw new MusicError('offline', 'The download was interrupted. Try again.');
    }
    return final;
  }
}

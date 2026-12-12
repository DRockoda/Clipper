import { runProcess } from '@clipper/media';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { GifItem, GifSearchResult } from '../shared/ipc';
import { assertDownloadable, MusicError, OPENVERSE_URL, text, UUID, webUrl } from './openverse';

/**
 * The GIF source: Openverse's image search narrowed to GIFs, searched anonymously with no key (the same free source the
 * music tab uses). A GIF is downloaded once, turned into a short video file (the editor works with video, not GIFs), and
 * kept in the GIF folder. Only main talks to the network: the renderer asks for a GIF by the id it got from a search and
 * never supplies an address.
 */

/** The source allows 20 results a page without a key; more is refused. */
const PAGE_SIZE = 20;
const MAX_GIF_BYTES = 30 * 1024 * 1024;
const MAX_THUMB_BYTES = 2 * 1024 * 1024;
/** A GIF shown as its own tile picture, when nothing smaller exists. */
const MAX_TILE_GIF_BYTES = 6 * 1024 * 1024;
const MAX_REDIRECTS = 4;

interface RawGif {
  id?: unknown;
  title?: unknown;
  creator?: unknown;
  license?: unknown;
  license_version?: unknown;
  url?: unknown;
  thumbnail?: unknown;
  foreign_landing_url?: unknown;
  attribution?: unknown;
  width?: unknown;
  height?: unknown;
  mature?: unknown;
  filesize?: unknown;
}

interface KnownGif extends GifItem {
  url: string;
  thumbnail: string | null;
}

export interface GifDeps {
  dir: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** A test server on this PC: plain http to localhost is fine. */
  allowLocal?: boolean;
  /** Turns a GIF file into a video file; replaced in tests. */
  convert: (gifPath: string, videoPath: string) => Promise<void>;
}

/** One result in our shape, or null when it can't be used. */
export function mapGif(raw: RawGif): KnownGif | null {
  const id = text(raw.id, 60);
  const url = webUrl(raw.url);
  const licence = text(raw.license, 20);
  if (!id || !UUID.test(id) || !url || !licence || raw.mature === true) return null;
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    id,
    url,
    thumbnail: webUrl(raw.thumbnail) ?? null,
    title: text(raw.title) ?? 'GIF',
    creator: text(raw.creator),
    licence: `${licence.toUpperCase()}${text(raw.license_version, 10) ? ` ${text(raw.license_version, 10)}` : ''}`,
    credit: text(raw.attribution, 500) ?? `“${text(raw.title) ?? 'GIF'}” (${licence.toUpperCase()})`,
    landingUrl: webUrl(raw.foreign_landing_url),
    width: num(raw.width),
    height: num(raw.height),
  };
}

/** Wikimedia Commons makes a smaller copy of a file on request: .../commons/7/78/Name.gif → .../commons/thumb/7/78/Name.gif/240px-Name.gif */
export function smallCopy(url: string): string | null {
  const m = /^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons)\/([0-9a-f]\/[0-9a-f]{2})\/([^/?#]+\.gif)$/i.exec(url);
  return m ? `${m[1]}/thumb/${m[2]}/${m[3]}/240px-${m[3]}` : null;
}

export class GifClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly known = new Map<string, KnownGif>();
  private readonly pending = new Map<string, Promise<string>>();
  private readonly thumbs = new Map<string, Promise<string | null>>();
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly deps: GifDeps) {
    this.base = (deps.baseUrl ?? OPENVERSE_URL).replace(/\/+$/, '');
    this.fetchImpl = deps.fetch ?? fetch;
  }

  async search(query: string, page: number): Promise<GifSearchResult> {
    const q = new URLSearchParams({
      q: query.trim(),
      extension: 'gif',
      page: String(page),
      page_size: String(PAGE_SIZE),
      mature: 'false',
      // Licences that allow use in a video that is shared (no "non-commercial").
      license_type: 'commercial',
    });
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/images/?${q.toString()}`, { headers: { 'User-Agent': 'TheClipper' } });
    } catch {
      throw new MusicError('offline', "Couldn't reach the GIF library. Check your internet connection.");
    }
    if (res.status === 429) throw new MusicError('rate-limited', 'The GIF library asks for a short break. Try again in a minute.', 60);
    if (!res.ok) throw new MusicError('bad-response', `The GIF library had a problem (${res.status}).`);
    const body = (await res.json().catch(() => null)) as { results?: unknown; result_count?: unknown; page_count?: unknown } | null;
    if (!body || !Array.isArray(body.results))
      throw new MusicError('bad-response', 'The GIF library sent something the app could not read.');
    const items: GifItem[] = [];
    for (const r of body.results as RawGif[]) {
      const g = mapGif(r ?? {});
      if (!g) continue;
      this.known.set(g.id, g);
      const { url: _url, thumbnail: _thumb, ...shown } = g;
      void _url;
      void _thumb;
      items.push(shown);
    }
    const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    return { items, page, pageCount: num(body.page_count), total: num(body.result_count) };
  }

  /** Runs at most four downloads at once, so a page of pictures doesn't hit the source all at the same moment. */
  private async slot<T>(work: () => Promise<T>): Promise<T> {
    if (this.active >= 4) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active++;
    try {
      return await work();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }

  private async download(raw: string, to: string, maxBytes: number): Promise<void> {
    let url = assertDownloadable(raw, !!this.deps.allowLocal);
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      try {
        res = await this.fetchImpl(url, { redirect: 'manual', headers: { 'User-Agent': 'TheClipper' } });
      } catch {
        throw new MusicError('offline', "Couldn't download the GIF. Check your internet connection.");
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        url = assertDownloadable(new URL(res.headers.get('location')!, url).toString(), !!this.deps.allowLocal);
        res = null;
        continue;
      }
      break;
    }
    if (!res) throw new MusicError('bad-response', 'The GIF address kept redirecting.');
    if (res.status === 429) throw new MusicError('rate-limited', 'The GIF library asks for a short break. Try again in a minute.', 60);
    if (!res.ok || !res.body) throw new MusicError('bad-response', `The GIF could not be downloaded (${res.status}).`);
    const length = Number(res.headers.get('content-length'));
    if (Number.isFinite(length) && length > maxBytes) throw new MusicError('too-large', 'This GIF is too large to download.');
    let bytes = 0;
    const source = Readable.fromWeb(res.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
    source.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) source.destroy(new MusicError('too-large', 'This GIF is too large to download.'));
    });
    try {
      await pipeline(source, createWriteStream(to));
      if (bytes === 0) throw new MusicError('bad-response', 'The GIF came through empty.');
    } catch (err) {
      await rm(to, { force: true });
      if (err instanceof MusicError) throw err;
      throw new MusicError('offline', 'The download was interrupted. Try again.');
    }
  }

  /** The picture shown on a tile: saved once, then the path of the file (null when there is none). */
  thumbnail(id: string): Promise<string | null> {
    if (!UUID.test(id)) return Promise.resolve(null);
    let run = this.thumbs.get(id);
    if (!run) {
      run = this.slot(async () => {
        const gif = this.known.get(id);
        const dir = join(this.deps.dir, 'thumbs');
        const file = join(dir, `${id}.img`);
        try {
          if ((await stat(file)).size > 0) return file;
        } catch {
          /* not saved yet */
        }
        if (!gif) return null;
        await mkdir(dir, { recursive: true });
        const part = `${file}.part`;
        // The source's own small picture first (it often has none for a GIF), then a small copy made by the site that
        // holds the file, then the GIF itself when it is not a big one.
        const tries: Array<[string, number]> = [];
        if (gif.thumbnail) tries.push([gif.thumbnail, MAX_THUMB_BYTES]);
        const small = smallCopy(gif.url);
        if (small) tries.push([small, MAX_THUMB_BYTES]);
        tries.push([gif.url, MAX_TILE_GIF_BYTES]);
        for (const [address, max] of tries) {
          try {
            await this.download(address, part, max);
            await rename(part, file);
            return file;
          } catch {
            await rm(part, { force: true });
          }
        }
        return null;
      });
      this.thumbs.set(id, run);
      // A failed one may be tried again later.
      void run.then((r) => r === null && this.thumbs.delete(id));
    }
    return run;
  }

  /** Downloads a GIF found by a search, once, as a video file; its path and the credit to give. */
  fetch(id: string): Promise<{ path: string; name: string; credit: string }> {
    if (!UUID.test(id)) return Promise.reject(new MusicError('not-found', 'Unknown GIF.'));
    const gif = this.known.get(id);
    const done = (path: string): { path: string; name: string; credit: string } => ({
      path,
      name: `${
        (gif?.title ?? 'GIF')
          .replace(/[^\w .-]+/g, '')
          .trim()
          .slice(0, 60) || 'GIF'
      }.mp4`,
      credit: gif?.credit ?? 'GIF',
    });
    const video = join(this.deps.dir, 'video', `${id}.mp4`);
    let run = this.pending.get(id);
    if (!run) {
      run = this.make(id, video).finally(() => this.pending.delete(id));
      this.pending.set(id, run);
    }
    return run.then(done);
  }

  private async make(id: string, video: string): Promise<string> {
    try {
      if ((await stat(video)).size > 0) return video;
    } catch {
      /* not made yet */
    }
    const gif = this.known.get(id);
    if (!gif) throw new MusicError('not-found', 'Search again to find this GIF.');
    await mkdir(join(this.deps.dir, 'video'), { recursive: true });
    const raw = join(this.deps.dir, 'video', `${id}.gif`);
    await this.slot(() => this.download(gif.url, raw, MAX_GIF_BYTES));
    const part = join(this.deps.dir, 'video', `${id}.part.mp4`);
    try {
      await this.deps.convert(raw, part);
      await rename(part, video);
    } catch (err) {
      await rm(part, { force: true });
      throw err instanceof MusicError ? err : new MusicError('bad-response', "This GIF couldn't be turned into a video.");
    } finally {
      await rm(raw, { force: true });
    }
    return video;
  }
}

/** ffmpeg arguments: a GIF becomes an H.264 video with even sides (the encoder needs them), playing once through. */
export function gifToVideoArgs(input: string, output: string): string[] {
  return [
    '-y',
    '-i',
    input,
    '-movflags',
    '+faststart',
    '-pix_fmt',
    'yuv420p',
    '-vf',
    'scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos,fps=30',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-an',
    output,
  ];
}

export async function convertWithFfmpeg(ffmpeg: string, input: string, output: string): Promise<void> {
  await runProcess(ffmpeg, gifToVideoArgs(input, output));
}

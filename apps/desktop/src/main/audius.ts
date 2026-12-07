import { licenceInfo } from '@clipper/core';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { MusicSearchRequest } from '../shared/ipc';
import { MusicError, OpenverseClient, text, webUrl, type KnownTrack, type OpenverseDeps } from './openverse';

/**
 * The trending-songs source: Audius, anonymously, with no key (it asks only for an app name). It lists what
 * is popular or new, which is what people want to listen to; but almost none of it has a licence that lets
 * anyone reuse it, so a track is added to a short only where the artist chose a Creative Commons licence.
 * Every other track can be played and nothing more: its file goes to a preview folder that is emptied each
 * time the app starts, and is never allowed into a project. Same rules as the other source otherwise (ADR 0009).
 */

export const AUDIUS_URL = 'https://api.audius.co/v1';

const APP_NAME = 'TheClipper';
const PAGE_SIZE = 20;
const MAX_PAGES = 12;
const ID = /^[A-Za-z0-9]{3,16}$/;
const FULL_ID = /^audius:[A-Za-z0-9]{3,16}$/;
/** A chart changes by the hour; keep it a quarter of an hour. */
const TRENDING_TTL_MS = 15 * 60 * 1000;

/** The licence code (as the other source writes them) for what an artist chose on Audius. */
export function audiusLicence(raw: unknown): { licence: string; version?: string } {
  const t = typeof raw === 'string' ? raw.trim() : '';
  if (!t) return { licence: 'unknown' };
  if (/cc0|public domain/i.test(t)) return { licence: 'cc0', version: '1.0' };
  const m = /CC[ -]BY((?:-(?:NC|SA|ND))*)/i.exec(t);
  if (m) return { licence: `by${(m[1] ?? '').toLowerCase()}` };
  if (/all rights reserved/i.test(t)) return { licence: 'arr' };
  return { licence: 'unknown' };
}

interface RawAudiusTrack {
  id?: unknown;
  title?: unknown;
  duration?: unknown;
  genre?: unknown;
  license?: unknown;
  permalink?: unknown;
  release_date?: unknown;
  is_streamable?: unknown;
  is_available?: unknown;
  is_unlisted?: unknown;
  is_delete?: unknown;
  is_stream_gated?: unknown;
  user?: { name?: unknown; handle?: unknown } | null;
}

export class AudiusClient extends OpenverseClient {
  constructor(deps: OpenverseDeps) {
    super({ ...deps, baseUrl: deps.baseUrl ?? AUDIUS_URL, ttlMs: deps.ttlMs ?? TRENDING_TTL_MS });
  }

  /** Empties the folder of tracks that were only listened to. */
  async clearPreviews(): Promise<void> {
    await rm(join(this.dir, 'preview'), { recursive: true, force: true });
  }

  protected override searchAddress(req: MusicSearchRequest): string {
    const q = new URLSearchParams();
    const sort = req.sort ?? 'week';
    const query = req.query.trim();
    const offset = String((req.page - 1) * PAGE_SIZE);
    let path: string;
    if (query || sort === 'newest') {
      path = 'tracks/search';
      q.set('query', query);
      if (sort === 'newest') q.set('sort_method', 'recent');
    } else {
      path = 'tracks/trending';
      q.set('time', sort === 'month' ? 'month' : 'week');
    }
    if (req.genre) q.set('genre', req.genre);
    q.set('limit', String(PAGE_SIZE));
    q.set('offset', offset);
    q.set('app_name', APP_NAME);
    return `${this.base}/${path}?${q.toString()}`;
  }

  protected override parseSearch(body: unknown, req: MusicSearchRequest): { raw: KnownTrack[]; total: number; pageCount: number } {
    const data = (body as { data?: unknown } | null)?.data;
    if (!Array.isArray(data)) throw new MusicError('bad-response', 'The music library sent something the app could not read.');
    const raw: KnownTrack[] = [];
    for (const r of data as RawAudiusTrack[]) {
      const t = this.mapAudius(r ?? {});
      if (t) raw.push(t);
    }
    // The source says nothing of how many there are: a full page means there may be another.
    const more = data.length >= PAGE_SIZE && req.page < MAX_PAGES;
    return { raw, total: (req.page - 1) * PAGE_SIZE + data.length, pageCount: more ? req.page + 1 : req.page };
  }

  /** One result in our shape, or null when it can't be played (removed, private, paid, not out yet). */
  mapAudius(r: RawAudiusTrack): KnownTrack | null {
    const raw = text(r.id, 20);
    if (!raw || !ID.test(raw)) return null;
    if (r.is_delete === true || r.is_unlisted === true || r.is_stream_gated === true) return null;
    if (r.is_streamable === false || r.is_available === false) return null;
    const seconds = typeof r.duration === 'number' && Number.isFinite(r.duration) ? r.duration : 0;
    if (seconds <= 0) return null;
    const released = typeof r.release_date === 'string' ? Date.parse(r.release_date) : NaN;
    if (Number.isFinite(released) && released > this.now() + 36 * 3600_000) return null;
    const handle = text(r.user?.handle, 60);
    const permalink = text(r.permalink, 300);
    const { licence, version } = audiusLicence(r.license);
    const genre = text(r.genre, 40);
    return {
      id: `audius:${raw}`,
      url: `${this.base}/tracks/${raw}/stream?app_name=${APP_NAME}`,
      title: text(r.title) ?? 'Untitled',
      creator: text(r.user?.name, 100),
      creatorUrl: handle && /^[\w.-]+$/.test(handle) ? webUrl(`https://audius.co/${handle}`) : undefined,
      licence,
      licenceVersion: version,
      source: 'audius',
      landingUrl: permalink && /^\/[\w./%-]+$/.test(permalink) ? `https://audius.co${permalink}` : undefined,
      durationMs: Math.round(seconds * 1000),
      genres: genre ? [genre] : [],
    };
  }

  protected override validId(id: string): boolean {
    return FULL_ID.test(id);
  }

  protected override waveformAddress(): string | null {
    return null;
  }

  protected override fileKey(id: string): string {
    return id.replace(':', '-');
  }

  protected override fileFolders(): string[] {
    return ['files', 'preview'];
  }

  protected override downloadFolder(track: KnownTrack): string {
    return licenceInfo(track.licence).reusable ? 'files' : 'preview';
  }

  override usable(id: string): boolean {
    const t = this.known.get(id);
    return !!t && licenceInfo(t.licence).reusable;
  }
}

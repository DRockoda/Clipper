import { protocol } from 'electron';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import type { MediaRegistry } from './media-registry';
import { parseRange } from './range';

export const MEDIA_SCHEME = 'clipper-media';

/** Must run before app `ready`. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
    },
  ]);
}

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.ts': 'video/mp2t',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
};

/**
 * Serves registered media files with HTTP range support, which the decoder uses to read only the
 * parts of a large file it needs. URL form: clipper-media://media/<id>
 */
export function registerMediaProtocol(registry: MediaRegistry): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    const url = new URL(request.url);
    const id = url.pathname.replace(/^\/+/, '');
    const entry = url.hostname === 'media' ? registry.resolve(id) : undefined;
    if (!entry) return new Response('Not found', { status: 404, headers: CORS });

    let size: number;
    try {
      size = (await stat(entry.path)).size;
    } catch {
      return new Response('Not found', { status: 404, headers: CORS });
    }
    const base = {
      ...CORS,
      'Accept-Ranges': 'bytes',
      'Content-Type': MIME[extname(entry.path).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    };

    if (request.method === 'HEAD') {
      return new Response(null, { status: 200, headers: { ...base, 'Content-Length': String(size) } });
    }

    const range = parseRange(request.headers.get('range'), size);
    if (range === 'invalid') {
      return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } });
    }
    if (range) {
      const { start, end } = range;
      const body = Readable.toWeb(createReadStream(entry.path, { start, end })) as ReadableStream<Uint8Array>;
      return new Response(body, {
        status: 206,
        headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
      });
    }
    const body = Readable.toWeb(createReadStream(entry.path)) as ReadableStream<Uint8Array>;
    return new Response(body, { status: 200, headers: { ...base, 'Content-Length': String(size) } });
  });
}

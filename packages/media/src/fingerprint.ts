import { createHash } from 'node:crypto';
import { open, stat } from 'node:fs/promises';

const CHUNK = 64 * 1024;

/**
 * Fast file identity: size + modified time + hash of the first and last 64 KB. Used to key cached
 * derived files (optimized media, proxies, waveforms) and to relink moved media.
 */
export async function fingerprintFile(path: string): Promise<string> {
  const info = await stat(path);
  const hash = createHash('sha1');
  hash.update(`${info.size}:${Math.floor(info.mtimeMs)}`);
  const handle = await open(path, 'r');
  try {
    const head = Buffer.alloc(Math.min(CHUNK, info.size));
    await handle.read(head, 0, head.length, 0);
    hash.update(head);
    if (info.size > CHUNK * 2) {
      const tailBuf = Buffer.alloc(CHUNK);
      await handle.read(tailBuf, 0, CHUNK, info.size - CHUNK);
      hash.update(tailBuf);
    }
  } finally {
    await handle.close();
  }
  return hash.digest('hex').slice(0, 20);
}

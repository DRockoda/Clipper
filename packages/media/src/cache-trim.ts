import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

export interface TrimResult {
  /** Entries deleted, oldest first. */
  removed: string[];
  freedBytes: number;
  /** What the cache holds afterwards. */
  sizeBytes: number;
}

async function sizeOf(path: string): Promise<number> {
  const s = await stat(path).catch(() => null);
  if (!s) return 0;
  if (!s.isDirectory()) return s.size;
  let total = 0;
  for (const e of await readdir(path).catch(() => [] as string[])) total += await sizeOf(join(path, e));
  return total;
}

/** When a media folder was last used: ingest touches its ingest.json on every cache hit. */
async function lastUsed(path: string): Promise<number> {
  const marker = await stat(join(path, 'ingest.json')).catch(() => null);
  return (marker ?? (await stat(path).catch(() => null)))?.mtimeMs ?? 0;
}

/**
 * Keeps the media cache under `limitBytes` (Settings → Performance): scratch folders go first,
 * then whole media folders, least recently used first. Run it while nothing uses the cache (at
 * start-up); a project whose media was trimmed rebuilds it when opened.
 */
export async function trimCache(
  dir: string,
  limitBytes: number,
  options: { keep?: readonly string[]; scratch?: readonly string[] } = {},
): Promise<TrimResult> {
  const keep = new Set(options.keep ?? []);
  const scratch = new Set(options.scratch ?? []);
  const removed: string[] = [];
  let freedBytes = 0;
  const entries = await readdir(dir).catch(() => [] as string[]);
  const candidates: Array<{ name: string; size: number; used: number }> = [];
  let total = 0;
  for (const name of entries) {
    const path = join(dir, name);
    const size = await sizeOf(path);
    if (scratch.has(name)) {
      await rm(path, { recursive: true, force: true }).catch(() => undefined);
      removed.push(name);
      freedBytes += size;
      continue;
    }
    total += size;
    if (!keep.has(name)) candidates.push({ name, size, used: await lastUsed(path) });
  }
  candidates.sort((a, b) => a.used - b.used);
  for (const c of candidates) {
    if (total <= limitBytes) break;
    await rm(join(dir, c.name), { recursive: true, force: true }).catch(() => undefined);
    removed.push(c.name);
    freedBytes += c.size;
    total -= c.size;
  }
  return { removed, freedBytes, sizeBytes: total };
}

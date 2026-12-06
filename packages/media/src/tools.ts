import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { zipExtract } from './zip';

/**
 * Downloadable helper tools (SPEC §9.3): fetched from their official GitHub releases on first use,
 * checked against the checksums published with each release, and replaced on update without
 * touching a copy that's running.
 */

export type ToolId = 'yt-dlp' | 'deno';

export interface ToolDef {
  id: ToolId;
  name: string;
  /** GitHub owner/repository. */
  repo: string;
  /** Release asset to download. */
  asset: string;
  /** Asset listing its checksum (in the same release). */
  checksumAsset: string;
  /** Executable in the tool's folder. */
  exe: string;
  /** The asset is a zip archive holding `exe`. */
  zipped: boolean;
  licence: string;
  homepage: string;
  /** What it's for, for the Settings screen. */
  purpose: string;
}

export function toolDefs(arch: string = process.arch): Record<ToolId, ToolDef> {
  const arm = arch === 'arm64';
  const denoZip = `deno-${arm ? 'aarch64' : 'x86_64'}-pc-windows-msvc.zip`;
  return {
    'yt-dlp': {
      id: 'yt-dlp',
      name: 'yt-dlp',
      repo: 'yt-dlp/yt-dlp',
      asset: arm ? 'yt-dlp_arm64.exe' : 'yt-dlp.exe',
      checksumAsset: 'SHA2-256SUMS',
      exe: 'yt-dlp.exe',
      zipped: false,
      licence: 'Unlicense',
      homepage: 'https://github.com/yt-dlp/yt-dlp',
      purpose: 'Downloads videos from YouTube, Twitch and Kick links.',
    },
    deno: {
      id: 'deno',
      name: 'Deno',
      repo: 'denoland/deno',
      asset: denoZip,
      checksumAsset: `${denoZip}.sha256sum`,
      exe: 'deno.exe',
      zipped: true,
      licence: 'MIT',
      homepage: 'https://deno.com',
      purpose: 'JavaScript runtime yt-dlp needs for YouTube.',
    },
  };
}

export interface ReleaseInfo {
  tag: string;
  publishedAt: string;
  assetUrl: string;
  assetSize: number;
  checksumUrl: string;
}

/** The parts of a GitHub "latest release" response a tool install needs. */
export function parseRelease(def: ToolDef, json: unknown): ReleaseInfo {
  const r = json as {
    tag_name?: unknown;
    published_at?: unknown;
    assets?: Array<{ name?: unknown; browser_download_url?: unknown; size?: unknown }>;
  };
  if (typeof r?.tag_name !== 'string' || !Array.isArray(r.assets)) throw new Error(`Unexpected release data for ${def.name}`);
  const find = (name: string): { browser_download_url?: unknown; size?: unknown } => {
    const a = r.assets!.find((x) => x.name === name);
    if (!a || typeof a.browser_download_url !== 'string') throw new Error(`${def.name} ${r.tag_name as string} has no ${name}`);
    return a;
  };
  const asset = find(def.asset);
  const sums = find(def.checksumAsset);
  const url = (u: unknown): string => {
    const s = String(u);
    if (!/^https:\/\/github\.com\//.test(s)) throw new Error(`Unexpected download location for ${def.name}`);
    return s;
  };
  return {
    tag: r.tag_name,
    publishedAt: typeof r.published_at === 'string' ? r.published_at : '',
    assetUrl: url(asset.browser_download_url),
    assetSize: typeof asset.size === 'number' ? asset.size : 0,
    checksumUrl: url(sums.browser_download_url),
  };
}

/**
 * SHA-256 for `fileName` from a checksum file: `sha256sum` lines ("<hex>  name") or a single
 * hash (PowerShell Get-FileHash output, as Deno publishes). Lower-case hex, or null.
 */
export function parseChecksum(text: string, fileName: string): string | null {
  const hashes: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /\b([a-fA-F0-9]{64})\b/.exec(line);
    if (!m) continue;
    const hash = m[1]!.toLowerCase();
    const rest = line.replace(m[1]!, '').trim().replace(/^\*/, '');
    if (rest === fileName || rest.endsWith(`/${fileName}`)) return hash;
    hashes.push(hash);
  }
  // A file with one hash and no name on its line (Deno's) is the hash of its own asset.
  const named = text.split(/\r?\n/).some((l) => /\b[a-fA-F0-9]{64}\b\s+\S/.test(l) && !/^\s*Hash\s*:/i.test(l));
  return hashes.length === 1 && !named ? hashes[0]! : null;
}

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

export interface NetOptions {
  fetch: FetchLike;
  /** Sent as User-Agent (GitHub's API requires one). */
  userAgent: string;
  signal?: AbortSignal;
}

export async function latestRelease(def: ToolDef, net: NetOptions): Promise<ReleaseInfo> {
  const res = await net.fetch(`https://api.github.com/repos/${def.repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': net.userAgent },
    signal: net.signal,
  });
  if (!res.ok) throw new Error(`Couldn't check for ${def.name} updates (GitHub answered ${res.status})`);
  return parseRelease(def, await res.json());
}

/** Streams a download to `dest`, checking its SHA-256. Writes `dest.part` first, so a failure never leaves a bad file. */
export async function downloadVerified(
  url: string,
  dest: string,
  sha256: string,
  net: NetOptions & { onProgress?: (bytes: number, total: number) => void },
): Promise<void> {
  const res = await net.fetch(url, { headers: { 'User-Agent': net.userAgent }, signal: net.signal });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`);
  const total = Number(res.headers.get('content-length') ?? 0);
  const hash = createHash('sha256');
  let bytes = 0;
  const part = `${dest}.part`;
  const body = Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>);
  body.on('data', (chunk: Buffer) => {
    hash.update(chunk);
    bytes += chunk.length;
    net.onProgress?.(bytes, total);
  });
  try {
    await pipeline(body, createWriteStream(part), { signal: net.signal });
    const got = hash.digest('hex');
    if (got !== sha256.toLowerCase())
      throw new Error(`Checksum mismatch for ${url.split('/').pop()}: the download was damaged or tampered with`);
    await rename(part, dest);
  } catch (err) {
    await rm(part, { force: true }).catch(() => undefined);
    throw err;
  }
}

/**
 * Downloads and installs a tool release into `dir` (its own folder), verifying the checksum.
 * Replaces an existing copy even while it runs: Windows lets a running exe be renamed.
 */
export async function installTool(
  def: ToolDef,
  release: ReleaseInfo,
  dir: string,
  net: NetOptions & { onProgress?: (fraction: number) => void },
): Promise<string> {
  await mkdir(dir, { recursive: true });
  const sumsRes = await net.fetch(release.checksumUrl, { headers: { 'User-Agent': net.userAgent }, signal: net.signal });
  if (!sumsRes.ok) throw new Error(`Couldn't get the ${def.name} checksum (${sumsRes.status})`);
  const sha = parseChecksum(await sumsRes.text(), def.asset);
  if (!sha) throw new Error(`No checksum published for ${def.asset}`);

  const download = join(dir, `${def.asset}.download`);
  await downloadVerified(release.assetUrl, download, sha, {
    ...net,
    onProgress: (bytes, total) => net.onProgress?.(Math.min(0.99, bytes / Math.max(1, total || release.assetSize))),
  });
  const exe = join(dir, def.exe);
  const fresh = `${exe}.new`;
  try {
    if (def.zipped) {
      await writeFile(fresh, await zipExtract(await readFile(download), def.exe));
      await rm(download, { force: true });
    } else {
      await rename(download, fresh);
    }
    await rm(`${exe}.old`, { force: true }).catch(() => undefined);
    await rename(exe, `${exe}.old`).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
    await rename(fresh, exe);
    // The old copy can't be deleted while it runs; the next install cleans it up.
    await rm(`${exe}.old`, { force: true }).catch(() => undefined);
  } finally {
    await rm(download, { force: true }).catch(() => undefined);
    await rm(fresh, { force: true }).catch(() => undefined);
  }
  net.onProgress?.(1);
  return exe;
}

/** True when release tag `next` is newer than `current` (dates like 2026.12.06 or semver like v2.9.8). */
export function isNewerTag(next: string, current: string | null): boolean {
  if (!current) return true;
  const parts = (t: string): number[] =>
    t
      .replace(/^v/i, '')
      .split(/[.-]/)
      .map((x) => Number.parseInt(x, 10) || 0);
  const a = parts(next);
  const b = parts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

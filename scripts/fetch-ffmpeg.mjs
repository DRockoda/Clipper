#!/usr/bin/env node
/**
 * Downloads the pinned FFmpeg release series for Windows (BtbN builds, linked from ffmpeg.org),
 * verifies it against the release's published SHA-256 checksums and extracts ffmpeg.exe,
 * ffprobe.exe, their DLLs and the licence into resources/bin (git-ignored, bundled by the installer).
 *
 * Usage: node scripts/fetch-ffmpeg.mjs [--force]
 * Set GITHUB_TOKEN to avoid GitHub API rate limits in CI.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const SERIES = '9.1';
const ASSET = `ffmpeg-n${SERIES}-latest-win64-gpl-shared-${SERIES}.zip`;
const RELEASE_API = 'https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = join(ROOT, '.cache', 'ffmpeg');
const BIN_DIR = join(ROOT, 'resources', 'bin');
const force = process.argv.includes('--force');

if (process.platform !== 'win32') {
  console.log('fetch-ffmpeg: only Windows builds are fetched. Skipping on', process.platform);
  process.exit(0);
}

if (!force && existsSync(join(BIN_DIR, 'ffmpeg.exe')) && existsSync(join(BIN_DIR, 'ffprobe.exe'))) {
  console.log('fetch-ffmpeg: resources/bin already has ffmpeg.exe and ffprobe.exe (use --force to refetch).');
  printVersion();
  process.exit(0);
}

const headers = { 'User-Agent': 'the-clipper-build', Accept: 'application/vnd.github+json' };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

console.log(`fetch-ffmpeg: looking up ${ASSET}…`);
const release = await getJson(RELEASE_API);
const asset = release.assets.find((a) => a.name === ASSET);
const checksums = release.assets.find((a) => a.name === 'checksums.sha256');
if (!asset || !checksums) {
  const names = release.assets.map((a) => a.name).filter((n) => n.includes('win64'));
  throw new Error(`Asset ${ASSET} not found in the latest BtbN release. Available: ${names.join(', ')}`);
}

const checksumText = await (await fetchOk(checksums.browser_download_url)).text();
const expected = checksumText
  .split(/\r?\n/)
  .map((line) => line.trim().split(/\s+/))
  .find((parts) => parts[1]?.replace(/^\*/, '') === ASSET)?.[0];
if (!expected) throw new Error(`No checksum listed for ${ASSET}`);

await mkdir(CACHE_DIR, { recursive: true });
const zipPath = join(CACHE_DIR, ASSET);
if (!existsSync(zipPath) || (await sha256(zipPath)) !== expected) {
  console.log(`fetch-ffmpeg: downloading ${(asset.size / 1024 / 1024).toFixed(1)} MB…`);
  const res = await fetchOk(asset.browser_download_url);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(zipPath));
}
const actual = await sha256(zipPath);
if (actual !== expected) {
  await rm(zipPath, { force: true });
  throw new Error(`Checksum mismatch for ${ASSET}: expected ${expected}, got ${actual}`);
}
console.log('fetch-ffmpeg: checksum OK');

const extractDir = join(CACHE_DIR, 'extract');
await rm(extractDir, { recursive: true, force: true });
await mkdir(extractDir, { recursive: true });
const tar = spawnSync('tar', ['-xf', zipPath, '-C', extractDir], { stdio: 'inherit' });
if (tar.status !== 0) throw new Error('Extracting the FFmpeg zip with tar failed');

const [top] = await readdir(extractDir);
const srcBin = join(extractDir, top, 'bin');
await rm(BIN_DIR, { recursive: true, force: true });
await mkdir(BIN_DIR, { recursive: true });
for (const name of await readdir(srcBin)) {
  if (name === 'ffplay.exe') continue; // not needed
  if (name.endsWith('.exe') || name.endsWith('.dll')) await copyFile(join(srcBin, name), join(BIN_DIR, name));
}
const licence = join(extractDir, top, 'LICENSE.txt');
if (existsSync(licence)) await copyFile(licence, join(BIN_DIR, 'FFMPEG-LICENSE.txt'));
await writeFile(
  join(BIN_DIR, 'FFMPEG-VERSION.txt'),
  `asset: ${ASSET}\nsha256: ${actual}\nsource: ${asset.browser_download_url}\nfetched: ${new Date().toISOString()}\n`,
);
await rm(extractDir, { recursive: true, force: true });

let total = 0;
for (const name of await readdir(BIN_DIR)) total += (await stat(join(BIN_DIR, name))).size;
console.log(`fetch-ffmpeg: installed to resources/bin (${(total / 1024 / 1024).toFixed(1)} MB)`);
printVersion();

// ---------------------------------------------------------------------------

async function fetchOk(url) {
  const res = await fetch(url, { headers: { 'User-Agent': headers['User-Agent'] }, redirect: 'follow' });
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);
  return res;
}

async function getJson(url) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);
  return res.json();
}

function sha256(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

function printVersion() {
  const out = spawnSync(join(BIN_DIR, 'ffmpeg.exe'), ['-hide_banner', '-version'], { encoding: 'utf8' });
  if (out.status === 0) console.log(out.stdout.split('\n')[0]);
}

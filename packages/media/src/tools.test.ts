import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { downloadVerified, installTool, isNewerTag, parseChecksum, parseRelease, toolDefs, type FetchLike } from './tools';
import { formatClock, parseClock } from '@clipper/core';
import { zipEntries, zipExtract } from './zip';
import { clipRanges, linkDownloadArgs, errorSummary, parseInfo, parseProgressLine, siteOf, type ToolPaths } from './ytdlp';

/** A minimal zip writer for tests: deflated entries, central directory, end record. */
function makeZip(files: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const comp = deflateRawSync(data);
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/** A fetch that serves fixed bodies by URL. */
function fakeFetch(routes: Record<string, Buffer | string | object>): FetchLike {
  return async (url) => {
    const body = routes[url];
    if (body === undefined) return new Response('not found', { status: 404 });
    if (Buffer.isBuffer(body)) return new Response(new Uint8Array(body), { headers: { 'content-length': String(body.length) } });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body));
  };
}

let dir = '';
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = '';
});

describe('zip', () => {
  it('lists and extracts deflated entries, CRC-checked', async () => {
    const exe = Buffer.from('MZ fake executable '.repeat(500));
    const zip = makeZip({ 'deno.exe': exe, 'LICENSE.md': Buffer.from('MIT') });
    expect(zipEntries(zip).map((e) => e.name)).toEqual(['deno.exe', 'LICENSE.md']);
    expect((await zipExtract(zip, 'DENO.EXE')).equals(exe)).toBe(true);
    const bad = Buffer.from(zip);
    bad[40] = bad[40]! ^ 0xff; // corrupt the compressed data
    await expect(zipExtract(bad, 'deno.exe')).rejects.toThrow();
    await expect(zipExtract(zip, 'missing.exe')).rejects.toThrow(/not found/);
  });
});

describe('tool releases and checksums', () => {
  const defs = toolDefs('x64');

  it('reads sha256sum lines and PowerShell Get-FileHash output', () => {
    const h1 = 'a'.repeat(64);
    const h2 = 'b'.repeat(64);
    expect(parseChecksum(`${h1}  yt-dlp.exe\n${h2}  yt-dlp_x86.exe\n`, 'yt-dlp.exe')).toBe(h1);
    expect(parseChecksum(`${h1}  yt-dlp_arm64.exe\n${h2}  yt-dlp_x86.exe\n`, 'yt-dlp.exe')).toBeNull();
    const ps = `Algorithm : SHA256\r\nHash      : ${h2.toUpperCase()}\r\nPath      : C:\\a\\deno\\target\\release\\deno-x86_64-pc-windows-msvc.zip\r\n`;
    expect(parseChecksum(ps, 'deno-x86_64-pc-windows-msvc.zip')).toBe(h2);
  });

  it('parses a GitHub release and refuses foreign download hosts', () => {
    const release = {
      tag_name: '2026.12.06',
      published_at: '2026-12-06T01:09:05Z',
      assets: [
        {
          name: 'yt-dlp.exe',
          browser_download_url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.06/yt-dlp.exe',
          size: 23_600_000,
        },
        {
          name: 'SHA2-256SUMS',
          browser_download_url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.06/SHA2-256SUMS',
          size: 900,
        },
      ],
    };
    expect(parseRelease(defs['yt-dlp'], release)).toMatchObject({ tag: '2026.12.06', assetSize: 23_600_000 });
    const evil = { ...release, assets: release.assets.map((a) => ({ ...a, browser_download_url: 'https://evil.example/x.exe' })) };
    expect(() => parseRelease(defs['yt-dlp'], evil)).toThrow(/Unexpected download location/);
    expect(() => parseRelease(defs.deno, release)).toThrow(/has no deno-x86_64/);
  });

  it('compares date and semver tags', () => {
    expect(isNewerTag('2026.12.06', '2026.11.30')).toBe(true);
    expect(isNewerTag('2026.12.06', '2026.12.06')).toBe(false);
    expect(isNewerTag('v2.10.0', 'v2.9.8')).toBe(true);
    expect(isNewerTag('v2.9.8', null)).toBe(true);
  });

  it('downloads with a checksum check and never leaves a bad file', async () => {
    dir = await mkdtemp(join(tmpdir(), 'clipper-tools-'));
    const body = Buffer.from('hello tools');
    const fetch = fakeFetch({ 'https://x/file': body });
    const dest = join(dir, 'file.bin');
    await downloadVerified('https://x/file', dest, sha(body), { fetch, userAgent: 'test' });
    expect((await readFile(dest)).toString()).toBe('hello tools');
    await expect(downloadVerified('https://x/file', join(dir, 'bad.bin'), 'c'.repeat(64), { fetch, userAgent: 'test' })).rejects.toThrow(
      /Checksum mismatch/,
    );
    await expect(readFile(join(dir, 'bad.bin'))).rejects.toThrow();
    await expect(readFile(join(dir, 'bad.bin.part'))).rejects.toThrow();
  });

  it('installs a zipped tool and replaces an existing copy', async () => {
    dir = await mkdtemp(join(tmpdir(), 'clipper-tools-'));
    const def = defs.deno;
    const exe = Buffer.from('new deno');
    const zip = makeZip({ 'deno.exe': exe });
    const release = {
      tag: 'v2.9.8',
      publishedAt: '',
      assetUrl: 'https://github.com/d/zip',
      assetSize: zip.length,
      checksumUrl: 'https://github.com/d/sum',
    };
    const fetch = fakeFetch({
      'https://github.com/d/zip': zip,
      'https://github.com/d/sum': `Algorithm : SHA256\nHash      : ${sha(zip).toUpperCase()}\n`,
    });
    await writeFile(join(dir, 'deno.exe'), 'old deno');
    const progress: number[] = [];
    const path = await installTool(def, release, dir, { fetch, userAgent: 'test', onProgress: (f) => progress.push(f) });
    expect((await readFile(path)).toString()).toBe('new deno');
    expect(progress.at(-1)).toBe(1);
  });
});

describe('yt-dlp helpers', () => {
  const tools: ToolPaths = { ytdlp: 'C:\\t\\yt-dlp.exe', deno: 'C:\\t\\deno.exe', ffmpegDir: 'C:\\bin' };

  it('accepts the sites it knows and links straight to a media file, nothing else', () => {
    expect(siteOf('https://www.youtube.com/watch?v=aqz-KE-bpKQ')).toBe('youtube');
    expect(siteOf('https://youtu.be/aqz-KE-bpKQ?t=30')).toBe('youtube');
    expect(siteOf('https://www.twitch.tv/videos/123')).toBe('twitch');
    expect(siteOf('https://clips.twitch.tv/Abc')).toBe('twitch');
    expect(siteOf('https://kick.com/someone/videos/abc')).toBe('kick');
    expect(siteOf('https://soundcloud.com/someone/a-song')).toBe('soundcloud');
    expect(siteOf('https://vimeo.com/123456')).toBe('vimeo');
    expect(siteOf('https://someone.bandcamp.com/track/x')).toBe('bandcamp');
    expect(siteOf('https://www.mixcloud.com/someone/set/')).toBe('mixcloud');
    expect(siteOf('https://files.example.org/music/loop.mp3?x=1')).toBe('file');
    expect(siteOf('https://example.org/page.html')).toBeNull();
    expect(siteOf('https://youtube.com.evil.example/watch')).toBeNull();
    expect(siteOf('https://user:pw@youtube.com/watch')).toBeNull();
    expect(siteOf('file:///C:/x.mp4')).toBeNull();
    expect(siteOf('--exec calc')).toBeNull();
  });

  it('reads the info JSON: heights, chapters, heatmap, live', () => {
    const info = parseInfo(
      {
        id: 'aqz-KE-bpKQ',
        title: 'Big Buck Bunny',
        webpage_url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
        uploader: 'Blender',
        duration: 635,
        thumbnail: 'https://i.ytimg.com/vi/x/maxresdefault.jpg',
        formats: [
          { height: 1080, vcodec: 'avc1', acodec: 'none' },
          { height: 2160, vcodec: 'vp9', acodec: 'none' },
          { height: 1080, vcodec: 'vp9', acodec: 'none' },
          { vcodec: 'none', acodec: 'mp4a' },
        ],
        chapters: [{ start_time: 0, end_time: 60, title: 'Intro' }],
        heatmap: [
          { start_time: 0, end_time: 6.35, value: 1 },
          { start_time: 6.35, end_time: 12.7, value: 0.4 },
        ],
      },
      'youtube',
    );
    expect(info).toMatchObject({ title: 'Big Buck Bunny', durationSec: 635, heights: [2160, 1080], hasAudio: true, isLive: false });
    expect(info.chapters).toEqual([{ start: 0, end: 60, title: 'Intro' }]);
    expect(info.heatmap).toHaveLength(2);
    expect(parseInfo({ live_status: 'is_live', formats: [] }, 'twitch').isLive).toBe(true);
    expect(() => parseInfo({ _type: 'playlist' }, 'youtube')).toThrow(/playlist/);
  });

  it('re-times chapters to a section', () => {
    const list = [
      { start: 0, end: 60, title: 'a' },
      { start: 60, end: 120, title: 'b' },
      { start: 120, end: 180, title: 'c' },
    ];
    expect(clipRanges(list, { start: 90, end: 130 })).toEqual([
      { start: 0, end: 30, title: 'b' },
      { start: 30, end: 40, title: 'c' },
    ]);
  });

  it('parses and formats clock times', () => {
    expect(parseClock('1:02:00')).toBe(3720);
    expect(parseClock('62:00')).toBe(3720);
    expect(parseClock('90')).toBe(90);
    expect(parseClock('1h2m')).toBe(3720);
    expect(parseClock('1:x')).toBeNull();
    expect(formatClock(3720)).toBe('1:02:00');
    expect(formatClock(65)).toBe('1:05');
  });

  it('builds download arguments with a section and the URL after --', () => {
    const args = linkDownloadArgs(
      { url: 'https://youtu.be/x', quality: '1080', section: { start: 3720, end: 4200.5 }, folder: 'D:\\dl', pathFile: 'D:\\p.txt' },
      tools,
    );
    expect(args).toContain('--ignore-config');
    expect(args[args.indexOf('--js-runtimes') + 1]).toBe('deno:C:\\t\\deno.exe');
    expect(args[args.indexOf('--download-sections') + 1]).toBe('*1:02:00.000-1:10:00.500');
    expect(args[args.indexOf('-S') + 1]).toBe('res:1080,vcodec:h264,acodec:aac');
    expect(args.slice(-2)).toEqual(['--', 'https://youtu.be/x']);
    const audio = linkDownloadArgs(
      { url: 'https://youtu.be/x', quality: 'audio', section: null, folder: 'D:\\dl', pathFile: 'D:\\p.txt' },
      tools,
    );
    expect(audio).toContain('-x');
    expect(audio).not.toContain('--download-sections');
  });

  it('parses progress lines', () => {
    expect(parseProgressLine('[clipper] downloading 1048576 4194304 NA 524288.5 6')).toEqual({
      kind: 'bytes',
      downloaded: 1048576,
      total: 4194304,
      speed: 524288.5,
      eta: 6,
      finished: false,
    });
    expect(parseProgressLine('[clipper] downloading 100 NA 400 NA NA')).toMatchObject({ total: 400, speed: null });
    expect(parseProgressLine('frame=  240 fps=0.0 q=-1.0 size=    1024KiB time=00:00:10.01 bitrate=')).toEqual({
      kind: 'time',
      seconds: 10.01,
    });
    expect(parseProgressLine('[Merger] Merging formats into "x.mp4"')).toEqual({ kind: 'stage', text: 'Finishing…' });
    expect(parseProgressLine('[youtube] Extracting URL')).toBeNull();
  });

  it('turns yt-dlp errors into plain messages', () => {
    expect(errorSummary('WARNING: x\nERROR: [youtube] abc: Video unavailable. This video has been removed')).toBe(
      'This video is unavailable.',
    );
    expect(errorSummary('ERROR: [youtube] abc: Sign in to confirm you’re not a bot')).toMatch(/not a bot/);
    expect(errorSummary('ERROR: Something odd')).toBe('Something odd');
  });
});

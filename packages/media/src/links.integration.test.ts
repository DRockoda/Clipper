import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { probeArgs } from './ffmpeg-args';
import { parseFfprobeJson } from './probe';
import { runProcess } from './run';
import { ToolManager } from './tool-manager';
import { linkDownloadArgs, linkProbeArgs, parseInfo, siteOf, type ToolPaths } from './ytdlp';

/**
 * Real-network check of link import: installs yt-dlp + Deno from GitHub (into the app's tools
 * folder, so the app reuses them), looks up a Creative Commons video on YouTube and downloads a
 * 20-second section. Opt-in: CLIPPER_LINK_TEST=1 npm run spike:ingest -- links
 */
const enabled = !!process.env['CLIPPER_LINK_TEST'];
const VIDEO = process.env['CLIPPER_LINK_URL'] ?? 'https://www.youtube.com/watch?v=aqz-KE-bpKQ'; // Big Buck Bunny (Blender, CC BY)
const bin = resolve(__dirname, '../../../resources/bin');
const toolsDir = join(process.env['LOCALAPPDATA'] ?? tmpdir(), 'TheClipper', 'tools');

describe.skipIf(!enabled)('link import (network)', () => {
  let paths: ToolPaths;

  it('installs yt-dlp and Deno, checksum-verified', async () => {
    const manager = new ToolManager({ dir: toolsDir, fetch: (u, i) => fetch(u, i), userAgent: 'TheClipper-test', log: console });
    await manager.ensure();
    const status = await manager.getStatus();
    expect(status.ready).toBe(true);
    const p = await manager.paths();
    paths = { ytdlp: p!.ytdlp, deno: p!.deno, ffmpegDir: bin };
    const help = await runProcess(paths.ytdlp, ['--help'], { captureStdout: true });
    expect(help.stdout.toString()).toContain('--js-runtimes');
  });

  it('looks up the video', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'clipper-probe-'));
    try {
      const base = join(dir, 'probe');
      const r = await runProcess(paths.ytdlp, linkProbeArgs(VIDEO, paths, base), { captureStdout: true }).catch((e: Error) => e);
      if (r instanceof Error) throw r;
      const info = parseInfo(JSON.parse(await readFile(`${base}.info.json`, 'utf8')), siteOf(VIDEO)!);
      console.log(
        `probe: ${info.title} · ${info.durationSec}s · heights ${info.heights.join('/')} · ${info.chapters.length} chapters · ${info.heatmap.length} heatmap points`,
      );
      expect(info.title.length).toBeGreaterThan(0);
      expect(info.heights.length).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('downloads a 20 s section at 720p', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'clipper-dl-'));
    try {
      const pathFile = join(dir, 'path.txt');
      const started = Date.now();
      await runProcess(
        paths.ytdlp,
        linkDownloadArgs({ url: VIDEO, quality: '720', section: { start: 60, end: 80 }, folder: dir, pathFile }, paths),
        {
          captureStdout: true,
        },
      );
      const file = (await readFile(pathFile, 'utf8')).trim().split(/\r?\n/).pop()!;
      console.log(`downloaded in ${((Date.now() - started) / 1000).toFixed(1)} s: ${file}`);
      console.log(`folder: ${(await readdir(dir)).join(', ')}`);
      const out = await runProcess(join(bin, 'ffprobe.exe'), probeArgs(file), { captureStdout: true });
      const probe = parseFfprobeJson(JSON.parse(out.stdout.toString()));
      console.log(
        `video ${probe.video?.codec} ${probe.video?.width}x${probe.video?.height} · audio ${probe.audio?.codec} · ${probe.durationSec}s`,
      );
      expect(probe.durationSec).toBeGreaterThan(18);
      expect(probe.durationSec).toBeLessThan(26);
      expect(probe.video!.height).toBeLessThanOrEqual(720);
      expect(probe.audio).not.toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * Stage 0 ingest spike: runs the real pipeline (ffprobe → classify → remux/optimize → peaks → filmstrip) on
 * every generated fixture and checks the decisions and outputs. Writes bench-results/ingest.json.
 *
 * Run with `npm run spike:ingest` after `npm run fetch:ffmpeg` and `npm run fixtures`.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { packetTimingArgs, probeArgs } from './ffmpeg-args';
import { IngestCancelledError, ingestFile, makeSeekCopy, type IngestResult } from './ingest';
import { parseFfprobeJson } from './probe';
import { runProcess } from './run';
import { analyzeFrameTiming, keyframeStats, parseKeyframeTimes, parsePacketTimes } from './timing';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const FIXTURES = join(ROOT, 'fixtures');
const BIN = join(ROOT, 'resources', 'bin');
const tools = { ffmpeg: join(BIN, 'ffmpeg.exe'), ffprobe: join(BIN, 'ffprobe.exe') };
const CACHE = join(ROOT, '.cache', 'ingest-spike');

type Expectation = {
  kind: IngestResult['plan']['kind'];
  action: IngestResult['plan']['action'];
  extra?: (r: IngestResult) => void;
};

const EXPECTED: Record<string, Expectation> = {
  'h264_aac.mp4': { kind: 'video', action: 'use-original' },
  'h264_ac3.mkv': { kind: 'video', action: 'remux', extra: (r) => expect(r.plan.audio).toBe('transcode') },
  'h264_mp3.avi': { kind: 'video', action: 'remux', extra: (r) => expect(r.plan.audio).toBe('copy') },
  'h264_aac.flv': { kind: 'video', action: 'remux' },
  'hevc_10bit.mp4': { kind: 'video', action: 'use-original', extra: (r) => expect(r.plan.needsDecodeCheck).toBe(true) },
  'vp9_opus.webm': { kind: 'video', action: 'use-original' },
  'prores_pcm.mov': { kind: 'video', action: 'optimize' },
  'mpeg2.mpg': { kind: 'video', action: 'optimize' },
  'wmv2_wma.wmv': { kind: 'video', action: 'optimize' },
  'mpeg4_xvid.avi': { kind: 'video', action: 'optimize' },
  'h264_high10.mp4': { kind: 'video', action: 'optimize' },
  'h264_4k.mp4': { kind: 'video', action: 'use-original', extra: (r) => expect(r.plan.proxyRecommended).toBe(true) },
  'vfr_phone.mp4': { kind: 'video', action: 'optimize', extra: (r) => expect(r.plan.conformFps).toEqual({ num: 60, den: 1 }) },
  'rotated_phone.mp4': { kind: 'video', action: 'use-original', extra: (r) => expect(r.probe.video?.rotation).toBe(90) },
  'tone.mp3': { kind: 'audio', action: 'use-original' },
  'tone.flac': { kind: 'audio', action: 'use-original' },
  'tone.wav': { kind: 'audio', action: 'use-original' },
  'tone.m4a': { kind: 'audio', action: 'use-original' },
  'tone.wma': { kind: 'audio', action: 'optimize' },
  'still.png': { kind: 'image', action: 'use-original' },
  'bench_a.mp4': { kind: 'video', action: 'use-original' },
  'long_10min_gop4s.mp4': {
    kind: 'video',
    action: 'use-original',
    extra: (r) => {
      expect(r.keyframes?.maxSec).toBeCloseTo(4, 0);
      expect(r.seekCopyRecommended).toBe(true);
    },
  },
};

const ready = existsSync(tools.ffmpeg) && existsSync(FIXTURES);

describe.skipIf(!ready)('ingest spike (real ffmpeg)', () => {
  const report: Array<Record<string, unknown>> = [];

  for (const [name, expected] of Object.entries(EXPECTED)) {
    // CI generates fixtures with --skip-long, so the 10-minute file may be absent.
    it.skipIf(!existsSync(join(FIXTURES, name)))(
      name,
      async () => {
        const path = join(FIXTURES, name);
        const t0 = performance.now();
        const result = await ingestFile(path, tools, CACHE, { force: true });
        const totalMs = Math.round(performance.now() - t0);

        expect(result.plan.kind).toBe(expected.kind);
        expect(result.plan.action).toBe(expected.action);
        expected.extra?.(result);
        expect(existsSync(result.playablePath)).toBe(true);
        if (result.probe.audio) expect(result.peaksPath && existsSync(result.peaksPath)).toBe(true);
        if (expected.kind === 'video') {
          expect(result.filmstrip && existsSync(result.filmstrip.path)).toBe(true);
          expect(result.keyframes).not.toBeNull();
        } else {
          expect(result.filmstrip).toBeNull();
        }

        // Whatever we produced must now be something the editor can decode.
        if (result.plan.action !== 'use-original') {
          const { stdout } = await runProcess(tools.ffprobe, probeArgs(result.playablePath), { captureStdout: true });
          const out = parseFfprobeJson(JSON.parse(stdout.toString('utf8')));
          if (expected.kind === 'video') {
            expect(['h264', 'hevc']).toContain(out.video?.codec);
            if (out.audio) expect(['aac', 'mp3', 'opus', 'flac']).toContain(out.audio.codec);
            if (result.plan.conformFps) {
              const pkt = await runProcess(tools.ffprobe, packetTimingArgs(result.playablePath), { captureStdout: true });
              expect(analyzeFrameTiming(parsePacketTimes(pkt.stdout.toString('utf8'))).isVariable).toBe(false);
            }
          } else {
            expect(out.audio?.codec).toBe('flac');
          }
        }

        report.push({
          file: name,
          kind: result.plan.kind,
          action: result.plan.action,
          audio: result.plan.audio,
          reasons: result.plan.reasons,
          durationSec: result.probe.durationSec,
          gopSec: result.keyframes?.maxSec,
          totalMs,
          stagesMs: result.timingsMs,
        });
      },
      300_000,
    );
  }

  it.skipIf(!existsSync(join(FIXTURES, 'long_10min_gop4s.mp4')))(
    'makes a 1 s keyframe seek copy for a long-GOP source',
    async () => {
      const first = await ingestFile(join(FIXTURES, 'long_10min_gop4s.mp4'), tools, CACHE);
      const t0 = performance.now();
      const result = await makeSeekCopy(first, tools, CACHE);
      const ms = Math.round(performance.now() - t0);
      expect(result.seekPath && existsSync(result.seekPath)).toBe(true);
      const pkt = await runProcess(tools.ffprobe, packetTimingArgs(result.seekPath!), { captureStdout: true });
      const csv = pkt.stdout.toString('utf8');
      expect(keyframeStats(parseKeyframeTimes(csv), parsePacketTimes(csv))!.maxSec).toBeLessThanOrEqual(1.05);
      // The cache remembers it.
      expect((await ingestFile(join(FIXTURES, 'long_10min_gop4s.mp4'), tools, CACHE)).seekPath).toBe(result.seekPath);
      report.push({
        file: 'long_10min_gop4s.mp4 (seek copy)',
        action: 'seek-copy',
        durationSec: first.probe.durationSec,
        totalMs: ms,
        stagesMs: {},
      });
    },
    600_000,
  );

  it('writes the report', async () => {
    await mkdir(join(ROOT, 'bench-results'), { recursive: true });
    await writeFile(join(ROOT, 'bench-results', 'ingest.json'), JSON.stringify(report, null, 2));
    console.table(
      report.map((r) => ({
        file: r.file,
        action: r.action,
        audio: r.audio,
        'media s': r.durationSec,
        'GOP s': r.gopSec,
        'ingest ms': r.totalMs,
        'thumbs ms': (r.stagesMs as IngestResult['timingsMs']).thumbnails,
      })),
    );
  });
});

describe('cancelling a conversion', () => {
  it('stops ffmpeg part way, deletes what it had made and reports progress before that', async () => {
    const source = join(FIXTURES, 'prores_pcm.mov');
    if (!existsSync(source)) return;
    const cache = join(CACHE, 'cancel');
    await rm(cache, { recursive: true, force: true });
    const controller = new AbortController();
    const seen: number[] = [];
    const run = ingestFile(source, tools, cache, {
      signal: controller.signal,
      onProgress: (p) => {
        seen.push(p.overall);
        if (p.stage === 'process' && p.fraction > 0) controller.abort();
      },
    });
    await expect(run).rejects.toBeInstanceOf(IngestCancelledError);
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.every((v, i) => i === 0 || v >= seen[i - 1]!)).toBe(true);
    expect(await readdir(cache)).toEqual([]);
  });
});

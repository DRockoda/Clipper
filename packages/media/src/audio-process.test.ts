import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  denoiseArgs,
  loudnessFilter,
  makeDenoisedCopy,
  measureLoudness,
  parseLoudnessStats,
  SHORTS_LOUDNESS,
  type LoudnessStats,
} from './audio-process';
import { probeArgs } from './ffmpeg-args';
import { parseFfprobeJson } from './probe';
import { runProcess } from './run';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const BIN = join(ROOT, 'resources', 'bin');
const exe = process.platform === 'win32' ? '.exe' : '';
const tools = { ffmpeg: join(BIN, `ffmpeg${exe}`), ffprobe: join(BIN, `ffprobe${exe}`) };
const haveFfmpeg = existsSync(tools.ffmpeg) && existsSync(tools.ffprobe);
const TMP = join(ROOT, '.cache', 'audio-process-test');

const SAMPLE = `[Parsed_loudnorm_0 @ 0000]
{
	"input_i" : "-27.61",
	"input_tp" : "-24.03",
	"input_lra" : "0.00",
	"input_thresh" : "-37.61",
	"output_i" : "-14.10",
	"output_tp" : "-10.52",
	"output_lra" : "0.00",
	"output_thresh" : "-24.10",
	"normalization_type" : "dynamic",
	"target_offset" : "0.10"
}
`;

describe('loudness args', () => {
  it('parses the loudnorm JSON from stderr', () => {
    expect(parseLoudnessStats(`size=N/A time=00:00:05.00\n${SAMPLE}`)).toEqual({
      inputI: -27.61,
      inputTp: -24.03,
      inputLra: 0,
      inputThresh: -37.61,
      targetOffset: 0.1,
    });
  });

  it('rejects missing or silent measurements', () => {
    expect(parseLoudnessStats('no json here')).toBeNull();
    expect(parseLoudnessStats(SAMPLE.replace('"-27.61"', '"-inf"'))).toBeNull();
  });

  it('builds a linear second pass at -14 LUFS / -1 dBTP, back at 48 kHz', () => {
    const stats: LoudnessStats = { inputI: -20, inputTp: -3.5, inputLra: 4, inputThresh: -30, targetOffset: 0.2 };
    const filter = loudnessFilter(stats);
    expect(filter).toContain('I=-14:TP=-1');
    expect(filter).toContain('measured_I=-20.00');
    expect(filter).toContain('linear=true');
    expect(filter.endsWith('aresample=48000')).toBe(true);
  });

  it('denoise writes FLAC from the first audio stream without a shell string', () => {
    const args = denoiseArgs('in put.mp4', 'out.flac', 'strong');
    expect(args).toContain('in put.mp4');
    expect(args.join(' ')).toContain('-map 0:a:0 -vn');
    expect(args[args.indexOf('-c:a') + 1]).toBe('flac');
    expect(args[args.indexOf('-af') + 1]).toMatch(/afftdn.*afftdn/);
  });
});

describe.skipIf(!haveFfmpeg)('audio processing with FFmpeg', () => {
  afterAll(() => rm(TMP, { recursive: true, force: true }));

  const makeTone = async (name: string, filter: string, seconds = 4): Promise<string> => {
    await mkdir(TMP, { recursive: true });
    const out = join(TMP, name);
    await runProcess(tools.ffmpeg, [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      filter.replaceAll('$D', String(seconds)),
      '-ac',
      '2',
      out,
    ]);
    return out;
  };

  it('normalizes a quiet mix to -14 LUFS without passing -1 dBTP', async () => {
    const quiet = await makeTone('quiet.wav', 'sine=frequency=440:sample_rate=48000:duration=$D,volume=-30dB');
    const before = await measureLoudness(tools.ffmpeg, quiet);
    expect(before).not.toBeNull();
    expect(before!.inputI).toBeLessThan(-25);
    const out = join(TMP, 'normalized.wav');
    await runProcess(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-i', quiet, '-af', loudnessFilter(before!), out]);
    const after = await measureLoudness(tools.ffmpeg, out);
    expect(Math.abs(after!.inputI - SHORTS_LOUDNESS.integrated)).toBeLessThan(1);
    expect(after!.inputTp).toBeLessThanOrEqual(SHORTS_LOUDNESS.truePeak + 0.2);
  });

  it('treats silence as nothing to normalize', async () => {
    const silent = await makeTone('silent.wav', 'anullsrc=r=48000:cl=stereo:d=$D');
    expect(await measureLoudness(tools.ffmpeg, silent)).toBeNull();
  });

  it('makes a time-aligned cleaned copy once and reuses it', async () => {
    const noisy = await makeTone(
      'noisy.wav',
      'sine=frequency=300:sample_rate=48000:duration=$D,volume=-12dB[s];anoisesrc=d=$D:a=0.02:r=48000[n];[s][n]amix=inputs=2',
      3,
    );
    const probe = { durationSec: 3 } as Parameters<typeof makeDenoisedCopy>[0]['probe'];
    const job = { fingerprint: 'fp-test', playablePath: noisy, probe };
    await mkdir(join(TMP, 'fp-test'), { recursive: true });
    let progressed = false;
    const out = await makeDenoisedCopy(job, tools, TMP, 'light', { onProgress: () => (progressed = true) });
    expect(out.endsWith('denoise-light.flac')).toBe(true);
    expect(progressed).toBe(true);
    const { stdout } = await runProcess(tools.ffprobe, probeArgs(out), { captureStdout: true });
    const cleaned = parseFfprobeJson(JSON.parse(stdout.toString('utf8')));
    expect(cleaned.audio?.codec).toBe('flac');
    expect(Math.abs((cleaned.durationSec ?? 0) - 3)).toBeLessThan(0.03);
    // Second request finds the finished file instead of running FFmpeg again.
    progressed = false;
    expect(await makeDenoisedCopy(job, tools, TMP, 'light', { onProgress: () => (progressed = true) })).toBe(out);
    expect(progressed).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { classifyMedia } from './classify';
import { filmstripArgs, filmstripLayout, optimizeArgs, remuxArgs } from './ffmpeg-args';
import { bytesToFloat32, computePeaks } from './peaks';
import { parseFfprobeJson } from './probe';
import { lastOutTimeSeconds } from './run';
import { analyzeFrameTiming, keyframeStats, parseKeyframeTimes, parsePacketTimes, pickConformFps } from './timing';

describe('timing', () => {
  it('parses ffprobe packet CSV', () => {
    expect(parsePacketTimes('0.000000\n0.033333\r\n\n0.066667,\n')).toEqual([0, 0.033333, 0.066667]);
  });

  it('treats steady timestamps as constant frame rate, even out of decode order', () => {
    const pts = Array.from({ length: 120 }, (_, i) => i / 30);
    // B-frames make decode order differ from presentation order.
    [pts[3], pts[4]] = [pts[4]!, pts[3]!];
    const stats = analyzeFrameTiming(pts);
    expect(stats.isVariable).toBe(false);
    expect(stats.estimatedFps).toBeCloseTo(30, 0);
  });

  it('needs enough samples', () => {
    expect(analyzeFrameTiming([0, 0.1]).isVariable).toBe(false);
  });

  it('picks the nearest standard rate', () => {
    expect(pickConformFps(29.6)).toEqual({ num: 30, den: 1 });
    expect(pickConformFps(58)).toEqual({ num: 60, den: 1 });
    expect(pickConformFps(24.2)).toEqual({ num: 24, den: 1 });
  });
});

describe('ffmpeg progress', () => {
  it('reads the latest out_time in seconds', () => {
    expect(lastOutTimeSeconds(['frame=10', 'out_time_us=1500000', 'out_time_ms=2500000', 'progress=continue'])).toBe(2.5);
    expect(lastOutTimeSeconds(['progress=continue'])).toBeNull();
  });
});

describe('ffmpeg args', () => {
  const probe = parseFfprobeJson({
    format: { format_name: 'avi' },
    streams: [
      { codec_type: 'video', codec_name: 'hevc', width: 1280, height: 720, avg_frame_rate: '25/1' },
      { codec_type: 'audio', codec_name: 'mp3' },
    ],
  });

  it('remux copies video, tags HEVC for MP4 and never uses a shell string', () => {
    const plan = classifyMedia(probe, null, '.avi');
    const args = remuxArgs('C:\\in put.avi', 'C:\\out.mp4', plan, probe);
    expect(args).toContain('copy');
    expect(args.join(' ')).toContain('-tag:v hvc1');
    expect(args).toContain('C:\\in put.avi'); // path stays one argument, spaces and all
    expect(args.at(-1)).toBe('C:\\out.mp4');
  });

  it('optimize conforms VFR and uses a one-second GOP', () => {
    const plan = { ...classifyMedia(probe, null, '.avi'), action: 'optimize' as const, conformFps: { num: 30, den: 1 } };
    const args = optimizeArgs('in.avi', 'out.mp4', plan, probe);
    const joined = args.join(' ');
    expect(joined).toContain('-fps_mode cfr -r 30/1');
    expect(joined).toContain('-g 30');
    expect(joined).toContain('-c:v libx264');
    expect(joined).toContain('-c:a aac');
  });
});

describe('peaks', () => {
  it('computes min/max pairs per window', () => {
    const samples = new Float32Array([0.1, -0.5, 0.3, 0.9, -0.2]);
    expect(Array.from(computePeaks(samples, 2))).toEqual([
      expect.closeTo(-0.5),
      expect.closeTo(0.1),
      0,
      expect.closeTo(0.9),
      expect.closeTo(-0.2),
      0,
    ]);
  });

  it('converts f32le bytes, dropping a partial trailing sample', () => {
    const src = new Float32Array([1, -1]);
    const bytes = new Uint8Array(src.buffer.byteLength + 2);
    bytes.set(new Uint8Array(src.buffer));
    expect(Array.from(bytesToFloat32(bytes))).toEqual([1, -1]);
  });
});

describe('keyframes', () => {
  it('reads key packets from pts_time,flags CSV', () => {
    const csv = ['0.000000,K__', '0.033333,___', '4.000000,K__', '2.000000,___', 'N/A,K__', '8.000000,K_D', ''].join('\r\n');
    expect(parseKeyframeTimes(csv)).toEqual([0, 4, 8]);
  });

  it('measures the gap between keyframes', () => {
    expect(keyframeStats([0, 1, 2, 6], [0, 6])).toEqual({ maxSec: 4, medianSec: 1, lowerBound: false });
  });

  it('reports a lower bound when only one keyframe was sampled', () => {
    expect(keyframeStats([0], [0, 0.5, 19.9])).toEqual({ maxSec: 19.9, medianSec: 19.9, lowerBound: true });
    expect(keyframeStats([], [])).toBeNull();
  });

  it('falls back to dts when the container has no pts (AVI)', () => {
    const csv = ['N/A,0.000000,K__', 'N/A,0.040000,___', 'N/A,2.000000,K__', ''].join('\n');
    expect(parsePacketTimes(csv)).toEqual([0, 0.04, 2]);
    expect(parseKeyframeTimes(csv)).toEqual([0, 2]);
  });
});

describe('filmstrip', () => {
  it('uses 1 s thumbnails for short clips and caps the count for long ones', () => {
    expect(filmstripLayout(30)).toMatchObject({ intervalSec: 1, count: 30, cols: 20, rows: 2 });
    const hour = filmstripLayout(3600);
    expect(hour.intervalSec).toBe(9);
    expect(hour.count).toBe(400);
    expect(hour.rows).toBe(20);
    expect(filmstripLayout(0.4).count).toBe(1);
  });

  it('decodes keyframes only for long files', () => {
    const long = filmstripArgs('in.mp4', 'out.jpg', filmstripLayout(3600), 3600);
    expect(long.indexOf('-skip_frame')).toBeLessThan(long.indexOf('-i'));
    expect(long).toContain('nokey');
    expect(filmstripArgs('in.mp4', 'out.jpg', filmstripLayout(60), 60)).not.toContain('-skip_frame');
    expect(long.at(-1)).toBe('out.jpg');
  });
});

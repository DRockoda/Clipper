import { describe, expect, it } from 'vitest';
import { classifyMedia } from './classify';
import { parseFfprobeJson, type MediaProbe } from './probe';
import { analyzeFrameTiming } from './timing';

const MP4 = 'mov,mp4,m4a,3gp,3g2,mj2';

function videoProbe(overrides: {
  formatName?: string;
  codec?: string;
  pixFmt?: string;
  width?: number;
  height?: number;
  fps?: string;
  audioCodec?: string | null;
}): MediaProbe {
  const streams: unknown[] = [
    {
      index: 0,
      codec_type: 'video',
      codec_name: overrides.codec ?? 'h264',
      width: overrides.width ?? 1920,
      height: overrides.height ?? 1080,
      pix_fmt: overrides.pixFmt ?? 'yuv420p',
      avg_frame_rate: overrides.fps ?? '30/1',
      r_frame_rate: overrides.fps ?? '30/1',
    },
  ];
  if (overrides.audioCodec !== null) {
    streams.push({ index: 1, codec_type: 'audio', codec_name: overrides.audioCodec ?? 'aac', sample_rate: '48000', channels: 2 });
  }
  return parseFfprobeJson({ format: { format_name: overrides.formatName ?? MP4, duration: '10.0' }, streams });
}

const steady = analyzeFrameTiming(Array.from({ length: 300 }, (_, i) => i / 30));

describe('classifyMedia', () => {
  it('uses H.264/AAC MP4 as is', () => {
    const plan = classifyMedia(videoProbe({}), steady, '.mp4');
    expect(plan.action).toBe('use-original');
    expect(plan.kind).toBe('video');
  });

  it('plays H.264 in MKV directly (Mediabunny reads Matroska)', () => {
    expect(classifyMedia(videoProbe({ formatName: 'matroska,webm' }), steady, '.mkv').action).toBe('use-original');
  });

  it('remuxes H.264 in AVI/FLV/MPEG-TS-on-Blu-ray containers', () => {
    expect(classifyMedia(videoProbe({ formatName: 'avi' }), steady, '.avi').action).toBe('remux');
    expect(classifyMedia(videoProbe({ formatName: 'flv' }), steady, '.flv').action).toBe('remux');
    expect(classifyMedia(videoProbe({ formatName: 'mpegts' }), steady, '.m2ts').action).toBe('remux');
  });

  it('remuxes when only the audio codec is unsupported, converting audio to AAC', () => {
    const plan = classifyMedia(videoProbe({ formatName: 'matroska,webm', audioCodec: 'ac3' }), steady, '.mkv');
    expect(plan.action).toBe('remux');
    expect(plan.audio).toBe('transcode');
  });

  it('copies MP4-friendly audio when remuxing', () => {
    expect(classifyMedia(videoProbe({ formatName: 'avi', audioCodec: 'mp3' }), steady, '.avi').audio).toBe('copy');
  });

  it('optimizes codecs the editor cannot decode', () => {
    for (const codec of ['prores', 'mpeg2video', 'wmv2', 'mpeg4', 'dnxhd']) {
      const plan = classifyMedia(videoProbe({ codec, formatName: 'mov,mp4,m4a,3gp,3g2,mj2' }), steady, '.mov');
      expect(plan.action, codec).toBe('optimize');
      expect(plan.audio).toBe('transcode');
    }
  });

  it('optimizes 10-bit and 4:2:2 H.264', () => {
    expect(classifyMedia(videoProbe({ pixFmt: 'yuv420p10le' }), steady).action).toBe('optimize');
    expect(classifyMedia(videoProbe({ pixFmt: 'yuv422p' }), steady).action).toBe('optimize');
  });

  it('flags HEVC for a hardware decode check', () => {
    const plan = classifyMedia(videoProbe({ codec: 'hevc', pixFmt: 'yuv420p10le' }), steady, '.mp4');
    expect(plan.action).toBe('use-original');
    expect(plan.needsDecodeCheck).toBe(true);
  });

  it('conforms variable frame rate to a standard rate', () => {
    // 60 fps for one second, then 30 fps for one second, repeated.
    const pts: number[] = [];
    let t = 0;
    for (let s = 0; s < 6; s++) {
      const step = s % 2 === 0 ? 1 / 60 : 1 / 30;
      const frames = s % 2 === 0 ? 60 : 30;
      for (let i = 0; i < frames; i++) {
        pts.push(t);
        t += step;
      }
    }
    const timing = analyzeFrameTiming(pts);
    expect(timing.isVariable).toBe(true);
    const plan = classifyMedia(videoProbe({}), timing, '.mp4');
    expect(plan.action).toBe('optimize');
    expect(plan.conformFps).toEqual({ num: 60, den: 1 });
  });

  it('recommends a proxy above 1080p', () => {
    expect(classifyMedia(videoProbe({ width: 3840, height: 2160 }), steady).proxyRecommended).toBe(true);
    expect(classifyMedia(videoProbe({}), steady).proxyRecommended).toBe(false);
  });

  it('handles audio-only files', () => {
    const mp3 = parseFfprobeJson({
      format: { format_name: 'mp3' },
      streams: [{ codec_type: 'audio', codec_name: 'mp3' }],
    });
    expect(classifyMedia(mp3, null, '.mp3')).toMatchObject({ kind: 'audio', action: 'use-original' });
    const wma = parseFfprobeJson({
      format: { format_name: 'asf' },
      streams: [{ codec_type: 'audio', codec_name: 'wmav2' }],
    });
    expect(classifyMedia(wma, null, '.wma')).toMatchObject({ kind: 'audio', action: 'optimize' });
  });

  it('treats still images as images', () => {
    const png = parseFfprobeJson({
      format: { format_name: 'png_pipe' },
      streams: [{ codec_type: 'video', codec_name: 'png', width: 100, height: 100 }],
    });
    expect(classifyMedia(png, null, '.png').kind).toBe('image');
  });

  it('ignores cover art when looking for the video stream', () => {
    const withCover = parseFfprobeJson({
      format: { format_name: 'mp3' },
      streams: [
        { codec_type: 'audio', codec_name: 'mp3' },
        { codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
      ],
    });
    expect(withCover.video).toBeNull();
    expect(classifyMedia(withCover, null, '.mp3').kind).toBe('audio');
  });
});

describe('parseFfprobeJson', () => {
  it('reads rotation from the display matrix as clockwise degrees', () => {
    const phone = parseFfprobeJson({
      format: { format_name: MP4 },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'hevc',
          width: 1920,
          height: 1080,
          side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }],
        },
      ],
    });
    expect(phone.video?.rotation).toBe(90);
  });

  it('derives bit depth from the pixel format', () => {
    expect(videoProbe({ pixFmt: 'yuv420p10le' }).video?.bitDepth).toBe(10);
    expect(videoProbe({}).video?.bitDepth).toBe(8);
  });
});

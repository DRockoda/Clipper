import { describe, expect, it } from 'vitest';
import { chooseEncoder, encoderLabel, finishArgs, isHardwareEncoder, retryBitrate, videoEncoderArgs } from './export-args';

describe('encoder choice', () => {
  it('prefers a working GPU encoder when allowed', () => {
    expect(chooseEncoder('hevc', ['hevc_amf', 'hevc_nvenc'], true)).toBe('hevc_nvenc');
    expect(chooseEncoder('hevc', ['hevc_nvenc'], false)).toBe('libx265');
    expect(chooseEncoder('av1', [], true)).toBe('libsvtav1');
    expect(chooseEncoder('vp9', ['vp9_qsv'], true)).toBe('vp9_qsv');
    expect(isHardwareEncoder('av1_qsv')).toBe(true);
    expect(isHardwareEncoder('libx264')).toBe(false);
    expect(encoderLabel('h264_amf')).toBe('AMD GPU');
  });

  it('sets bitrate, pixel format and the hvc1 tag', () => {
    const nv = videoEncoderArgs('hevc_nvenc', 5_000_000, 'hevc');
    expect(nv).toEqual(expect.arrayContaining(['-c:v', 'hevc_nvenc', '-b:v', '5000000', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p']));
    expect(videoEncoderArgs('hevc_qsv', 5_000_000, 'hevc')).toEqual(expect.arrayContaining(['-pix_fmt', 'nv12']));
    expect(videoEncoderArgs('libsvtav1', 2_000_000, 'av1')).not.toContain('-maxrate');
  });
});

describe('finishing command', () => {
  const base = { video: 'v.mp4', audio: 'a.wav', output: 'out', encoder: null, videoBitrate: 8e6, audioBitrate: 192_000, loudness: null };

  it('copies H.264 and adds AAC for MP4', () => {
    const args = finishArgs({ ...base, format: 'mp4-h264', output: 'out.mp4' });
    expect(args.join(' ')).toContain('-map 0:v:0 -c:v copy -map 1:a:0 -c:a aac -b:a 192k -shortest -movflags +faststart out.mp4');
  });

  it('re-encodes for WebM with Opus and the loudness filter', () => {
    const args = finishArgs({
      ...base,
      format: 'webm-vp9',
      output: 'out.webm',
      encoder: 'libvpx-vp9',
      audioBitrate: 160_000,
      loudness: 'loudnorm=I=-14',
    });
    const s = args.join(' ');
    expect(s).toContain('-c:v libvpx-vp9');
    expect(s).toContain('-af loudnorm=I=-14 -c:a libopus -b:a 160k');
    expect(s).not.toContain('faststart');
  });

  it('leaves the audio out of silent shorts', () => {
    const args = finishArgs({ ...base, audio: null, format: 'mov-h264', output: 'out.mov' });
    expect(args).not.toContain('1:a:0');
    expect(args.filter((a) => a === '-i')).toHaveLength(1);
  });

  it('makes GIFs with a palette and audio files without video', () => {
    expect(finishArgs({ ...base, format: 'gif', output: 'o.gif', gif: { fps: 12, colors: 128 } }).join(' ')).toContain(
      'fps=12,split[a][b];[a]palettegen=max_colors=128',
    );
    expect(finishArgs({ ...base, format: 'mp3', video: null, audioBitrate: 256_000, output: 'o.mp3' }).join(' ')).toContain(
      '-c:a libmp3lame -b:a 256k o.mp3',
    );
    expect(finishArgs({ ...base, format: 'wav', video: null, output: 'o.wav' })).toContain('pcm_s16le');
    expect(() => finishArgs({ ...base, format: 'm4a', audio: null, output: 'o.m4a' })).toThrow(/no sound/);
  });

  it('lowers the bitrate after an oversized try', () => {
    expect(retryBitrate(10_000_000, 12 * 1024 * 1024, 10 * 1024 * 1024)).toBeLessThan(10_000_000 * (10 / 12));
  });
});

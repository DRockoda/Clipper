import { EXPORT_FORMATS, type ExportFormat, type VideoCodecFamily } from '@clipper/core';
import { runProcess } from './run';

/**
 * FFmpeg's part of export (SPEC §8.2): finishing what the compositor rendered. It adds the audio,
 * re-encodes to H.265 / VP9 / AV1 / GIF when asked, writes audio-only files, and picks the
 * graphics card's encoder when one works, otherwise a software encoder.
 */

/** Hardware encoders to try, best first (NVIDIA, Intel, AMD). */
export const HARDWARE_ENCODERS: Record<VideoCodecFamily, string[]> = {
  h264: ['h264_nvenc', 'h264_qsv', 'h264_amf'],
  hevc: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf'],
  vp9: ['vp9_qsv'],
  av1: ['av1_nvenc', 'av1_qsv', 'av1_amf'],
};

export const SOFTWARE_ENCODERS: Record<VideoCodecFamily, string> = {
  h264: 'libx264',
  hevc: 'libx265',
  vp9: 'libvpx-vp9',
  av1: 'libsvtav1',
};

export function isHardwareEncoder(encoder: string): boolean {
  return /_(nvenc|qsv|amf)$/.test(encoder);
}

/** A friendly name for logs and the export queue. */
export function encoderLabel(encoder: string): string {
  if (encoder.endsWith('_nvenc')) return 'NVIDIA GPU';
  if (encoder.endsWith('_qsv')) return 'Intel GPU';
  if (encoder.endsWith('_amf')) return 'AMD GPU';
  return 'software';
}

const pixelFormat = (encoder: string): string => (/_(qsv|amf)$/.test(encoder) ? 'nv12' : 'yuv420p');

/** Encodes a few frames of a test pattern: exit code 0 means the encoder works on this PC. */
export function encoderTestArgs(encoder: string): string[] {
  return [
    '-hide_banner',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=640x360:r=30:d=0.2',
    '-frames:v',
    '3',
    '-c:v',
    encoder,
    '-pix_fmt',
    pixelFormat(encoder),
    '-f',
    'null',
    '-',
  ];
}

/** The hardware encoders among `candidates` that work here (each is tried once, in parallel). */
export async function detectWorkingEncoders(ffmpeg: string, candidates: string[], timeoutMs = 15_000): Promise<string[]> {
  const results = await Promise.all(
    candidates.map(async (encoder) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        await runProcess(ffmpeg, encoderTestArgs(encoder), { signal: controller.signal });
        return encoder;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return results.filter((e): e is string => e !== null);
}

/** The encoder to use: the first working hardware one when allowed, else software. */
export function chooseEncoder(codec: VideoCodecFamily, working: string[], allowHardware: boolean): string {
  if (allowHardware) {
    const hw = HARDWARE_ENCODERS[codec].find((e) => working.includes(e));
    if (hw) return hw;
  }
  return SOFTWARE_ENCODERS[codec];
}

/** Video encoder options at an average bitrate (bits per second), peaks capped at 1.5×. */
export function videoEncoderArgs(encoder: string, bitrate: number, codec: VideoCodecFamily): string[] {
  const b = String(Math.round(bitrate));
  const vbv = ['-maxrate', String(Math.round(bitrate * 1.5)), '-bufsize', String(Math.round(bitrate * 2))];
  const tag = codec === 'hevc' ? ['-tag:v', 'hvc1'] : [];
  const pix = ['-pix_fmt', pixelFormat(encoder)];
  if (encoder.endsWith('_nvenc')) return ['-c:v', encoder, '-preset', 'p5', '-rc', 'vbr', '-b:v', b, ...vbv, ...pix, ...tag];
  if (encoder.endsWith('_qsv')) return ['-c:v', encoder, '-preset', 'medium', '-b:v', b, ...vbv, ...pix, ...tag];
  if (encoder.endsWith('_amf')) return ['-c:v', encoder, '-quality', 'balanced', '-rc', 'vbr_peak', '-b:v', b, ...vbv, ...pix, ...tag];
  switch (encoder) {
    case 'libx264':
      return ['-c:v', 'libx264', '-preset', 'medium', '-b:v', b, ...vbv, ...pix];
    case 'libx265':
      return ['-c:v', 'libx265', '-preset', 'fast', '-b:v', b, ...vbv, '-x265-params', 'log-level=error', ...pix, ...tag];
    case 'libvpx-vp9':
      return ['-c:v', 'libvpx-vp9', '-b:v', b, ...vbv, '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', ...pix];
    case 'libsvtav1':
      return ['-c:v', 'libsvtav1', '-preset', '8', '-b:v', b, ...pix];
    default:
      return ['-c:v', encoder, '-b:v', b, ...pix];
  }
}

export interface FinishRequest {
  format: ExportFormat;
  /** Rendered H.264 MP4 (no sound), or null for audio-only formats. */
  video: string | null;
  /** The mix as WAV, or null when the short is silent. */
  audio: string | null;
  output: string;
  /** Re-encode with this encoder; null copies the rendered H.264 as it is. */
  encoder: string | null;
  videoBitrate: number;
  audioBitrate: number;
  /** FFmpeg loudnorm filter for the second pass, or null. */
  loudness: string | null;
  /** GIF frame rate and palette size. */
  gif?: { fps: number; colors: number };
  /** Report progress on stdout (FFmpeg's -progress), for runProcess's onProgress. */
  progress?: boolean;
}

/** The FFmpeg command that turns the rendered picture and the mix into the file asked for. */
export function finishArgs(req: FinishRequest): string[] {
  const info = EXPORT_FORMATS[req.format];
  const head = ['-hide_banner', '-v', 'error', '-y', ...(req.progress ? ['-progress', 'pipe:1', '-nostats'] : [])];
  const audioFilter = req.loudness ? ['-af', req.loudness] : [];

  if (info.kind === 'audio') {
    if (!req.audio) throw new Error('This short has no sound to export.');
    const codec =
      info.audio === 'mp3'
        ? ['-c:a', 'libmp3lame', '-b:a', `${Math.round(req.audioBitrate / 1000)}k`]
        : info.audio === 'pcm'
          ? ['-c:a', 'pcm_s16le']
          : ['-c:a', 'aac', '-b:a', `${Math.round(req.audioBitrate / 1000)}k`, '-movflags', '+faststart'];
    return [...head, '-i', req.audio, '-map', '0:a:0', ...audioFilter, ...codec, req.output];
  }

  if (!req.video) throw new Error('Nothing was rendered.');
  if (info.kind === 'gif') {
    const fps = req.gif?.fps ?? 15;
    const colors = Math.min(256, Math.max(16, req.gif?.colors ?? 256));
    const graph = `[0:v]fps=${fps},split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`;
    return [...head, '-i', req.video, '-filter_complex', graph, '-loop', '0', req.output];
  }

  const video = req.encoder ? videoEncoderArgs(req.encoder, req.videoBitrate, info.codec ?? 'h264') : ['-c:v', 'copy'];
  const audio = req.audio
    ? [
        '-map',
        '1:a:0',
        ...audioFilter,
        ...(info.audio === 'opus' ? ['-c:a', 'libopus'] : ['-c:a', 'aac']),
        '-b:a',
        `${Math.round(req.audioBitrate / 1000)}k`,
        '-shortest',
      ]
    : [];
  const container = info.ext === 'mp4' || info.ext === 'mov' ? ['-movflags', '+faststart'] : [];
  return [...head, '-i', req.video, ...(req.audio ? ['-i', req.audio] : []), '-map', '0:v:0', ...video, ...audio, ...container, req.output];
}

/** Next bitrate to try when a target-size export came out too big. */
export function retryBitrate(bitrate: number, actualBytes: number, targetBytes: number): number {
  return Math.round(bitrate * (targetBytes / actualBytes) * 0.95);
}

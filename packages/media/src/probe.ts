import { parseRational, type Rational } from '@clipper/core';

/** Normalized view of `ffprobe -show_format -show_streams -print_format json` output. */
export interface MediaProbe {
  /** ffprobe format_name, e.g. "mov,mp4,m4a,3gp,3g2,mj2" or "matroska,webm". */
  formatName: string;
  durationSec: number | null;
  sizeBytes: number | null;
  bitRate: number | null;
  video: VideoStreamInfo | null;
  audio: AudioStreamInfo | null;
  /** True when the only "video" stream is a still image (cover art, PNG, JPG…). */
  isStillImage: boolean;
}

export interface VideoStreamInfo {
  index: number;
  codec: string;
  profile: string | null;
  width: number;
  height: number;
  pixFmt: string | null;
  bitDepth: number;
  /** Average frame rate (avg_frame_rate). */
  avgFps: Rational | null;
  /** Base/real frame rate (r_frame_rate). Differs from avgFps for many variable-frame-rate files. */
  rFps: Rational | null;
  /** Clockwise rotation in degrees from display-matrix side data or the legacy rotate tag. */
  rotation: 0 | 90 | 180 | 270;
  frameCount: number | null;
}

export interface AudioStreamInfo {
  index: number;
  codec: string;
  sampleRate: number | null;
  channels: number | null;
}

interface FfprobeStream {
  index?: number;
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  bits_per_raw_sample?: string;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  nb_frames?: string;
  sample_rate?: string;
  channels?: number;
  disposition?: { attached_pic?: number };
  tags?: Record<string, string>;
  side_data_list?: Array<{ side_data_type?: string; rotation?: number }>;
}

interface FfprobeOutput {
  format?: { format_name?: string; duration?: string; size?: string; bit_rate?: string };
  streams?: FfprobeStream[];
}

const STILL_IMAGE_CODECS = new Set(['png', 'mjpeg', 'jpeg2000', 'webp', 'bmp', 'tiff', 'gif', 'heif', 'hevc_image']);
const IMAGE_FORMATS = new Set(['image2', 'png_pipe', 'jpeg_pipe', 'webp_pipe', 'bmp_pipe', 'tiff_pipe', 'gif']);

export function parseFfprobeJson(json: unknown): MediaProbe {
  const data = (json ?? {}) as FfprobeOutput;
  const streams = data.streams ?? [];
  const formatName = data.format?.format_name ?? 'unknown';

  const videoStreams = streams.filter((s) => s.codec_type === 'video');
  const realVideo = videoStreams.find((s) => s.disposition?.attached_pic !== 1);
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const video = realVideo ? toVideoInfo(realVideo) : null;
  const isStillImage =
    !!video && (IMAGE_FORMATS.has(formatName) || (STILL_IMAGE_CODECS.has(video.codec) && (video.frameCount ?? 1) <= 1 && !audioStream));

  return {
    formatName,
    durationSec: toNumber(data.format?.duration),
    sizeBytes: toNumber(data.format?.size),
    bitRate: toNumber(data.format?.bit_rate),
    video,
    audio: audioStream
      ? {
          index: audioStream.index ?? 0,
          codec: audioStream.codec_name ?? 'unknown',
          sampleRate: toNumber(audioStream.sample_rate),
          channels: audioStream.channels ?? null,
        }
      : null,
    isStillImage,
  };
}

function toVideoInfo(s: FfprobeStream): VideoStreamInfo {
  return {
    index: s.index ?? 0,
    codec: s.codec_name ?? 'unknown',
    profile: s.profile ?? null,
    width: s.width ?? 0,
    height: s.height ?? 0,
    pixFmt: s.pix_fmt ?? null,
    bitDepth: bitDepthOf(s),
    avgFps: parseRational(s.avg_frame_rate),
    rFps: parseRational(s.r_frame_rate),
    rotation: rotationOf(s),
    frameCount: toNumber(s.nb_frames),
  };
}

function bitDepthOf(s: FfprobeStream): number {
  const raw = Number(s.bits_per_raw_sample);
  if (Number.isFinite(raw) && raw > 0) return raw;
  const fmt = s.pix_fmt ?? '';
  const m = /p(\d{2})(le|be)$/.exec(fmt);
  if (m?.[1]) return Number(m[1]);
  return 8;
}

function rotationOf(s: FfprobeStream): 0 | 90 | 180 | 270 {
  const matrix = s.side_data_list?.find((d) => d.side_data_type === 'Display Matrix');
  let degrees = matrix?.rotation ?? Number(s.tags?.rotate ?? 0);
  if (!Number.isFinite(degrees)) degrees = 0;
  // ffprobe reports the display-matrix rotation counter-clockwise (e.g. -90 for a portrait phone video).
  if (matrix?.rotation !== undefined) degrees = -degrees;
  const normalized = (((Math.round(degrees / 90) * 90) % 360) + 360) % 360;
  return normalized as 0 | 90 | 180 | 270;
}

function toNumber(value: string | number | undefined): number | null {
  if (value === undefined || value === null || value === '' || value === 'N/A') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

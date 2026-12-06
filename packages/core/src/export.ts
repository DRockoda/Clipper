import type { Rational } from './time';

/**
 * Export formats, platform presets and the arithmetic behind them (SPEC §6.14): output size and
 * frame rate, bitrates for the quality slider and for a target file size, and file names from a
 * pattern. Shared by the export dialog, the export queue in main and the FFmpeg finishing step.
 */

export type ExportFormat = 'mp4-h264' | 'mp4-h265' | 'mov-h264' | 'webm-vp9' | 'webm-av1' | 'gif' | 'mp3' | 'wav' | 'm4a';
export type VideoCodecFamily = 'h264' | 'hevc' | 'vp9' | 'av1';
export type AudioCodec = 'aac' | 'opus' | 'mp3' | 'pcm';

export interface FormatInfo {
  id: ExportFormat;
  label: string;
  ext: string;
  kind: 'video' | 'gif' | 'audio';
  codec: VideoCodecFamily | null;
  audio: AudioCodec | null;
  /** Bitrate needed for the same picture quality, relative to H.264. */
  efficiency: number;
  hint: string;
}

export const EXPORT_FORMATS: Record<ExportFormat, FormatInfo> = {
  'mp4-h264': {
    id: 'mp4-h264',
    label: 'MP4 · H.264',
    ext: 'mp4',
    kind: 'video',
    codec: 'h264',
    audio: 'aac',
    efficiency: 1,
    hint: 'Plays everywhere. The right choice for TikTok, Reels, Shorts and X.',
  },
  'mp4-h265': {
    id: 'mp4-h265',
    label: 'MP4 · H.265',
    ext: 'mp4',
    kind: 'video',
    codec: 'hevc',
    audio: 'aac',
    efficiency: 0.6,
    hint: 'The same quality in a smaller file. Some older devices and browsers can’t play it.',
  },
  'mov-h264': {
    id: 'mov-h264',
    label: 'MOV · H.264',
    ext: 'mov',
    kind: 'video',
    codec: 'h264',
    audio: 'aac',
    efficiency: 1,
    hint: 'A QuickTime file, for editing apps that prefer them.',
  },
  'webm-vp9': {
    id: 'webm-vp9',
    label: 'WebM · VP9',
    ext: 'webm',
    kind: 'video',
    codec: 'vp9',
    audio: 'opus',
    efficiency: 0.65,
    hint: 'An open format for websites.',
  },
  'webm-av1': {
    id: 'webm-av1',
    label: 'WebM · AV1',
    ext: 'webm',
    kind: 'video',
    codec: 'av1',
    audio: 'opus',
    efficiency: 0.5,
    hint: 'The smallest files. Slow to make without a recent graphics card.',
  },
  gif: {
    id: 'gif',
    label: 'GIF',
    ext: 'gif',
    kind: 'gif',
    codec: null,
    audio: null,
    efficiency: 1,
    hint: 'A silent loop. Keep it short and small: GIFs get big fast.',
  },
  mp3: { id: 'mp3', label: 'MP3', ext: 'mp3', kind: 'audio', codec: null, audio: 'mp3', efficiency: 1, hint: 'Sound only.' },
  wav: { id: 'wav', label: 'WAV', ext: 'wav', kind: 'audio', codec: null, audio: 'pcm', efficiency: 1, hint: 'Sound only, uncompressed.' },
  m4a: { id: 'm4a', label: 'M4A · AAC', ext: 'm4a', kind: 'audio', codec: null, audio: 'aac', efficiency: 1, hint: 'Sound only.' },
};

export const EXPORT_FORMAT_IDS = Object.keys(EXPORT_FORMATS) as ExportFormat[];

export type ResolutionChoice = '360' | '480' | '720' | '1080' | '1440' | '2160' | 'custom';
export type FpsChoice = 'match' | '10' | '12' | '15' | '20' | '24' | '25' | '30' | '50' | '60';
export type CoverChoice = 'none' | 'start' | 'middle' | 'playhead';

export interface ExportOptions {
  preset: PlatformPresetId;
  format: ExportFormat;
  resolution: ResolutionChoice;
  /** Output width when resolution is 'custom' (the height follows the short's frame). */
  customWidth: number;
  fps: FpsChoice;
  /** 0..4, "Smallest" → "Best". */
  quality: number;
  /** Aim for a file under this many MB (1 MB = 1024 × 1024 bytes) instead of a quality; null = off. */
  targetSizeMb: number | null;
  normalizeLoudness: boolean;
  /** Also save a PNG of one frame next to the video. */
  cover: CoverChoice;
  /** Use the graphics card's encoder when there is one. */
  hardware: boolean;
}

export type PlatformPresetId = 'tiktok' | 'reels' | 'shorts' | 'x' | 'square' | 'landscape' | 'custom';

export interface PlatformPreset {
  id: PlatformPresetId;
  label: string;
  /** The frame shape the platform expects, or null for any. */
  aspect: [number, number] | null;
  options: Pick<ExportOptions, 'format' | 'resolution' | 'fps' | 'quality'>;
  hint: string;
}

export const PLATFORM_PRESETS: PlatformPreset[] = [
  {
    id: 'tiktok',
    label: 'TikTok',
    aspect: [9, 16],
    options: { format: 'mp4-h264', resolution: '1080', fps: 'match', quality: 3 },
    hint: 'Vertical 9:16, 1080p, H.264.',
  },
  {
    id: 'reels',
    label: 'Reels',
    aspect: [9, 16],
    options: { format: 'mp4-h264', resolution: '1080', fps: 'match', quality: 3 },
    hint: 'Instagram Reels: vertical 9:16, 1080p, H.264.',
  },
  {
    id: 'shorts',
    label: 'Shorts',
    aspect: [9, 16],
    options: { format: 'mp4-h264', resolution: '1080', fps: 'match', quality: 3 },
    hint: 'YouTube Shorts: vertical 9:16, 1080p, H.264.',
  },
  {
    id: 'x',
    label: 'X',
    aspect: null,
    options: { format: 'mp4-h264', resolution: '1080', fps: 'match', quality: 2 },
    hint: 'Any shape, 1080p, H.264.',
  },
  {
    id: 'square',
    label: 'Square post',
    aspect: [1, 1],
    options: { format: 'mp4-h264', resolution: '1080', fps: 'match', quality: 3 },
    hint: 'Square 1:1 feed post, 1080p.',
  },
  {
    id: 'landscape',
    label: 'Landscape',
    aspect: [16, 9],
    options: { format: 'mp4-h264', resolution: '1080', fps: 'match', quality: 3 },
    hint: 'Widescreen 16:9, 1080p.',
  },
  { id: 'custom', label: 'Custom', aspect: null, options: { format: 'mp4-h264', resolution: '1080', fps: 'match', quality: 3 }, hint: '' },
];

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  preset: 'tiktok',
  format: 'mp4-h264',
  resolution: '1080',
  customWidth: 1080,
  fps: 'match',
  quality: 3,
  targetSizeMb: null,
  normalizeLoudness: true,
  cover: 'none',
  hardware: true,
};

export function platformPreset(id: string): PlatformPreset {
  return PLATFORM_PRESETS.find((p) => p.id === id) ?? PLATFORM_PRESETS[PLATFORM_PRESETS.length - 1]!;
}

/** True when the short's frame has the shape the preset expects (or the preset takes any shape). */
export function presetFitsCanvas(preset: PlatformPreset, canvas: { width: number; height: number }): boolean {
  if (!preset.aspect) return true;
  return Math.abs(canvas.width / canvas.height - preset.aspect[0] / preset.aspect[1]) < 0.01;
}

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

/** Output size: the frame's short side becomes the chosen resolution (or the width is set), keeping its shape. */
export function exportSize(
  canvas: { width: number; height: number },
  options: Pick<ExportOptions, 'resolution' | 'customWidth'>,
): { width: number; height: number } {
  const { width, height } = canvas;
  if (options.resolution === 'custom') {
    const w = Math.min(7680, Math.max(16, options.customWidth || width));
    return { width: even(w), height: even((w * height) / width) };
  }
  const scale = Number(options.resolution) / Math.min(width, height);
  return { width: even(width * scale), height: even(height * scale) };
}

export function exportFps(canvasFps: Rational, choice: FpsChoice): Rational {
  return choice === 'match' ? canvasFps : { num: Number(choice), den: 1 };
}

/** Quality slider steps (bits per pixel per frame for H.264), "Smallest" → "Best". */
export const QUALITY_BPP = [0.05, 0.08, 0.12, 0.17, 0.25] as const;
export const QUALITY_LABELS = ['Smallest', 'Small', 'Balanced', 'High', 'Best'] as const;

/** Highest video bitrate asked of any encoder. */
const MAX_VIDEO_BITRATE = 160_000_000;

export function videoBitrate(size: { width: number; height: number }, fps: Rational, quality: number, efficiency = 1): number {
  const bpp = QUALITY_BPP[Math.min(QUALITY_BPP.length - 1, Math.max(0, Math.round(quality)))]!;
  return Math.min(MAX_VIDEO_BITRATE, Math.round(size.width * size.height * (fps.num / fps.den) * bpp * efficiency));
}

/** A near-lossless H.264 bitrate for the intermediate file FFmpeg re-encodes. */
export function intermediateBitrate(size: { width: number; height: number }, fps: Rational): number {
  return Math.min(MAX_VIDEO_BITRATE, Math.round(size.width * size.height * (fps.num / fps.den) * 0.45));
}

const MP3_KBPS = [128, 160, 192, 256, 320] as const;

/** Audio bitrate in bits per second (WAV is uncompressed 48 kHz stereo). */
export function audioBitrate(format: ExportFormat, quality: number): number {
  const info = EXPORT_FORMATS[format];
  const q = Math.min(4, Math.max(0, Math.round(quality)));
  switch (info.audio) {
    case 'aac':
      return info.kind === 'audio' ? MP3_KBPS[q]! * 1000 : 192_000;
    case 'opus':
      return 160_000;
    case 'mp3':
      return MP3_KBPS[q]! * 1000;
    case 'pcm':
      return 48_000 * 2 * 16;
    default:
      return 0;
  }
}

export const MB = 1024 * 1024;

/** Expected file size in bytes, or null when it can't be told in advance (GIF). */
export function estimateBytes(
  options: Pick<ExportOptions, 'format' | 'quality' | 'targetSizeMb'>,
  size: { width: number; height: number },
  fps: Rational,
  seconds: number,
): number | null {
  const info = EXPORT_FORMATS[options.format];
  if (info.kind === 'gif') return null;
  if (options.targetSizeMb && info.kind === 'video') return options.targetSizeMb * MB * 0.97;
  const video = info.kind === 'video' ? videoBitrate(size, fps, options.quality, info.efficiency) : 0;
  return ((video + audioBitrate(options.format, options.quality)) * seconds) / 8;
}

/** Container and muxing overhead kept free when aiming for a file size. */
const SIZE_HEADROOM = 0.96;
const MIN_VIDEO_BITRATE = 150_000;

/** Bitrates that land a file under `targetMb`, or an error when the short is too long for it. */
export function targetBitrates(
  targetMb: number,
  seconds: number,
  format: ExportFormat,
): { video: number; audio: number } | { error: string } {
  const info = EXPORT_FORMATS[format];
  const total = (targetMb * MB * 8 * SIZE_HEADROOM) / Math.max(0.1, seconds);
  const preferred = info.audio ? audioBitrate(format, 3) : 0;
  const audio = info.audio ? Math.min(preferred, Math.max(64_000, Math.round(total * 0.12))) : 0;
  const video = Math.round(total - audio);
  if (video < MIN_VIDEO_BITRATE) {
    const needMb = Math.ceil(((MIN_VIDEO_BITRATE + audio) * seconds) / 8 / MB / SIZE_HEADROOM);
    return { error: `Too small for ${Math.round(seconds)} s of video: allow at least ${needMb} MB.` };
  }
  return { video: Math.min(MAX_VIDEO_BITRATE, video), audio };
}

/** GIF frame rates (above 20, players slow GIFs down and files grow). */
export const GIF_FPS: FpsChoice[] = ['10', '12', '15', '20'];
export const GIF_RESOLUTIONS: ResolutionChoice[] = ['360', '480', '720'];

/** Options adjusted to what the format supports (GIF: small and slow; audio: no picture settings). */
export function normalizeExportOptions(options: ExportOptions): ExportOptions {
  const info = EXPORT_FORMATS[options.format];
  if (info.kind === 'gif') {
    return {
      ...options,
      resolution: GIF_RESOLUTIONS.includes(options.resolution) ? options.resolution : '480',
      fps: GIF_FPS.includes(options.fps) ? options.fps : '15',
      targetSizeMb: null,
    };
  }
  if (info.kind === 'audio') return { ...options, targetSizeMb: null, cover: 'none' };
  const fps = GIF_FPS.includes(options.fps) ? 'match' : options.fps;
  const resolution = options.resolution === '360' || options.resolution === '480' ? '720' : options.resolution;
  return { ...options, fps, resolution };
}

export interface PatternValues {
  project: string;
  short: string;
  preset: string;
  width: number;
  height: number;
  /** 1-based position in the batch. */
  index: number;
  date: Date;
}

export const PATTERN_TOKENS = ['{project}', '{short}', '{date}', '{time}', '{preset}', '{width}', '{height}', '{index}'] as const;

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A Windows-safe file name (without extension) from a pattern such as "{project} - {short}". */
export function expandPattern(pattern: string, v: PatternValues): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const d = v.date;
  const values: Record<string, string> = {
    project: v.project,
    short: v.short,
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}-${pad(d.getMinutes())}`,
    preset: v.preset,
    width: String(v.width),
    height: String(v.height),
    index: pad(v.index),
  };
  const expanded = pattern.replace(/\{(\w+)\}/g, (all, key: string) => values[key.toLowerCase()] ?? all);
  return safeFileName(expanded);
}

/** Removes characters Windows doesn't allow in file names, trims and shortens. */
export function safeFileName(name: string): string {
  let s = name
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if (s.length > 150) s = s.slice(0, 150).trim();
  if (!s) s = 'export';
  if (RESERVED.test(s)) s = `_${s}`;
  return s;
}

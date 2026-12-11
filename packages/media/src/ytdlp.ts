/**
 * yt-dlp command lines and output parsing for link import (SPEC §6.1). Pure functions: main runs
 * the process (argument arrays, never a shell), these build the arguments and read the results.
 */

export type LinkSite = 'youtube' | 'twitch' | 'kick' | 'soundcloud' | 'vimeo' | 'bandcamp' | 'mixcloud' | 'file';
export type LinkQuality = 'best' | '1080' | '720' | 'audio';

const SITE_HOSTS: Array<[LinkSite, RegExp]> = [
  ['youtube', /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/],
  ['twitch', /^(?:www\.|m\.|clips\.)?twitch\.tv$/],
  ['kick', /^(?:www\.)?kick\.com$/],
  ['soundcloud', /^(?:www\.|m\.|on\.)?soundcloud\.com$/],
  ['vimeo', /^(?:www\.|player\.)?vimeo\.com$/],
  ['bandcamp', /^(?:[a-z0-9-]+\.)?bandcamp\.com$/],
  ['mixcloud', /^(?:www\.)?mixcloud\.com$/],
];

/** A link straight to a video or sound file, on any site. */
const MEDIA_FILE = /\.(?:mp3|m4a|aac|wav|ogg|opus|flac|mp4|m4v|webm|mov|mkv)$/i;

/** What the app says when a link is none of these. */
export const LINK_HELP =
  'Paste a link from YouTube, Twitch, Kick, SoundCloud, Vimeo, Bandcamp or Mixcloud, or straight to a video or sound file.';

/** The supported site a link points at, 'file' for a direct media file, or null for anything else. */
export function siteOf(link: string): LinkSite | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  return SITE_HOSTS.find(([, re]) => re.test(host))?.[0] ?? (MEDIA_FILE.test(url.pathname) ? 'file' : null);
}

export interface TimeRange {
  /** Seconds. */
  start: number;
  end: number;
}

export interface LinkChapter extends TimeRange {
  title: string;
}

/** YouTube "most replayed": how often each part is watched, 0..1. */
export interface HeatmapPoint extends TimeRange {
  value: number;
}

export interface LinkInfo {
  url: string;
  site: LinkSite;
  id: string;
  title: string;
  uploader: string | null;
  durationSec: number | null;
  isLive: boolean;
  thumbnail: string | null;
  /** Video heights on offer, highest first. */
  heights: number[];
  hasAudio: boolean;
  chapters: LinkChapter[];
  heatmap: HeatmapPoint[];
}

interface RawFormat {
  height?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** The parts of yt-dlp's info JSON the import dialog and the project keep. */
export function parseInfo(json: unknown, site: LinkSite): LinkInfo {
  const j = (json ?? {}) as Record<string, unknown>;
  if (j['_type'] === 'playlist') throw new Error('That link is a playlist or channel. Paste a link to one video.');
  const formats = Array.isArray(j['formats']) ? (j['formats'] as RawFormat[]) : [];
  const heights = [...new Set(formats.filter((f) => f.vcodec && f.vcodec !== 'none').map((f) => num(f.height)))]
    .filter((h): h is number => h !== null && h > 0)
    .sort((a, b) => b - a);
  // A link straight to a file often comes with no codec information at all.
  const hasAudio = site === 'file' || formats.some((f) => f.acodec && f.acodec !== 'none') || num(j['asr']) !== null;
  const ranges = <T>(v: unknown, extra: (o: Record<string, unknown>) => T | null): Array<TimeRange & T> =>
    Array.isArray(v)
      ? (v as Array<Record<string, unknown>>).flatMap((o) => {
          const start = num(o['start_time']);
          const end = num(o['end_time']);
          const e = extra(o);
          return start !== null && end !== null && end > start && e !== null ? [{ start, end, ...e }] : [];
        })
      : [];
  return {
    url: str(j['webpage_url']) ?? str(j['original_url']) ?? '',
    site,
    id: str(j['id']) ?? '',
    title: str(j['title']) ?? str(j['fulltitle']) ?? 'Untitled',
    uploader: str(j['uploader']) ?? str(j['channel']),
    durationSec: num(j['duration']),
    isLive: j['is_live'] === true || j['live_status'] === 'is_live' || j['live_status'] === 'is_upcoming',
    thumbnail: str(j['thumbnail']),
    heights,
    hasAudio,
    chapters: ranges(j['chapters'], (o) => ({ title: str(o['title']) ?? '' })),
    heatmap: ranges(j['heatmap'], (o) => {
      const value = num(o['value']);
      return value === null ? null : { value };
    }),
  };
}

/** Chapters or heatmap points of a section, re-timed so 0 is the section's start. */
export function clipRanges<T extends TimeRange>(list: T[], section: TimeRange | null): T[] {
  if (!section) return list;
  return list
    .filter((r) => r.end > section.start && r.start < section.end)
    .map((r) => ({ ...r, start: Math.max(0, r.start - section.start), end: Math.min(section.end, r.end) - section.start }));
}

const sectionStamp = (sec: number): string => {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = (ms % 60_000) / 1000;
  return `${h}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
};

export interface ToolPaths {
  ytdlp: string;
  deno: string;
  /** Folder holding ffmpeg.exe and ffprobe.exe. */
  ffmpegDir: string;
}

/** Options every run gets: no user config, Deno as the JavaScript runtime, our FFmpeg. */
function common(tools: ToolPaths): string[] {
  return [
    '--ignore-config',
    '--no-playlist',
    '--color',
    'never',
    '--js-runtimes',
    `deno:${tools.deno}`,
    '--ffmpeg-location',
    tools.ffmpegDir,
  ];
}

/** Writes the info JSON to `<outBase>.info.json` without downloading (UTF-8 on disk, whatever the console's code page). */
export function linkProbeArgs(url: string, tools: ToolPaths, outBase: string): string[] {
  return [...common(tools), '--skip-download', '--write-info-json', '--no-write-comments', '-o', `${outBase}.%(ext)s`, '--', url];
}

/** yt-dlp format sort: highest resolution up to the limit, preferring H.264 + AAC (they import without conversion). */
export function formatOptions(quality: LinkQuality): string[] {
  if (quality === 'audio') return ['-f', 'ba/b', '-x', '--audio-format', 'm4a'];
  const limit = quality === 'best' ? '' : `:${quality}`;
  return ['-f', 'bv*+ba/b', '-S', `res${limit},vcodec:h264,acodec:aac`, '--merge-output-format', 'mp4/mkv'];
}

export interface DownloadRequest {
  url: string;
  quality: LinkQuality;
  section: TimeRange | null;
  /** Folder to save into. */
  folder: string;
  /** File the final path is written to (UTF-8). */
  pathFile: string;
}

/** yt-dlp output template: "<title> [<id>]" plus the section, Windows-safe and not too long. */
export function outputTemplate(section: TimeRange | null): string {
  const part = section ? ` (${fileClock(section.start)}-${fileClock(section.end)})` : '';
  return `%(title).80B [%(id)s]${part}.%(ext)s`;
}

/** 3720 → "1h02m00s", 80 → "1m20s" (file names can't hold ":"). */
export function fileClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}m${r}s` : `${m}m${r}s`;
}

export function linkDownloadArgs(req: DownloadRequest, tools: ToolPaths): string[] {
  return [
    ...common(tools),
    ...formatOptions(req.quality),
    ...(req.section ? ['--download-sections', `*${sectionStamp(req.section.start)}-${sectionStamp(req.section.end)}`] : []),
    '--paths',
    req.folder,
    '-o',
    outputTemplate(req.section),
    '--windows-filenames',
    '--no-mtime',
    '--newline',
    '--progress',
    '--progress-template',
    `download:${PROGRESS_TAG} %(progress.status)s %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s`,
    '--print-to-file',
    'after_move:filepath',
    req.pathFile,
    '--',
    req.url,
  ];
}

const PROGRESS_TAG = '[clipper]';

export type ProgressLine =
  | { kind: 'bytes'; downloaded: number; total: number | null; speed: number | null; eta: number | null; finished: boolean }
  /** FFmpeg's position while it downloads a section. */
  | { kind: 'time'; seconds: number }
  | { kind: 'stage'; text: string };

/** One line of yt-dlp output → progress, or null for lines that carry none. */
export function parseProgressLine(line: string): ProgressLine | null {
  const l = line.trim();
  if (l.startsWith(PROGRESS_TAG)) {
    const [status, downloaded, total, estimate, speed, eta] = l.slice(PROGRESS_TAG.length).trim().split(/\s+/);
    const n = (v: string | undefined): number | null => (v && v !== 'NA' && v !== 'None' && Number.isFinite(Number(v)) ? Number(v) : null);
    return {
      kind: 'bytes',
      downloaded: n(downloaded) ?? 0,
      total: n(total) ?? n(estimate),
      speed: n(speed),
      eta: n(eta),
      finished: status === 'finished',
    };
  }
  const time = /\btime=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(l);
  if (time) return { kind: 'time', seconds: Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) };
  if (/^\[(?:Merger|ExtractAudio|FixupM3u8|FixupM4a|VideoConvertor|VideoRemuxer)\]/.test(l)) return { kind: 'stage', text: 'Finishing…' };
  return null;
}

/** A short, plain reason from yt-dlp's stderr ("ERROR: …" lines), for the queue's error message. */
export function errorSummary(stderr: string): string {
  const lines = stderr.split(/\r?\n/).map((l) => l.trim());
  const err = lines.filter((l) => l.startsWith('ERROR:')).pop();
  const text = (err ?? lines.filter(Boolean).pop() ?? 'yt-dlp failed').replace(/^ERROR:\s*/, '').replace(/^\[[\w:]+\]\s*[\w-]+:\s*/, '');
  if (/sign in to confirm|not a bot/i.test(text))
    return 'YouTube asked to confirm you are not a bot. Try again later, or update the link tools in Settings.';
  if (/private video|members-only|this video is private/i.test(text)) return 'This video is private or for members only.';
  if (/video unavailable|has been removed|does not exist/i.test(text)) return 'This video is unavailable.';
  if (/requested format is not available/i.test(text)) return 'That quality is not available for this video. Try another one.';
  if (/unable to download webpage|getaddrinfo|timed out|network/i.test(text))
    return 'Network problem: check your internet connection and try again.';
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

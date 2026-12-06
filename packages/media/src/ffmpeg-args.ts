import type { IngestPlan } from './classify';
import type { MediaProbe } from './probe';

/**
 * Argument builders for ffmpeg/ffprobe. Everything is an argument array passed straight to
 * spawn() without a shell, so file names and URLs can never be interpreted as commands.
 */

const PROGRESS = ['-progress', 'pipe:1', '-nostats'];

export function probeArgs(input: string): string[] {
  return ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', input];
}

/** Reads the first ~600 video packet timestamps, enough to detect variable frame rate. */
export function packetTimingArgs(input: string, packetCount = 600): string[] {
  return [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-read_intervals',
    `%+#${packetCount}`,
    '-show_entries',
    'packet=pts_time,dts_time,flags',
    '-of',
    'csv=p=0',
    input,
  ];
}

/** Lossless copy into MP4. Audio is copied when MP4 can hold it, otherwise converted to AAC. */
export function remuxArgs(input: string, output: string, plan: IngestPlan, probe: MediaProbe): string[] {
  const args = ['-hide_banner', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'copy'];
  if (probe.video?.codec === 'hevc') args.push('-tag:v', 'hvc1');
  args.push(...audioArgs(plan));
  args.push('-movflags', '+faststart', ...PROGRESS, output);
  return args;
}

/**
 * Visually lossless H.264 "optimized media" for codecs the editor can't decode. Short GOP (1 s)
 * keeps scrubbing fast. Variable-frame-rate sources are conformed to a constant rate.
 */
export function optimizeArgs(input: string, output: string, plan: IngestPlan, probe: MediaProbe): string[] {
  if (plan.kind === 'audio') {
    return ['-hide_banner', '-y', '-i', input, '-map', '0:a:0', '-vn', '-c:a', 'flac', ...PROGRESS, output];
  }
  const fps = plan.conformFps ?? probe.video?.avgFps ?? { num: 30, den: 1 };
  const gop = Math.max(1, Math.round(fps.num / fps.den));
  const args = ['-hide_banner', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0?'];
  if (plan.conformFps) {
    args.push('-fps_mode', 'cfr', '-r', `${plan.conformFps.num}/${plan.conformFps.den}`);
  }
  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '17',
    '-pix_fmt',
    'yuv420p',
    '-g',
    String(gop),
    '-keyint_min',
    String(gop),
    '-sc_threshold',
    '0',
  );
  args.push(...audioArgs({ ...plan, audio: plan.audio === 'none' ? 'none' : 'transcode' }));
  args.push('-movflags', '+faststart', ...PROGRESS, output);
  return args;
}

/** Light 720p preview copy (shorter side 720 px). */
export function proxyArgs(input: string, output: string): string[] {
  return [
    '-hide_banner',
    '-y',
    '-i',
    input,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-vf',
    "scale=w='if(gt(iw,ih),-2,720)':h='if(gt(iw,ih),720,-2)'",
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-g',
    '15',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    ...PROGRESS,
    output,
  ];
}

/** Decodes the first audio stream to mono 32-bit float PCM at `sampleRate`, written to stdout. */
export function audioPcmArgs(input: string, sampleRate = 8000): string[] {
  return ['-v', 'error', '-i', input, '-map', '0:a:0', '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', 'pipe:1'];
}

function audioArgs(plan: Pick<IngestPlan, 'audio'>): string[] {
  switch (plan.audio) {
    case 'copy':
      return ['-c:a', 'copy'];
    case 'transcode':
      return ['-c:a', 'aac', '-b:a', '320k', '-ar', '48000'];
    default:
      return ['-an'];
  }
}

export interface FilmstripLayout {
  intervalSec: number;
  count: number;
  cols: number;
  rows: number;
  thumbWidth: number;
  thumbHeight: number;
}

/** One thumbnail every ~duration/400 s (at least 1 s), tiled 20 wide into a single JPEG sprite. */
export function filmstripLayout(durationSec: number): FilmstripLayout {
  const intervalSec = Math.max(1, durationSec / 400);
  const count = Math.max(1, Math.floor(durationSec / intervalSec));
  const cols = Math.min(20, count);
  return { intervalSec, count, cols, rows: Math.ceil(count / cols), thumbWidth: 160, thumbHeight: 90 };
}

/** Filmstrip sprite. Long files decode keyframes only, which is many times faster. */
export function filmstripArgs(input: string, output: string, layout: FilmstripLayout, durationSec: number): string[] {
  const { thumbWidth: w, thumbHeight: h } = layout;
  const vf = [
    `fps=1/${layout.intervalSec.toFixed(4)}`,
    `scale=${w}:${h}:force_original_aspect_ratio=decrease`,
    `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`,
    `tile=${layout.cols}x${layout.rows}`,
  ].join(',');
  return [
    '-hide_banner',
    '-v',
    'error',
    '-y',
    ...(durationSec > 120 ? ['-skip_frame', 'nokey'] : []),
    '-i',
    input,
    '-an',
    '-sn',
    '-vf',
    vf,
    '-frames:v',
    '1',
    '-update',
    '1',
    '-q:v',
    '5',
    output,
  ];
}

import type { Rational } from '@clipper/core';
import type { MediaProbe } from './probe';
import type { FrameTimingStats } from './timing';
import { pickConformFps } from './timing';

/**
 * Decides how a file must be prepared so the in-app decoder (Mediabunny + WebCodecs) can play it.
 * See docs/SPEC.md §6.1. Export always reads the best full-quality version.
 */

export type IngestAction =
  /** Play the original file directly. */
  | 'use-original'
  /** Copy streams into a container the decoder reads (no quality loss, seconds). */
  | 'remux'
  /** Re-encode to visually lossless H.264/AAC ("optimized media"). */
  | 'optimize';

export interface IngestPlan {
  kind: 'video' | 'audio' | 'image' | 'unsupported';
  action: IngestAction;
  /** What happens to the audio stream when the action is remux/optimize. */
  audio: 'none' | 'copy' | 'transcode';
  /** For VFR sources: the constant frame rate to conform to. */
  conformFps: Rational | null;
  /** HEVC plays natively only where the GPU decodes it; the renderer must confirm with canDecode(). */
  needsDecodeCheck: boolean;
  /** A lighter preview copy helps smooth playback (sources above 1080p or above 60 fps). */
  proxyRecommended: boolean;
  /** Human-readable reasons, shown in the UI and logs. */
  reasons: string[];
}

/** Containers Mediabunny can read (by ffprobe format_name). */
const READABLE_VIDEO_CONTAINERS = ['mov,mp4,m4a,3gp,3g2,mj2', 'matroska,webm'];
const READABLE_AUDIO_CONTAINERS = ['mp3', 'wav', 'flac', 'ogg', 'aac', 'mov,mp4,m4a,3gp,3g2,mj2', 'matroska,webm'];

/** Video codecs WebCodecs decodes in Chromium on Windows (HEVC only with hardware support). */
const NATIVE_VIDEO_CODECS = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1']);
/** Audio codecs Mediabunny/WebCodecs decode in Chromium. */
const NATIVE_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le', 'pcm_u8']);

export function classifyMedia(probe: MediaProbe, timing: FrameTimingStats | null, fileExtension = ''): IngestPlan {
  const reasons: string[] = [];
  const ext = fileExtension.toLowerCase().replace(/^\./, '');

  if (probe.isStillImage) {
    return plan('image', 'use-original', 'none', reasons, { reasons: ['Still image'] });
  }

  const v = probe.video;
  const a = probe.audio;
  const audioNative = a ? NATIVE_AUDIO_CODECS.has(a.codec) : true;

  if (!v && !a) {
    return plan('unsupported', 'use-original', 'none', reasons, { reasons: ['No audio or video streams found'] });
  }

  // ---------- Audio-only ----------
  if (!v) {
    const containerOk = READABLE_AUDIO_CONTAINERS.includes(probe.formatName);
    if (containerOk && audioNative) {
      return plan('audio', 'use-original', 'none', reasons, {});
    }
    reasons.push(
      !audioNative ? `Audio codec "${a!.codec}" isn't playable in the editor` : `Container "${probe.formatName}" isn't readable`,
    );
    return plan('audio', 'optimize', 'transcode', reasons, {});
  }

  // ---------- Video ----------
  const containerOk = READABLE_VIDEO_CONTAINERS.includes(probe.formatName) && !['m2ts', 'mts'].includes(ext);
  const codecOk = NATIVE_VIDEO_CODECS.has(v.codec);
  let action: IngestAction = 'use-original';
  let needsDecodeCheck = false;
  let conformFps: Rational | null = null;

  if (!codecOk) {
    action = 'optimize';
    reasons.push(`Video codec "${v.codec}" isn't playable in the editor`);
  } else if (v.codec === 'h264' && (v.bitDepth > 8 || isNon420(v.pixFmt))) {
    // Hardware H.264 decoders generally support only 8-bit 4:2:0.
    action = 'optimize';
    reasons.push(`H.264 ${v.bitDepth}-bit ${v.pixFmt ?? ''} isn't hardware-decodable`.trim());
  } else if (v.codec === 'hevc') {
    needsDecodeCheck = true;
    reasons.push('HEVC plays only if the GPU can decode it');
  }

  if (timing?.isVariable) {
    action = 'optimize';
    // Use the most common frame interval (not the average) so a 60/30 fps mix keeps 60 fps motion.
    conformFps = pickConformFps(timing.medianIntervalSec > 0 ? 1 / timing.medianIntervalSec : timing.estimatedFps);
    reasons.push(
      `Variable frame rate (${Math.round(timing.irregularFraction * 100)}% irregular frames); conforming to ${conformFps.num} fps`,
    );
  }

  if (action === 'use-original' && (!containerOk || !audioNative)) {
    action = 'remux';
    if (!containerOk) reasons.push(`Container "${probe.formatName}" isn't readable; copying streams into MP4`);
  }

  let audio: IngestPlan['audio'] = 'none';
  if (a && action !== 'use-original') {
    audio = audioNative && action === 'remux' && isMp4FriendlyAudio(a.codec) ? 'copy' : 'transcode';
    if (!audioNative) reasons.push(`Audio codec "${a.codec}" converted to AAC`);
  }

  const fps = v.avgFps ? v.avgFps.num / v.avgFps.den : 0;
  const proxyRecommended = v.width * v.height > 1920 * 1080 * 1.1 || fps > 61;

  return plan('video', action, audio, reasons, { needsDecodeCheck, conformFps, proxyRecommended });
}

function plan(
  kind: IngestPlan['kind'],
  action: IngestAction,
  audio: IngestPlan['audio'],
  reasons: string[],
  extra: Partial<IngestPlan>,
): IngestPlan {
  return {
    kind,
    action,
    audio,
    conformFps: null,
    needsDecodeCheck: false,
    proxyRecommended: false,
    reasons,
    ...extra,
  };
}

function isNon420(pixFmt: string | null): boolean {
  if (!pixFmt) return false;
  return /^(yuv|yuvj)4(22|44)/.test(pixFmt);
}

function isMp4FriendlyAudio(codec: string): boolean {
  return codec === 'aac' || codec === 'mp3' || codec === 'opus' || codec === 'flac';
}

import { shortDuration, visualsAt, type Short } from '@clipper/core';
import { AudioScheduler, FrameStream, MediaPool } from '@clipper/playback';
import { BufferTarget, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output } from 'mediabunny';
import { loadFontsFor } from '../fonts';
import { AudioPlanner } from './audio-plan';
import { ShortRenderer, type FrameSource } from './short-renderer';
import type { MediaResolver } from './timeline-player';

export const EXPORT_SAMPLE_RATE = 48000;

/** Quality steps (bits per pixel per frame), "Smaller file" → "Best". */
export const QUALITY_STEPS = [0.05, 0.08, 0.12, 0.17, 0.25] as const;

export interface ExportSettings {
  width: number;
  height: number;
  /** Frames per second (the short's rate). */
  fps: { num: number; den: number };
  /** Index into QUALITY_STEPS. */
  quality: number;
}

export interface ExportProgress {
  phase: 'audio' | 'video' | 'finishing';
  fraction: number;
}

export interface ExportedShort {
  /** MP4. Video-only when `audioWav` is set (main muxes it with FFmpeg). */
  data: ArrayBuffer;
  audioWav: ArrayBuffer | null;
  frames: number;
  seconds: number;
  elapsedMs: number;
  hardwareEncoder: boolean;
  /** 'ffmpeg': the mix is in `audioWav` for main to encode (FFmpeg AAC). */
  audio: 'ffmpeg' | 'none';
}

export function videoBitrate(s: Pick<ExportSettings, 'width' | 'height' | 'fps' | 'quality'>): number {
  const bpp = QUALITY_STEPS[Math.min(QUALITY_STEPS.length - 1, Math.max(0, s.quality))]!;
  return Math.round(s.width * s.height * (s.fps.num / s.fps.den) * bpp);
}

export const AUDIO_BITRATE = 192_000;

/**
 * Renders a short to MP4 (H.264 + AAC): every frame through the same renderer as the preview, at
 * exact frame times, from the full-quality media (never the seek-friendly preview copies). Audio
 * is mixed offline by the same scheduler as playback, so the export sounds like the preview, and
 * handed to main as WAV: FFmpeg encodes the AAC. (Chromium's WebCodecs AAC encoder drops the
 * first ~8 ms of sound and doesn't signal encoder delay; FFmpeg's is sample-accurate.)
 */
export async function exportShort(
  short: Short,
  resolve: MediaResolver,
  settings: ExportSettings,
  options: { onProgress?: (p: ExportProgress) => void; signal?: AbortSignal } = {},
): Promise<ExportedShort> {
  const started = performance.now();
  const durationMicros = shortDuration(short);
  if (durationMicros <= 0) throw new Error('This short is empty.');
  const seconds = durationMicros / 1e6;
  const fpsValue = settings.fps.num / settings.fps.den;
  const totalFrames = Math.max(1, Math.round(seconds * fpsValue));
  const pool = new MediaPool();
  const checkAbort = (): void => {
    if (options.signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
  };

  try {
    await loadFontsFor(short);
    // ---- audio mix
    options.onProgress?.({ phase: 'audio', fraction: 0 });
    const mix = await mixAudio(short, resolve, pool, seconds);
    checkAbort();

    // ---- encoders
    const { width, height } = settings;
    const bitrate = videoBitrate(settings);
    const hardwareEncoder = await canEncodeVideo('avc', { width, height, bitrate, hardwareAcceleration: 'prefer-hardware' });
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const canvas = new OffscreenCanvas(width, height);
    const renderer = new ShortRenderer(canvas, { preserveDrawingBuffer: true });
    const video = new CanvasSource(canvas, {
      codec: 'avc',
      bitrate,
      keyFrameInterval: 2,
      hardwareAcceleration: hardwareEncoder ? 'prefer-hardware' : 'no-preference',
    });
    output.addVideoTrack(video, { frameRate: fpsValue });

    await output.start();

    // ---- video frames
    const streams = new Map<string, FrameStream>();
    const images = new Map<string, ImageBitmap>();
    try {
      for (let i = 0; i < totalFrames; i++) {
        checkAbort();
        const t = Math.round((i * 1e6 * settings.fps.den) / settings.fps.num);
        const visuals = visualsAt(short, t, {
          mediaDuration: (id) => resolve(id)?.durationMicros ?? Infinity,
          frame: Math.round((1e6 * settings.fps.den) / settings.fps.num),
        });
        const frames = new Map<string, FrameSource>();
        const live = new Set<string>();
        for (const v of visuals) {
          for (const l of [v.layer, v.next]) {
            if (!l || l.item.type !== 'video') continue;
            live.add(l.item.id);
            const frame = await frameFor(l.item.id, l.item.mediaId, l.sourceTime / 1e6);
            if (frame) frames.set(l.item.id, frame);
          }
        }
        // Clips that ended free their decoders.
        for (const [id, s] of streams) {
          if (!live.has(id)) {
            s.dispose();
            streams.delete(id);
          }
        }
        renderer.render(short, visuals, (id) => frames.get(id) ?? null);
        await video.add(t / 1e6, 1 / fpsValue);
        if (i % 5 === 0) options.onProgress?.({ phase: 'video', fraction: i / totalFrames });
      }
      options.onProgress?.({ phase: 'finishing', fraction: 1 });
      await output.finalize();
    } finally {
      for (const s of streams.values()) s.dispose();
      renderer.dispose(true);
    }

    const data = output.target.buffer;
    if (!data) throw new Error('Export produced no data.');
    return {
      data,
      audioWav: mix ? encodeWav(mix) : null,
      frames: totalFrames,
      seconds,
      elapsedMs: Math.round(performance.now() - started),
      hardwareEncoder,
      audio: mix ? 'ffmpeg' : 'none',
    };

    async function frameFor(itemId: string, mediaId: string, sourceSec: number): Promise<FrameSource | null> {
      const media = resolve(mediaId);
      if (!media?.videoUrl) return null;
      if (media.kind === 'image') {
        let bmp = images.get(media.videoUrl);
        if (!bmp) {
          bmp = await pool.image(media.videoUrl);
          images.set(media.videoUrl, bmp);
        }
        return bmp;
      }
      let stream = streams.get(itemId);
      if (!stream) {
        const opened = await pool.get(media.videoUrl);
        if (!opened.video || !opened.canDecodeVideo) throw new Error(`Can't decode the video in ${opened.url}`);
        stream = new FrameStream(opened.video, 12);
        stream.seek(sourceSec);
        streams.set(itemId, stream);
      }
      return stream.frameAtAsync(sourceSec);
    }
  } finally {
    pool.dispose();
  }
}

/** Mixes every audible clip into one stereo buffer, or null when the short is silent. */
export async function mixAudio(short: Short, resolve: MediaResolver, pool: MediaPool, seconds: number): Promise<AudioBuffer | null> {
  const planner = new AudioPlanner();
  await planner.loadLevels(short, resolve);
  const clips = planner.clips(short, resolve, 0, shortDuration(short));
  if (!clips.length) return null;
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(seconds * EXPORT_SAMPLE_RATE)), EXPORT_SAMPLE_RATE);
  const scheduler = new AudioScheduler(ctx, ctx.destination, async (url) => (await pool.get(url)).audio);
  let failure: unknown = null;
  scheduler.onError = (_clip, err) => (failure = err);
  scheduler.start({ ctx: 0, timeline: 0 });
  await scheduler.scheduleAll(clips, seconds + 1);
  if (failure) throw failure instanceof Error ? failure : new Error(String(failure));
  return ctx.startRendering();
}

/** 16-bit PCM WAV, for the FFmpeg audio fallback. */
export function encodeWav(buffer: AudioBuffer): ArrayBuffer {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const bytes = frames * channels * 2;
  const out = new ArrayBuffer(44 + bytes);
  const view = new DataView(out);
  const text = (offset: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, data[c]![i]!));
      view.setInt16(offset, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      offset += 2;
    }
  }
  return out;
}

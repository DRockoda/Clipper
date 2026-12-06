/**
 * The hidden export window (SPEC §8.2): renders queued exports with the same compositor and audio
 * engine as the preview, frame by frame, and hands the H.264 picture, the mix (WAV) and the cover
 * PNG to main, which finishes the file with FFmpeg. Runs while the editor stays responsive.
 */
import { MediaPool } from '@clipper/playback';
import type { ExportMediaRef, ExportWork } from '../../shared/ipc';
import { initContent } from './state/content';
import { encodeWav, exportShort, mixAudio, renderStill } from './engine/short-exporter';
import type { MediaResolver, ResolvedMedia } from './engine/timeline-player';
import { shortDuration } from '@clipper/core';

const worker = window.clipper.exportWorker;
let current: { id: string; abort: AbortController } | null = null;

function resolverFor(media: Record<string, ExportMediaRef>): MediaResolver {
  const table = new Map<string, ResolvedMedia>();
  for (const [id, m] of Object.entries(media)) {
    table.set(id, {
      kind: m.kind,
      videoUrl: m.videoUrl,
      audioUrl: m.audioUrl,
      durationMicros: m.durationMicros ?? Infinity,
      peaks: m.peaks,
      denoised: m.denoised,
    });
  }
  return (id) => table.get(id) ?? null;
}

async function run(work: ExportWork): Promise<void> {
  const abort = new AbortController();
  current = { id: work.id, abort };
  const resolve = resolverFor(work.media);
  try {
    const cover = work.cover ? await renderStill(work.short, resolve, work.cover, work.cover.micros) : null;
    let video: ArrayBuffer | null = null;
    let audioWav: ArrayBuffer | null = null;
    let hardwareEncoder = false;
    let timing: string | null = null;
    if (work.video) {
      const out = await exportShort(work.short, resolve, work.video, {
        audio: work.audio,
        signal: abort.signal,
        onProgress: (p) => void worker.progress(work.id, p),
      });
      video = out.data;
      audioWav = out.audioWav;
      hardwareEncoder = out.hardwareEncoder;
      timing = `${out.frames} frames: ${out.timing}`;
    } else if (work.audio) {
      void worker.progress(work.id, { phase: 'audio', fraction: 0 });
      const pool = new MediaPool();
      try {
        const mix = await mixAudio(work.short, resolve, pool, shortDuration(work.short) / 1e6);
        audioWav = mix ? encodeWav(mix) : null;
      } finally {
        pool.dispose();
      }
    }
    if (abort.signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    await worker.done(work.id, { video, audioWav, cover, hardwareEncoder, timing });
  } catch (err) {
    const cancelled = abort.signal.aborted || (err instanceof DOMException && err.name === 'AbortError');
    await worker.fail(work.id, cancelled ? 'cancelled' : err instanceof Error ? err.message : String(err));
  } finally {
    if (current?.id === work.id) current = null;
  }
}

worker.onJob((work) => void run(work));
worker.onCancel((id) => {
  if (current?.id === id) current.abort.abort();
});
// Pack looks must be registered before the first frame renders.
void initContent().then(() => worker.ready());

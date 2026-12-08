import { cropToRange, DEFAULT_EXPORT_OPTIONS, shortDuration, type ExportOptions, type Short } from '@clipper/core';
import { create } from 'zustand';
import type { ExportJob, ExportMediaRef, ExportRequest } from '../../../shared/ipc';
import { resolveMedia } from '../engine/source-short';
import { useEditor } from './editor';
import { shortTime } from './playback';

interface ExportsState {
  jobs: ExportJob[];
  /** The queue panel is folded to one line. */
  collapsed: boolean;
}

/** The export queue, mirrored from main. */
export const useExports = create<ExportsState>(() => ({ jobs: [], collapsed: false }));

const isActive = (j: ExportJob): boolean => j.state === 'queued' || j.state === 'rendering' || j.state === 'finishing';
let foldTimer: ReturnType<typeof setTimeout> | null = null;

export function initExports(): void {
  void window.clipper.exports.list().then((jobs) => useExports.setState({ jobs }));
  window.clipper.exports.onJobs((jobs) => {
    const before = useExports.getState().jobs;
    // A new batch unfolds the panel; once everything has finished it folds away after a moment.
    const added = jobs.some((j) => !before.some((b) => b.id === j.id));
    useExports.setState(added ? { jobs, collapsed: false } : { jobs });
    if (foldTimer) clearTimeout(foldTimer);
    foldTimer = null;
    if (before.some(isActive) && !jobs.some(isActive) && !jobs.some((j) => j.state === 'error')) {
      foldTimer = setTimeout(() => useExports.setState({ collapsed: true }), 6000);
    }
  });
}

const OPTIONS_KEY = 'clipper.exportOptions';

/** The options used last time (kept on this PC). */
export function savedExportOptions(): ExportOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? 'null') as Partial<ExportOptions> | null;
    return { ...DEFAULT_EXPORT_OPTIONS, ...(raw ?? {}) };
  } catch {
    return DEFAULT_EXPORT_OPTIONS;
  }
}

export function saveExportOptions(options: ExportOptions): void {
  localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
}

/** Media ids a short uses. */
export function shortMediaIds(short: Short): string[] {
  return [...new Set(short.tracks.flatMap((t) => t.items.flatMap((i) => (i.type === 'text' ? [] : [i.mediaId]))))];
}

/** Where the cover frame is, in microseconds, or null. */
function coverTime(short: Short, choice: ExportOptions['cover']): number | null {
  const duration = shortDuration(short);
  switch (choice) {
    case 'start':
      return 0;
    case 'middle':
      return Math.round(duration / 2);
    case 'playhead':
      return Math.min(duration, Math.max(0, shortTime(short.id)));
    default:
      return null;
  }
}

/** Queues the given shorts with these options. */
export async function exportShorts(
  shortIds: string[],
  options: ExportOptions,
  region: 'whole' | 'selection' = 'whole',
): Promise<ExportJob[]> {
  const s = useEditor.getState();
  const project = s.doc?.project;
  if (!project) return [];
  const requests: ExportRequest[] = [];
  shortIds.forEach((id) => {
    const whole = project.shorts.find((x) => x.id === id);
    if (!whole) return;
    // Only the part between the anchors, when asked for; the short itself is not changed.
    const short = region === 'selection' ? cropToRange(whole) : whole;
    const media: Record<string, ExportMediaRef> = {};
    for (const mediaId of shortMediaIds(short)) {
      const r = resolveMedia(s.media[mediaId], false);
      if (!r) continue;
      media[mediaId] = {
        kind: r.kind,
        videoUrl: r.videoUrl,
        audioUrl: r.audioUrl,
        durationMicros: Number.isFinite(r.durationMicros) ? r.durationMicros : null,
        peaks: r.peaks,
        denoised: r.denoised ?? {},
      };
    }
    requests.push({
      short,
      media,
      projectName: project.name,
      index: requests.length + 1,
      options,
      coverMicros: coverTime(short, options.cover),
    });
  });
  if (!requests.length) return [];
  saveExportOptions(options);
  return window.clipper.exports.enqueue(requests);
}

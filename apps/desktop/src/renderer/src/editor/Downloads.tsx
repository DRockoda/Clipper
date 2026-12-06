import type { MediaAsset } from '@clipper/core';
import { formatClock } from '@clipper/core';
import { cn, IconButton, ProgressBar } from '@clipper/ui';
import { FolderOpen, Pause, Play, Plus, RotateCcw, X } from 'lucide-react';
import { useMemo } from 'react';
import type { LinkAction, LinkJob } from '../../../shared/ipc';
import { importDownloaded, useEditor } from '../state/editor';
import { useServices } from '../state/services';

const NO_MEDIA: MediaAsset[] = [];

/** Link downloads to show in the media panel: all but finished ones already in the open project. */
export function useVisibleDownloads(): LinkJob[] {
  const jobs = useServices((s) => s.links);
  const media = useEditor((s) => s.doc?.project.media ?? NO_MEDIA);
  return useMemo(() => {
    const inProject = new Set(media.flatMap((m) => (m.origin.type === 'url' && m.origin.path ? [m.origin.path] : [])));
    return jobs.filter((j) => !(j.state === 'done' && j.path && inProject.has(j.path)));
  }, [jobs, media]);
}

const control = (job: LinkJob, action: LinkAction) => (e: React.MouseEvent) => {
  e.stopPropagation();
  void window.clipper.links.control(job.id, action);
};

export function DownloadRow({ job }: { job: LinkJob }) {
  const hasDoc = useEditor((s) => !!s.doc);
  const active = job.state === 'downloading' || job.state === 'queued';
  const showBar = job.state === 'downloading' || (job.state === 'paused' && job.fraction !== null);

  return (
    <li className="rounded-md border border-border bg-surface-2 p-1.5">
      <div className="flex items-center gap-2">
        <div className="relative h-9 w-16 shrink-0 overflow-hidden rounded bg-black">
          {job.thumbnail && <img src={job.thumbnail} alt="" className="size-full object-cover" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1 truncate text-xs font-medium" title={job.title}>
              {job.title}
            </div>
            <div className="-my-1 flex shrink-0 items-center">
              {job.state === 'done' && job.path && (
                <>
                  {hasDoc && (
                    <IconButton label="Add to project" size="sm" onClick={() => void importDownloaded(job)}>
                      <Plus size={14} />
                    </IconButton>
                  )}
                  <IconButton label="Show in folder" size="sm" onClick={() => void window.clipper.app.revealPath(job.path!)}>
                    <FolderOpen size={13} />
                  </IconButton>
                </>
              )}
              {active && (
                <IconButton label="Pause" size="sm" onClick={control(job, 'pause')}>
                  <Pause size={13} />
                </IconButton>
              )}
              {job.state === 'paused' && (
                <IconButton label="Resume" size="sm" onClick={control(job, 'resume')}>
                  <Play size={13} />
                </IconButton>
              )}
              {(job.state === 'error' || job.state === 'cancelled') && (
                <IconButton label="Try again" size="sm" onClick={control(job, 'retry')}>
                  <RotateCcw size={13} />
                </IconButton>
              )}
              {active || job.state === 'paused' ? (
                <IconButton label="Cancel download" size="sm" onClick={control(job, 'cancel')}>
                  <X size={13} />
                </IconButton>
              ) : (
                <IconButton label="Remove from list (keeps the file)" size="sm" onClick={control(job, 'remove')}>
                  <X size={13} />
                </IconButton>
              )}
            </div>
          </div>
          <div
            className={cn('line-clamp-2 text-[11px]', job.state === 'error' ? 'text-danger' : 'text-subtle')}
            title={job.error ?? statusText(job, hasDoc)}
          >
            {statusText(job, hasDoc)}
          </div>
        </div>
      </div>
      {showBar && <ProgressBar className="mt-1.5" value={job.fraction ?? -1} label={`Downloading ${job.title}`} />}
    </li>
  );
}

function statusText(job: LinkJob, hasDoc: boolean): string {
  const part = job.section ? `${formatClock(job.section.start)}–${formatClock(job.section.end)} · ` : '';
  const pct = job.fraction !== null ? `${Math.round(job.fraction * 100)}%` : null;
  switch (job.state) {
    case 'queued':
      return `${part}Waiting`;
    case 'downloading': {
      const bits = [
        job.stage ?? 'Downloading…',
        pct,
        job.speedBps ? `${formatRate(job.speedBps)}` : null,
        job.etaSec ? `${formatClock(job.etaSec)} left` : null,
      ];
      return part + bits.filter(Boolean).join(' · ');
    }
    case 'paused':
      return `${part}Paused${pct ? ` at ${pct}` : ''}`;
    case 'done':
      return hasDoc ? `${part}Downloaded` : `${part}Downloaded. Open a project to add it`;
    case 'cancelled':
      return `${part}Cancelled`;
    case 'error':
      return job.error ?? 'Download failed';
  }
}

function formatRate(bps: number): string {
  if (bps < 1024 * 1024) return `${Math.round(bps / 1024)} KB/s`;
  return `${(bps / 1024 / 1024).toFixed(1)} MB/s`;
}

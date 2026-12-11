import { EXPORT_FORMATS, formatClock, MB } from '@clipper/core';
import { Badge, cn, IconButton, ProgressBar } from '@clipper/ui';
import { CheckCircle2, ChevronDown, ChevronUp, FolderOpen, X, XCircle } from 'lucide-react';
import type { ExportJob } from '../../../shared/ipc';
import { useExports } from '../state/exports';

const active = (j: ExportJob): boolean => j.state === 'queued' || j.state === 'rendering' || j.state === 'finishing';

/** Overall progress of the queue: finished jobs count whole, the running one by its fraction. */
export function queueSummary(jobs: ExportJob[]): { running: boolean; done: number; total: number; fraction: number } | null {
  const batch = jobs.filter((j) => j.state !== 'cancelled');
  if (!batch.some(active)) return null;
  const total = batch.length;
  const done = batch.filter((j) => j.state === 'done' || j.state === 'error').length;
  const current = batch.find((j) => j.state === 'rendering' || j.state === 'finishing');
  return { running: true, done, total, fraction: (done + (current?.fraction ?? 0)) / Math.max(1, total) };
}

/** The export queue, floating over the bottom-left corner while there is anything to show. */
export function ExportQueue() {
  const jobs = useExports((s) => s.jobs);
  const collapsed = useExports((s) => s.collapsed);
  if (!jobs.length) return null;
  const summary = queueSummary(jobs);
  const finished = jobs.filter((j) => !active(j));
  const title = summary ? `Exporting ${Math.min(summary.done + 1, summary.total)} of ${summary.total}` : 'Exports finished';

  return (
    <section
      className="fixed bottom-4 left-4 z-40 flex max-h-[40vh] w-[22rem] flex-col rounded-lg border border-border bg-surface shadow-panel animate-rise"
      aria-label="Export queue"
    >
      <div className="flex items-center gap-2 py-1.5 pr-1 pl-3">
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-text">{title}</span>
        {summary && <span className="tabular text-[11px] text-subtle">{Math.round(summary.fraction * 100)}%</span>}
        {finished.length > 0 && !collapsed && (
          <button
            type="button"
            className="rounded px-1.5 text-[11px] text-muted hover:text-text"
            onClick={() => finished.forEach((j) => void window.clipper.exports.control(j.id, 'remove'))}
          >
            Clear finished
          </button>
        )}
        <IconButton label={collapsed ? 'Show exports' : 'Fold'} size="sm" onClick={() => useExports.setState({ collapsed: !collapsed })}>
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </IconButton>
      </div>
      {collapsed ? (
        summary && <ProgressBar className="mx-3 mb-2 w-auto" value={summary.fraction} label="Export progress" />
      ) : (
        <ul className="min-h-0 space-y-1 overflow-y-auto border-t border-border p-1.5">
          {jobs.map((j) => (
            <JobRow key={j.id} job={j} />
          ))}
        </ul>
      )}
    </section>
  );
}

function JobRow({ job }: { job: ExportJob }) {
  const info = EXPORT_FORMATS[job.format];
  const name = job.path.split(/[\\/]/).pop() ?? job.path;
  return (
    <li className="rounded-md bg-surface-2 p-2">
      <div className="flex items-center gap-2">
        {job.state === 'done' ? (
          <CheckCircle2 size={14} className="shrink-0 text-success" />
        ) : job.state === 'error' ? (
          <XCircle size={14} className="shrink-0 text-danger" />
        ) : (
          <Badge className="shrink-0 px-1 text-[10px]">{info.ext.toUpperCase()}</Badge>
        )}
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-text" title={job.path}>
          {name}
        </span>
        <div className="-my-1 flex shrink-0 items-center">
          {job.state === 'done' && (
            <IconButton label="Show in folder" size="sm" onClick={() => void window.clipper.app.revealPath(job.path)}>
              <FolderOpen size={13} />
            </IconButton>
          )}
          {active(job) ? (
            <IconButton label="Cancel export" size="sm" onClick={() => void window.clipper.exports.control(job.id, 'cancel')}>
              <X size={13} />
            </IconButton>
          ) : (
            <IconButton
              label="Remove from list (keeps the file)"
              size="sm"
              onClick={() => void window.clipper.exports.control(job.id, 'remove')}
            >
              <X size={13} />
            </IconButton>
          )}
        </div>
      </div>
      <p
        className={cn('tabular mt-0.5 truncate text-[11px]', job.state === 'error' ? 'text-danger' : 'text-subtle')}
        title={job.error ?? job.note ?? undefined}
      >
        {statusText(job)}
      </p>
      {job.note && <p className="mt-0.5 text-[11px] text-warning">{job.note}</p>}
      {(job.state === 'rendering' || job.state === 'finishing') && (
        <ProgressBar className="mt-1.5" value={job.fraction} label={`Exporting ${job.shortName}`} />
      )}
    </li>
  );
}

function statusText(job: ExportJob): string {
  const size = job.width ? `${job.width}×${job.height} · ` : '';
  switch (job.state) {
    case 'queued':
      return `${size}Waiting`;
    case 'rendering':
    case 'finishing':
      return `${job.phase ?? 'Working…'}${job.etaSec !== null ? ` · ${formatClock(job.etaSec)} left` : ''}`;
    case 'done': {
      const bits = [
        job.sizeBytes !== null
          ? job.sizeBytes < 10 * MB
            ? `${(job.sizeBytes / MB).toFixed(1)} MB`
            : `${Math.round(job.sizeBytes / MB)} MB`
          : null,
        job.elapsedMs !== null ? `made in ${(job.elapsedMs / 1000).toFixed(1)} s` : null,
        job.encoder,
        job.coverPath ? '+ cover' : null,
      ];
      return bits.filter(Boolean).join(' · ') || 'Done';
    }
    case 'cancelled':
      return 'Cancelled';
    case 'error':
      return job.error ?? 'Export failed';
  }
}

import { Badge, Button, cn, EmptyState, IconButton, Panel, ProgressBar, Tooltip } from '@clipper/ui';
import { AlertTriangle, FolderOpen, Globe, HardDrive, ImageIcon, Link, Link2, Music, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { CacheInfo } from '../../../shared/ipc';
import {
  activeShort,
  addSourceToShort,
  cancelImport,
  createShortFromSource,
  dismissPending,
  importFiles,
  relinkMedia,
  removeMedia,
  selectMedia,
  useEditor,
  type MediaRuntime,
} from '../state/editor';
import { mediaFilePath, type MediaAsset } from '@clipper/core';
import { openContextMenu, type ContextMenuItem } from './ContextMenu';
import { shortTime } from '../state/playback';
import { useApp } from '../store';
import { formatDuration } from './common';
import { DownloadRow, useVisibleDownloads } from './Downloads';
import { SITE_NAME } from './LinkImportDialog';

export const MEDIA_DRAG_TYPE = 'application/x-clipper-media';
/** Added to a media drag so the timeline knows what it holds before the drop (the data itself can't be read until then). */
export const MEDIA_HAS_PICTURE_TYPE = 'application/x-clipper-has-picture';
export const MEDIA_HAS_SOUND_TYPE = 'application/x-clipper-has-sound';

const STAGE_LABEL: Record<string, string> = {
  queued: 'Waiting',
  fingerprint: 'Reading',
  probe: 'Reading',
  timing: 'Checking frames',
  process: 'Converting',
  peaks: 'Waveform',
  thumbnails: 'Thumbnails',
  done: 'Ready',
};

export function MediaPanel({ title = 'Media' }: { title?: ReactNode }) {
  const media = useEditor((s) => s.doc?.project.media ?? EMPTY);
  const pending = useEditor((s) => s.pending);
  const importing = pending.filter((p) => !p.error);
  const runtime = useEditor((s) => s.media);
  const selected = useEditor((s) => s.selectedMediaId);
  const downloads = useVisibleDownloads();
  const openLink = (): void => useApp.getState().openDialog('link');

  return (
    <Panel
      title={title}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
    >
      {media.length === 0 && pending.length === 0 && downloads.length === 0 ? (
        <EmptyState icon={<FolderOpen size={28} />} title="No media yet">
          <p className="mb-3">Import a long video (a podcast, a stream) and cut shorts from it. Most formats work.</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={() => void importFiles()}>
              Import media
            </Button>
            <Button size="sm" icon={<Link size={14} />} onClick={openLink}>
              Paste a link
            </Button>
          </div>
        </EmptyState>
      ) : (
        <>
          <div className="flex gap-1 border-b border-border p-1">
            <Tooltip content="Import files (Ctrl+I)">
              <Button size="sm" variant="ghost" className="flex-1" icon={<Plus size={14} />} onClick={() => void importFiles()}>
                Import media
              </Button>
            </Tooltip>
            <Tooltip content="Download from YouTube, Twitch or Kick (Ctrl+U)">
              <Button size="sm" variant="ghost" className="flex-1" icon={<Link size={14} />} onClick={openLink}>
                Paste a link
              </Button>
            </Tooltip>
          </div>
          <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-1.5">
            {downloads.map((job) => (
              <DownloadRow key={job.id} job={job} />
            ))}
            {importing.length > 1 && (
              <li className="flex items-center gap-2 px-1 text-[11px] text-subtle" data-import-summary>
                <span className="flex-1">Importing {importing.length} files</span>
                <Button size="sm" variant="ghost" onClick={() => cancelImport()}>
                  Cancel all
                </Button>
              </li>
            )}
            {pending.map((p) => (
              <li key={p.key} data-import={p.name} className="rounded-md border border-border bg-surface-2 p-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                  {p.error ? (
                    <IconButton label="Dismiss" size="sm" onClick={() => dismissPending(p.key)}>
                      <X size={13} />
                    </IconButton>
                  ) : (
                    <>
                      <span className="tabular text-[11px] text-subtle" data-import-status>
                        {p.cancelling
                          ? 'Cancelling…'
                          : p.stage === 'queued'
                            ? 'Waiting'
                            : `${STAGE_LABEL[p.stage] ?? p.stage} · ${Math.round(p.overall * 100)}%`}
                      </span>
                      <IconButton
                        label={`Cancel importing ${p.name}`}
                        size="sm"
                        disabled={p.cancelling}
                        onClick={() => cancelImport(p.key)}
                      >
                        <X size={13} />
                      </IconButton>
                    </>
                  )}
                </div>
                {p.error ? (
                  <p className="mt-1 text-[11px] text-danger">{p.error}</p>
                ) : (
                  <ProgressBar
                    className="mt-1.5"
                    value={p.stage === 'queued' || p.cancelling ? -1 : p.overall}
                    label={`Importing ${p.name}`}
                  />
                )}
              </li>
            ))}
            {media.map((m) => (
              <MediaRow key={m.id} media={m} runtime={runtime[m.id]} selected={m.id === selected} />
            ))}
          </ul>
        </>
      )}
      <CacheBar />
    </Panel>
  );
}

const EMPTY: MediaAsset[] = [];

/** Right-click on a file in the library. */
function mediaMenu(media: MediaAsset, ready: boolean): ContextMenuItem[] {
  const path = mediaFilePath(media.origin);
  const short = activeShort();
  return [
    { label: 'Open in Source', disabled: !ready, onSelect: () => selectMedia(media.id) },
    {
      label: 'Add to the short at the playhead',
      disabled: !ready || !short,
      onSelect: () => addSourceToShort(media.id, short ? shortTime(short.id) : 0),
    },
    { label: 'Make a new short from this', disabled: !ready, onSelect: () => createShortFromSource(media.id) },
    ...(path ? [{ label: 'Show in folder', separator: true, onSelect: () => void window.clipper.app.revealPath(path) }] : []),
    { label: 'Relink: find the file…', separator: !path, onSelect: () => void relinkMedia(media.id) },
    { label: 'Remove from the project', danger: true, separator: true, onSelect: () => removeMedia(media.id) },
  ];
}

function MediaRow({ media, runtime, selected }: { media: MediaAsset; runtime: MediaRuntime | undefined; selected: boolean }) {
  const status = runtime?.status ?? 'importing';
  const summary = runtime?.summary;
  const film = summary?.filmstrip;
  const ready = status === 'ready';

  return (
    <li
      draggable={ready}
      onDragStart={(e) => {
        e.dataTransfer.setData(MEDIA_DRAG_TYPE, media.id);
        if (media.hasVideo || media.kind === 'image') e.dataTransfer.setData(MEDIA_HAS_PICTURE_TYPE, '1');
        if (media.hasAudio) e.dataTransfer.setData(MEDIA_HAS_SOUND_TYPE, '1');
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={() => selectMedia(media.id)}
      onDoubleClick={() => selectMedia(media.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        selectMedia(media.id);
        openContextMenu(e.clientX, e.clientY, mediaMenu(media, ready));
      }}
      className={cn(
        'group flex cursor-default gap-2 rounded-md border p-1.5 transition-colors',
        selected ? 'border-accent bg-accent-soft' : 'border-transparent hover:bg-surface-2',
      )}
    >
      <div className="relative h-12 w-[72px] shrink-0 overflow-hidden rounded bg-black">
        {film ? (
          <div
            className="absolute inset-0 bg-no-repeat"
            style={{
              backgroundImage: `url("${film.image.url}")`,
              // Show a thumbnail ~10% in (the very first frame is often black).
              backgroundSize: `${film.cols * 100}% ${film.rows * 100}%`,
              backgroundPosition: tilePosition(film, Math.min(film.count - 1, Math.floor(film.count * 0.1))),
            }}
          />
        ) : media.kind === 'image' && summary ? (
          <img src={summary.playable.url} alt="" className="size-full object-cover" />
        ) : (
          <div className="flex size-full items-center justify-center text-white/50">
            {media.kind === 'audio' ? <Music size={18} /> : <ImageIcon size={18} />}
          </div>
        )}
        {media.kind !== 'image' && (
          <span className="tabular absolute right-0.5 bottom-0.5 rounded bg-black/70 px-1 text-[10px] text-white">
            {formatDuration(media.durationMicros)}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium" title={media.name}>
          {media.name}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <StatusBadge media={media} runtime={runtime} />
        </div>
        {status === 'importing' && (
          <ProgressBar className="mt-1" value={runtime?.stage === 'process' ? runtime.fraction : -1} label={`Preparing ${media.name}`} />
        )}
        {runtime?.seekFraction != null && (
          <Tooltip content="Making a copy that scrubs instantly. Editing works meanwhile.">
            <div className="mt-1">
              <ProgressBar value={runtime.seekFraction} label="Optimizing for scrubbing" />
            </div>
          </Tooltip>
        )}
      </div>
      <div className="flex flex-col items-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
        {status === 'offline' && (
          <IconButton label="Relink: find the file" size="sm" onClick={(e) => (e.stopPropagation(), void relinkMedia(media.id))}>
            <Link2 size={13} />
          </IconButton>
        )}
        <IconButton
          label="Remove from project (also removes its clips)"
          size="sm"
          onClick={(e) => (e.stopPropagation(), removeMedia(media.id))}
        >
          <Trash2 size={13} />
        </IconButton>
      </div>
    </li>
  );
}

function StatusBadge({ media, runtime }: { media: MediaAsset; runtime: MediaRuntime | undefined }) {
  const status = runtime?.status ?? 'importing';
  if (status === 'offline')
    return (
      <Badge tone="danger" className="gap-1">
        <AlertTriangle size={10} /> Offline
      </Badge>
    );
  if (status === 'error')
    return (
      <Tooltip content={runtime?.error ?? 'Import failed'}>
        <Badge tone="danger">Error</Badge>
      </Tooltip>
    );
  if (status === 'importing') return <Badge>{STAGE_LABEL[runtime?.stage ?? 'queued'] ?? 'Preparing'}</Badge>;
  const s = runtime!.summary!;
  const size = media.width ? `${media.width}×${media.height}` : null;
  return (
    <>
      {s.action === 'optimize' && (
        <Tooltip content={s.reasons.join('. ') || 'Converted once for smooth editing'}>
          <Badge tone="warning">Optimized</Badge>
        </Tooltip>
      )}
      {s.action === 'remux' && (
        <Tooltip content={s.reasons.join('. ') || 'Rewrapped without quality loss'}>
          <Badge tone="accent">Rewrapped</Badge>
        </Tooltip>
      )}
      {s.seek && (
        <Tooltip content="Scrubs from a seek-friendly copy; export uses the original.">
          <Badge tone="success">Fast scrub</Badge>
        </Tooltip>
      )}
      {media.origin.type === 'url' && (
        <Tooltip content={media.origin.url}>
          <Badge className="gap-1">
            <Globe size={10} /> {SITE_NAME[media.origin.site]}
          </Badge>
        </Tooltip>
      )}
      {size && <span className="text-[10px] text-subtle">{size}</span>}
      {!media.hasVideo && media.kind === 'audio' && <span className="text-[10px] text-subtle">Audio</span>}
    </>
  );
}

export function tilePosition(film: { cols: number; rows: number }, index: number): string {
  const col = index % film.cols;
  const row = Math.floor(index / film.cols);
  const x = film.cols > 1 ? (col / (film.cols - 1)) * 100 : 0;
  const y = film.rows > 1 ? (row / (film.rows - 1)) * 100 : 0;
  return `${x}% ${y}%`;
}

function CacheBar() {
  const runtime = useEditor((s) => s.media);
  const [info, setInfo] = useState<CacheInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const count = Object.keys(runtime).length;

  useEffect(() => {
    void window.clipper.media.cacheInfo().then(setInfo);
  }, [count]);

  const clear = async (): Promise<void> => {
    setBusy(true);
    // Keep what the open project uses.
    const keep = Object.values(runtime)
      .map((r) => r.summary?.fingerprint)
      .filter((f): f is string => !!f);
    try {
      setInfo(await window.clipper.media.clearCache(keep));
    } finally {
      setBusy(false);
    }
  };

  if (!info) return null;
  return (
    <div className="flex items-center gap-2 border-t border-border px-3 py-1.5 text-[11px] text-subtle">
      <HardDrive size={12} />
      <span className="flex-1">Cache {formatBytes(info.sizeBytes)}</span>
      <Tooltip content="Deletes converted copies, thumbnails and waveforms not used by this project">
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11px]"
          disabled={busy || info.sizeBytes === 0}
          onClick={() => void clear()}
        >
          Clear unused
        </Button>
      </Tooltip>
    </div>
  );
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(0)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

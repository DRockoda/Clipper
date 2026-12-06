import { shortDuration, type Short } from '@clipper/core';
import { Button, ProgressBar, Toggle } from '@clipper/ui';
import { CheckCircle2, FolderOpen } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { SavedFile } from '../../../shared/ipc';
import { AUDIO_BITRATE, exportShort, QUALITY_STEPS, videoBitrate, type ExportProgress } from '../engine/short-exporter';
import { exportResolver } from '../engine/source-short';
import { activeShort, mediaAsset, pendingDenoise, useEditor } from '../state/editor';
import { pause } from '../state/playback';
import { formatDuration, Modal, Segmented, SectionTitle } from './common';

type Resolution = '1080' | '720';
const NO_SHORTS: Short[] = [];
const QUALITY_LABELS = ['Smallest', 'Small', 'Balanced', 'High', 'Best'];

/** Output size: the short side becomes 1080 or 720, keeping the frame's aspect (even numbers for H.264). */
export function exportSize(short: Short, resolution: Resolution): { width: number; height: number } {
  const target = Number(resolution);
  const { width, height } = short.canvas;
  const scale = target / Math.min(width, height);
  const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(width * scale), height: even(height * scale) };
}

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const shorts = useEditor((s) => s.doc?.project.shorts ?? NO_SHORTS);
  const media = useEditor((s) => s.media);
  const [shortId, setShortId] = useState(() => activeShort()?.id ?? shorts[0]?.id ?? '');
  const [resolution, setResolution] = useState<Resolution>('1080');
  const [quality, setQuality] = useState(2);
  const [normalize, setNormalize] = useState(true);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<(SavedFile & { elapsedMs: number; audio: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const short = shorts.find((s) => s.id === shortId) ?? null;
  const size = short ? exportSize(short, resolution) : { width: 0, height: 0 };
  const seconds = short ? shortDuration(short) / 1e6 : 0;
  const bitrate = short ? videoBitrate({ ...size, fps: short.canvas.fps, quality }) : 0;
  const estimateMb = ((bitrate + AUDIO_BITRATE) * seconds) / 8 / 1e6;
  const missing = useMemo(() => {
    if (!short) return [];
    const ids = new Set(
      short.tracks.flatMap((t) => t.items.map((i) => (i.type === 'text' ? null : i.mediaId))).filter((x): x is string => !!x),
    );
    return [...ids].filter((id) => media[id]?.status !== 'ready');
  }, [short, media]);
  // Noise-reduced sound still being made: exporting now would use the noisy original.
  const cleaning = useMemo(() => (short ? pendingDenoise(short, media) : []), [short, media]);

  const start = async (): Promise<void> => {
    if (!short) return;
    setError(null);
    setResult(null);
    const safeName = short.name.replace(/[<>:"/\\|?*]/g, '_').trim() || 'short';
    const target = await window.clipper.media.pickExportPath(`${safeName}.mp4`);
    if (!target) return;
    pause();
    const controller = new AbortController();
    abort.current = controller;
    setProgress({ phase: 'audio', fraction: 0 });
    try {
      const out = await exportShort(
        short,
        exportResolver(media),
        { ...size, fps: short.canvas.fps, quality },
        { onProgress: setProgress, signal: controller.signal },
      );
      setProgress({ phase: 'finishing', fraction: 1 });
      const saved = await window.clipper.media.saveExport({
        suggestedName: `${safeName}.mp4`,
        data: out.data,
        targetPath: target,
        ...(out.audioWav ? { audioWav: out.audioWav, normalizeLoudness: normalize } : {}),
      });
      if (saved) setResult({ ...saved, elapsedMs: out.elapsedMs, audio: out.audio });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) setError(err instanceof Error ? err.message : String(err));
    } finally {
      abort.current = null;
      setProgress(null);
    }
  };

  const busy = progress !== null;
  const pct = progress ? (progress.phase === 'audio' ? 0.02 : progress.phase === 'video' ? 0.03 + progress.fraction * 0.95 : 0.99) : 0;

  return (
    <Modal
      title="Export short"
      onClose={busy ? undefined : onClose}
      footer={
        busy ? (
          <Button onClick={() => abort.current?.abort()}>Cancel</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              {result ? 'Close' : 'Cancel'}
            </Button>
            <Button
              variant="primary"
              disabled={!short || seconds === 0 || missing.length > 0 || cleaning.length > 0}
              onClick={() => void start()}
            >
              {result ? 'Export again' : 'Export'}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <div>
          <SectionTitle>Short</SectionTitle>
          <select
            className="h-8 w-full rounded-md border border-border bg-surface-2 px-2 text-xs text-text outline-none"
            value={shortId}
            disabled={busy}
            onChange={(e) => setShortId(e.target.value)}
          >
            {shorts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {formatDuration(shortDuration(s))}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <SectionTitle>Resolution</SectionTitle>
            <Segmented<Resolution>
              value={resolution}
              onChange={setResolution}
              options={[
                { value: '1080', label: '1080p' },
                { value: '720', label: '720p' },
              ]}
            />
            <p className="tabular mt-1 text-[11px] text-subtle">
              {size.width} × {size.height} · {short ? Math.round((short.canvas.fps.num / short.canvas.fps.den) * 100) / 100 : 0} fps
            </p>
          </div>
          <div>
            <SectionTitle>Quality</SectionTitle>
            <input
              type="range"
              min={0}
              max={QUALITY_STEPS.length - 1}
              step={1}
              value={quality}
              disabled={busy}
              aria-label="Quality"
              className="w-full accent-[var(--accent)]"
              onChange={(e) => setQuality(Number(e.target.value))}
            />
            <p className="tabular text-[11px] text-subtle">
              {QUALITY_LABELS[quality]} · {(bitrate / 1e6).toFixed(1)} Mbps · ~
              {estimateMb < 1 ? estimateMb.toFixed(1) : Math.round(estimateMb)} MB
            </p>
          </div>
        </div>
        <div>
          <Toggle checked={normalize} onChange={setNormalize} label="Normalize loudness" disabled={busy}>
            Normalize loudness <span className="text-subtle">(−14 LUFS, peaks under −1 dBTP)</span>
          </Toggle>
          <p className="mt-1 text-[11px] text-subtle">
            Matches the level TikTok, Reels and Shorts play at, so the short isn't turned down or sounds quiet.
          </p>
        </div>
        <p className="text-[11px] text-subtle">MP4 (H.264 + AAC), ready for TikTok, Reels and Shorts.</p>
        {missing.length > 0 && <p className="text-xs text-danger">Some clips use media that is offline or still importing.</p>}
        {cleaning.length > 0 && (
          <p className="tabular text-xs text-warning">
            Cleaning up noise in {cleaning.map((c) => mediaAsset(c.mediaId)?.name ?? 'a file').join(', ')} (
            {Math.round((cleaning.reduce((a, c) => a + c.fraction, 0) / cleaning.length) * 100)}%). Export is ready when it finishes.
          </p>
        )}
        {busy && (
          <div>
            <ProgressBar value={pct} label="Export progress" />
            <p className="tabular mt-1 text-[11px] text-muted">
              {progress.phase === 'audio'
                ? 'Mixing audio…'
                : progress.phase === 'video'
                  ? `Rendering ${Math.round(progress.fraction * 100)}%`
                  : 'Finishing…'}
            </p>
          </div>
        )}
        {error && <p className="text-xs text-danger">Export failed: {error}</p>}
        {result && (
          <div className="rounded-md border border-border bg-surface-2 p-3 text-xs">
            <div className="flex items-center gap-2 font-medium text-text">
              <CheckCircle2 size={14} className="text-success" /> Exported in {(result.elapsedMs / 1000).toFixed(1)} s
            </div>
            <p className="mt-1 truncate text-muted" title={result.path}>
              {result.path}
            </p>
            <p className="tabular mt-1 text-subtle">
              {(result.sizeBytes / 1e6).toFixed(1)} MB
              {result.verify?.durationSec != null && ` · ${result.verify.durationSec.toFixed(2)} s`}
              {result.verify?.width != null && ` · ${result.verify.width}×${result.verify.height}`}
              {result.loudness && ` · loudness ${result.loudness.measured.toFixed(1)} → ${result.loudness.target} LUFS`}
            </p>
            <Button
              size="sm"
              variant="ghost"
              className="mt-1 -ml-2"
              icon={<FolderOpen size={13} />}
              onClick={() => void window.clipper.app.revealPath(result.path)}
            >
              Show in folder
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

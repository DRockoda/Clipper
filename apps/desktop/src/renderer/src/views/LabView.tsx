import { Badge, Button, cn, Panel, ProgressBar, Slider } from '@clipper/ui';
import { Copy, FileText, FolderOpen, Gauge, Play, Plus, Timer, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AppInfo, MediaHandle } from '../../../shared/ipc';
import { runExportBench, runPlaybackBench, runSeekBench, webglRendererName } from '../engine/benches';
import { Modal } from '../editor/common';
import { importFiles, newProject, useEditor } from '../state/editor';

/** Help > Performance lab: a window over the editor, so the editor is all the app shows. */
export function LabDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title="Performance lab"
      size="2xl"
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="-mx-4 -my-3 h-[min(680px,76vh)] overflow-hidden text-text">
        <LabView />
      </div>
    </Modal>
  );
}

/**
 * The Lab: Stage 0 measurements you can run on any PC. Playback smoothness with several layers,
 * seek latency on a long file and export speed through the same compositor as the preview.
 */
function LabView() {
  const assets = useEditor((s) => s.doc?.project.media);
  const runtime = useEditor((s) => s.media);
  const videos = (assets ?? [])
    .map((m) => ({ key: m.id, name: m.name, summary: runtime[m.id]?.summary ?? null, status: runtime[m.id]?.status }))
    .filter((m) => m.status === 'ready' && m.summary?.kind === 'video');
  const importMedia = async (): Promise<void> => {
    if (!useEditor.getState().doc) newProject();
    await importFiles();
  };
  const [picked, setPicked] = useState<string[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, unknown>>({});
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [playbackSeconds, setPlaybackSeconds] = useState(15);
  const [exportSeconds, setExportSeconds] = useState(15);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Default to the first three videos.
  useEffect(() => {
    setPicked((p) => (p.length ? p.filter((k) => videos.some((v) => v.key === k)) : videos.slice(0, 3).map((v) => v.key)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videos.length]);

  const layers: MediaHandle[] = picked
    .map((k) => videos.find((v) => v.key === k)?.summary?.playable)
    .filter((h): h is MediaHandle => Boolean(h));

  const run = async (name: string, fn: () => Promise<unknown>): Promise<void> => {
    setRunning(name);
    setError(null);
    setProgress(0);
    try {
      const result = await fn();
      setResults((r) => ({ ...r, [name]: result }));
    } catch (e) {
      setError(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(null);
    }
  };

  const togglePick = (key: string): void =>
    setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : p.length >= 3 ? p : [...p, key]));

  return (
    <div className="grid h-full grid-cols-[320px_minmax(0,1fr)] gap-px bg-border">
      <Panel title="Test setup">
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3">
          <section>
            <SectionTitle>Layers (up to 3)</SectionTitle>
            {videos.length === 0 ? (
              <div className="space-y-2 text-xs text-muted">
                <p>Import a few 1080p videos first. The first fills the frame, the others become picture-in-picture.</p>
                <Button size="sm" icon={<Plus size={14} />} onClick={() => void importMedia()}>
                  Import media
                </Button>
              </div>
            ) : (
              <ul className="space-y-1">
                {videos.map((v) => {
                  const index = picked.indexOf(v.key);
                  return (
                    <li key={v.key}>
                      <label className="flex cursor-default items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-surface-2">
                        <input type="checkbox" checked={index >= 0} onChange={() => togglePick(v.key)} className="accent-[var(--accent)]" />
                        <span className="min-w-0 flex-1 truncate">{v.name}</span>
                        {index >= 0 && <Badge tone="accent">{index === 0 ? 'Main' : `PiP ${index}`}</Badge>}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="space-y-3">
            <SectionTitle>Tests</SectionTitle>
            <TestCard
              icon={<Play size={15} />}
              title="Playback"
              detail={`${layers.length} layer(s) on a full 1080×1920 canvas for ${playbackSeconds}s`}
            >
              <Slider label="Playback seconds" value={playbackSeconds} min={5} max={60} step={5} onChange={setPlaybackSeconds} />
              <Button
                size="sm"
                variant="primary"
                disabled={!layers.length || running !== null}
                onClick={() => void run('playback', () => runPlaybackBench(canvasRef.current!, layers, playbackSeconds))}
              >
                {running === 'playback' ? 'Running…' : 'Run'}
              </Button>
            </TestCard>
            <TestCard icon={<Timer size={15} />} title="Seek" detail="30 random exact-frame seeks on the main layer">
              <Button
                size="sm"
                variant="primary"
                disabled={!layers[0] || running !== null}
                onClick={() => void run('seek', () => runSeekBench(layers[0]!))}
              >
                {running === 'seek' ? 'Running…' : 'Run'}
              </Button>
            </TestCard>
            <TestCard
              icon={<Upload size={15} />}
              title="Export"
              detail={`${exportSeconds}s short, 1080×1920 H.264, saved to a file you pick`}
            >
              <Slider label="Export seconds" value={exportSeconds} min={5} max={60} step={5} onChange={setExportSeconds} />
              <Button
                size="sm"
                variant="primary"
                disabled={!layers.length || running !== null}
                onClick={() => void run('export', () => runExportBench(layers, exportSeconds, 'lab', setProgress))}
              >
                {running === 'export' ? 'Exporting…' : 'Run'}
              </Button>
              {running === 'export' && <ProgressBar value={progress} label="Export progress" />}
            </TestCard>
          </section>
          {error && <p className="rounded bg-danger/10 px-2 py-1.5 text-xs text-danger">{error}</p>}
        </div>
      </Panel>

      <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_340px] gap-px bg-border">
        <Panel
          title="Results"
          actions={
            <Button
              size="sm"
              variant="ghost"
              icon={<Copy size={13} />}
              disabled={!Object.keys(results).length}
              onClick={() => void navigator.clipboard.writeText(JSON.stringify(results, null, 2))}
            >
              Copy JSON
            </Button>
          }
        >
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            {Object.keys(results).length === 0 && !running && (
              <p className="text-xs text-muted">Run a test to see numbers here. Close other heavy apps for fair results.</p>
            )}
            {Object.entries(results).map(([name, value]) => (
              <ResultCard key={name} name={name} value={value} />
            ))}
            <div className={cn('flex justify-center', running !== 'playback' && 'hidden')}>
              <canvas ref={canvasRef} className="h-[480px] w-[270px] rounded-md bg-canvas" />
            </div>
          </div>
        </Panel>
        <SystemPanel />
      </div>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-subtle uppercase">{children}</h3>;
}

function TestCard({ icon, title, detail, children }: { icon: ReactNode; title: string; detail: string; children: ReactNode }) {
  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-surface-2 p-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-accent-text">{icon}</span>
        <div>
          <p className="text-[13px] font-medium">{title}</p>
          <p className="text-[11px] text-muted">{detail}</p>
        </div>
      </div>
      {children}
    </div>
  );
}

function ResultCard({ name, value }: { name: string; value: unknown }) {
  const entries = Object.entries((value ?? {}) as Record<string, unknown>);
  const saved = (value as { saved?: { path: string } | null }).saved;
  return (
    <div className="rounded-lg border border-border bg-surface-2 p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-[13px] font-medium capitalize">
          <Gauge size={14} className="text-accent-text" />
          {name}
        </p>
        {saved && (
          <Button size="sm" variant="ghost" icon={<FolderOpen size={13} />} onClick={() => void window.clipper.app.revealPath(saved.path)}>
            Show file
          </Button>
        )}
      </div>
      <dl className="tabular grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2">
        {entries
          .filter(([, v]) => typeof v !== 'object' || v === null)
          .map(([k, v]) => (
            <div key={k} className="rounded bg-surface px-2 py-1.5">
              <dt className="text-[10px] text-subtle">{k}</dt>
              <dd className="font-mono text-xs">{String(v)}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

function SystemPanel() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [renderer] = useState(webglRendererName);
  useEffect(() => {
    void window.clipper.app.getInfo().then(setInfo);
  }, []);
  const status = info?.gpu.featureStatus ?? {};
  const keys = ['gpu_compositing', 'webgl', 'video_decode', 'video_encode', 'webgpu'];
  return (
    <Panel
      title="System"
      actions={
        <Button size="sm" variant="ghost" icon={<FileText size={13} />} onClick={() => void window.clipper.app.openLogs()}>
          Logs
        </Button>
      }
    >
      {info && (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-xs">
          <dl className="grid grid-cols-[88px_1fr] gap-x-2 gap-y-1.5">
            <dt className="text-subtle">App</dt>
            <dd>
              {info.name} {info.version}
            </dd>
            <dt className="text-subtle">Electron</dt>
            <dd>{info.electron}</dd>
            <dt className="text-subtle">Chromium</dt>
            <dd>{info.chrome}</dd>
            <dt className="text-subtle">FFmpeg</dt>
            <dd>{info.ffmpegFound ? <Badge tone="success">Found</Badge> : <Badge tone="danger">Missing</Badge>}</dd>
          </dl>
          <div>
            <SectionTitle>Graphics</SectionTitle>
            <p className="mb-2 text-muted">
              Rendering on <span className="text-text">{renderer}</span>
            </p>
            <ul className="space-y-1">
              {info.gpu.devices.map((d, i) => (
                <li key={`${d.description}-${i}`} className="flex items-center gap-2 text-subtle">
                  <span className="min-w-0 flex-1 truncate" title={d.description}>
                    {d.description}
                  </span>
                  {d.active && <Badge tone="accent">Active</Badge>}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <SectionTitle>Acceleration</SectionTitle>
            <ul className="space-y-1">
              {keys.map((k) => (
                <li key={k} className="flex items-center justify-between gap-2">
                  <span className="text-muted">{k.replace(/_/g, ' ')}</span>
                  <Badge tone={status[k]?.startsWith('enabled') ? 'success' : 'warning'}>{status[k] ?? 'unknown'}</Badge>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <SectionTitle>Folders</SectionTitle>
            <div className="space-y-1">
              <PathLink label="Cache" path={info.cacheDir} />
              <PathLink label="Logs" path={info.logsDir} />
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}

function PathLink({ label, path }: { label: string; path: string }) {
  return (
    <p className="flex gap-2">
      <span className="w-12 shrink-0 text-subtle">{label}</span>
      <span className="truncate font-mono text-[11px] text-muted" title={path}>
        {path}
      </span>
    </p>
  );
}

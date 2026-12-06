import { useEffect, useRef, useState } from 'react';
import type { BenchConfig } from '../../../shared/ipc';
import { runExportBench, runPlaybackBench, runSeekBench, webglRendererName } from '../engine/benches';

/**
 * Headless-ish benchmark mode (`--bench=…`): runs the configured tests one after another, hands
 * the JSON report to the main process (which writes it and quits). See scripts/run-bench.mjs.
 */
export function BenchRunner({ config }: { config: BenchConfig }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState('Starting…');
  const started = useRef(false);

  useEffect(() => {
    // StrictMode mounts twice in dev; run once.
    if (started.current) return;
    started.current = true;
    void (async () => {
      const report: Record<string, unknown> = {
        label: config.label,
        startedAt: new Date().toISOString(),
        userAgent: navigator.userAgent,
        devicePixelRatio: window.devicePixelRatio,
        webglRenderer: webglRendererName(),
        layers: config.layers.map((l) => l.name),
      };
      const errors: string[] = [];
      for (const test of config.tests) {
        setStatus(`Running ${test}…`);
        try {
          if (test === 'playback') {
            report.playback = await runPlaybackBench(canvasRef.current!, config.layers, config.playbackSeconds);
            // Also the common case: one layer.
            if (config.layers.length > 1) {
              report.playbackSingle = await runPlaybackBench(canvasRef.current!, config.layers.slice(0, 1), config.playbackSeconds);
            }
          } else if (test === 'seek') {
            const media = config.seekMedia ?? config.layers[0];
            if (!media) throw new Error('No media for the seek test.');
            report.seek = { media: media.name, ...(await runSeekBench(media)) };
          } else if (test === 'export') {
            report.export = await runExportBench(config.layers, config.exportSeconds, config.label, (f) =>
              setStatus(`Exporting… ${Math.round(f * 100)}%`),
            );
          }
        } catch (e) {
          errors.push(`${test}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      report.errors = errors;
      report.finishedAt = new Date().toISOString();
      setStatus('Done');
      await window.clipper.bench.report(report);
    })();
  }, [config]);

  return (
    <div className="flex h-full items-center justify-center gap-8 bg-bg p-6">
      <canvas ref={canvasRef} className="h-[640px] w-[360px] rounded-md bg-canvas" />
      <div className="space-y-1">
        <p className="text-sm font-semibold">Benchmark: {config.label}</p>
        <p className="text-xs text-muted">{status}</p>
        <p className="text-xs text-subtle">Tests: {config.tests.join(', ')}</p>
      </div>
    </div>
  );
}

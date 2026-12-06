import type { BenchTest } from '../shared/ipc';

/**
 * Stage 0 benchmark mode, driven from the command line by scripts/run-bench.mjs:
 *
 *   electron apps/desktop --bench=playback,seek,export --bench-media=a.mp4,b.mp4,c.mp4
 *     --bench-seek-media=long.mp4 --bench-out=bench-results --bench-label=default
 *     [--bench-gpu=low|high] [--bench-playback-seconds=15] [--bench-export-seconds=60]
 */
export interface BenchArgs {
  tests: BenchTest[];
  media: string[];
  seekMedia: string | null;
  outDir: string;
  label: string;
  gpu: 'default' | 'low' | 'high';
  playbackSeconds: number;
  exportSeconds: number;
}

export function parseBenchArgs(argv: string[]): BenchArgs | null {
  const get = (name: string): string | undefined => {
    const prefix = `--${name}=`;
    return argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
  };
  const tests = get('bench');
  if (!tests) return null;
  const valid: BenchTest[] = ['playback', 'seek', 'export'];
  const gpu = get('bench-gpu');
  return {
    tests: tests.split(',').filter((t): t is BenchTest => (valid as string[]).includes(t)),
    media: (get('bench-media') ?? '').split(',').filter(Boolean),
    seekMedia: get('bench-seek-media') ?? null,
    outDir: get('bench-out') ?? 'bench-results',
    label: get('bench-label') ?? 'default',
    gpu: gpu === 'low' || gpu === 'high' ? gpu : 'default',
    playbackSeconds: Number(get('bench-playback-seconds') ?? 15),
    exportSeconds: Number(get('bench-export-seconds') ?? 60),
  };
}

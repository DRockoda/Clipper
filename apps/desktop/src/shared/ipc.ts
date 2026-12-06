/**
 * The contract between the main process and the renderer. The preload script exposes exactly
 * this API as `window.clipper`; main validates every argument it receives.
 *
 * No imports, so it's safe to bundle into main, preload and renderer alike.
 */

export const IPC = {
  appInfo: 'app:info',
  openLogs: 'app:open-logs',
  setTheme: 'app:set-theme',
  revealPath: 'app:reveal-path',
  pickMedia: 'media:pick',
  ingest: 'media:ingest',
  ingestEvent: 'media:ingest-event',
  saveExport: 'media:save-export',
  updaterGet: 'updater:get',
  updaterCheck: 'updater:check',
  updaterInstall: 'updater:install',
  updaterStatus: 'updater:status',
  benchConfig: 'bench:config',
  benchReport: 'bench:report',
} as const;

export type ThemeSource = 'system' | 'dark' | 'light';

export interface AppInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  arch: string;
  isPackaged: boolean;
  userDataDir: string;
  cacheDir: string;
  logsDir: string;
  ffmpegFound: boolean;
  gpu: GpuSummary;
}

export interface GpuSummary {
  devices: Array<{ description: string; active: boolean }>;
  featureStatus: Record<string, string>;
}

/** A file the renderer may read through the `clipper-media://` protocol. */
export interface MediaHandle {
  id: string;
  name: string;
  path: string;
  url: string;
}

export interface IngestSummary {
  source: MediaHandle;
  /** What the editor decodes: the original or a remuxed/optimized copy. */
  playable: MediaHandle;
  kind: 'video' | 'audio' | 'image' | 'unsupported';
  action: 'use-original' | 'remux' | 'optimize';
  audio: 'none' | 'copy' | 'transcode';
  reasons: string[];
  needsDecodeCheck: boolean;
  proxyRecommended: boolean;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  fromCache: boolean;
  timingsMs: Record<string, number>;
}

interface IngestEventBase {
  jobId: string;
  index: number;
  name: string;
}

export type IngestEvent =
  | (IngestEventBase & { type: 'progress'; stage: string; fraction: number })
  | (IngestEventBase & { type: 'done'; result: IngestSummary })
  | (IngestEventBase & { type: 'error'; message: string });

export interface UpdaterStatus {
  state: 'disabled' | 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  currentVersion: string;
  version?: string;
  percent?: number;
  message?: string;
}

export interface SaveExportRequest {
  suggestedName: string;
  data: ArrayBuffer;
}

export interface SavedFile {
  path: string;
  sizeBytes: number;
  verify: { durationSec: number | null; frames: number | null; codec: string | null; width: number | null; height: number | null } | null;
}

export type BenchTest = 'playback' | 'seek' | 'export';

export interface BenchConfig {
  tests: BenchTest[];
  layers: MediaHandle[];
  seekMedia: MediaHandle | null;
  /** Playback test length. */
  playbackSeconds: number;
  /** Length of the exported short. */
  exportSeconds: number;
  label: string;
}

export interface ClipperApi {
  app: {
    getInfo(): Promise<AppInfo>;
    openLogs(): Promise<void>;
    setTheme(source: ThemeSource): Promise<void>;
    revealPath(path: string): Promise<void>;
  };
  media: {
    pick(): Promise<string[]>;
    ingest(paths: string[]): Promise<string>;
    onIngestEvent(listener: (event: IngestEvent) => void): () => void;
    saveExport(request: SaveExportRequest): Promise<SavedFile | null>;
  };
  updater: {
    getStatus(): Promise<UpdaterStatus>;
    check(): Promise<void>;
    install(): Promise<void>;
    onStatus(listener: (status: UpdaterStatus) => void): () => void;
  };
  bench: {
    getConfig(): Promise<BenchConfig | null>;
    report(result: unknown): Promise<void>;
  };
}

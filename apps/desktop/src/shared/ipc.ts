/**
 * The contract between the main process and the renderer. The preload script exposes exactly
 * this API as `window.clipper`; main validates every argument it receives.
 *
 * Type-only imports, so it's safe to bundle into main, preload and renderer alike.
 */
import type { PresetsFile, Project } from '@clipper/core';

export const IPC = {
  appInfo: 'app:info',
  openLogs: 'app:open-logs',
  setTheme: 'app:set-theme',
  revealPath: 'app:reveal-path',
  pickMedia: 'media:pick',
  allowDropped: 'media:allow-dropped',
  ingest: 'media:ingest',
  ingestEvent: 'media:ingest-event',
  saveExport: 'media:save-export',
  pickExportPath: 'media:pick-export-path',
  derivedEvent: 'media:derived-event',
  denoise: 'media:denoise',
  cacheInfo: 'media:cache-info',
  clearCache: 'media:clear-cache',
  projectOpen: 'project:open',
  projectSave: 'project:save',
  projectRecent: 'project:recent',
  projectRemoveRecent: 'project:remove-recent',
  projectAutosave: 'project:autosave',
  projectDiscard: 'project:discard',
  projectRecoverable: 'project:recoverable',
  projectRecover: 'project:recover',
  projectSetState: 'project:set-state',
  closeRequest: 'app:close-request',
  confirmClose: 'app:confirm-close',
  updaterGet: 'updater:get',
  updaterCheck: 'updater:check',
  updaterInstall: 'updater:install',
  updaterStatus: 'updater:status',
  presetsList: 'presets:list',
  presetsSave: 'presets:save',
  presetsRemove: 'presets:remove',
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
  /** Development capture run (unpackaged only): the renderer exposes test hooks. */
  devCapture: boolean;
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
  /** Keys the media cache; stored in the project to relink and to re-find derived files. */
  fingerprint: string;
  fps: { num: number; den: number } | null;
  /** Clockwise rotation the decoder must apply (phones store portrait video sideways). */
  rotation: 0 | 90 | 180 | 270;
  hasVideo: boolean;
  hasAudio: boolean;
  /** Float32 min/max pairs, `peaksPerSecond` pairs per second of audio. */
  peaks: MediaHandle | null;
  peaksPerSecond: number;
  filmstrip: FilmstripSummary | null;
  /** Longest gap between keyframes (seek cost grows with it). */
  keyframeIntervalSec: number | null;
  /** Seek-friendly copy used for preview; null until it's made in the background (see DerivedEvent). */
  seek: MediaHandle | null;
  seekPending: boolean;
}

/** Thumbnail sprite: `count` thumbnails, one every `intervalSec`, tiled `cols` wide. */
export interface FilmstripSummary {
  image: MediaHandle;
  intervalSec: number;
  count: number;
  cols: number;
  rows: number;
  thumbWidth: number;
  thumbHeight: number;
}

export type DenoiseLevel = 'light' | 'strong';

/** Background work on media after import: seek-friendly copies and noise-reduced sound. */
export type DerivedEvent =
  | { type: 'seek-progress'; fingerprint: string; fraction: number }
  | { type: 'seek-ready'; fingerprint: string; seek: MediaHandle }
  | { type: 'seek-error'; fingerprint: string; message: string }
  | { type: 'denoise-progress'; fingerprint: string; level: DenoiseLevel; fraction: number }
  | { type: 'denoise-ready'; fingerprint: string; level: DenoiseLevel; audio: MediaHandle }
  | { type: 'denoise-error'; fingerprint: string; level: DenoiseLevel; message: string };

export interface CacheInfo {
  path: string;
  sizeBytes: number;
}

export interface RecentProject {
  path: string;
  name: string;
  openedAt: string;
  missing: boolean;
}

export interface RecoverableProject {
  projectId: string;
  name: string;
  /** The project file the unsaved changes belong to, or null if it was never saved. */
  filePath: string | null;
  savedAt: string;
}

export interface OpenedProject {
  project: Project;
  /** Null for a recovered project that was never saved. */
  path: string | null;
  /** Media whose files can't be found (shown offline until relinked). */
  missingMediaIds: string[];
  /** True when this came from an autosave snapshot: the document starts out with unsaved changes. */
  recovered: boolean;
}

export interface SaveProjectRequest {
  project: Project;
  /** Current file, or null for a project that was never saved. */
  path: string | null;
  /** Always ask where to save. */
  saveAs: boolean;
}

export interface ProjectState {
  projectId: string;
  name: string;
  dirty: boolean;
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
  /** Where to write (from pickExportPath). Without it a save dialog is shown. */
  targetPath?: string;
  /** The mix as 16-bit stereo WAV, for FFmpeg to encode to AAC and mux in. `data` is then the video-only MP4. */
  audioWav?: ArrayBuffer;
  /** Normalize the mix to -14 LUFS, true peak -1 dBTP (two-pass FFmpeg loudnorm). */
  normalizeLoudness?: boolean;
}

export interface SavedFile {
  path: string;
  sizeBytes: number;
  verify: { durationSec: number | null; frames: number | null; codec: string | null; width: number | null; height: number | null } | null;
  /** Loudness of the mix before normalizing, and the target (null when not normalized: off, silent or no audio). */
  loudness: { measured: number; target: number } | null;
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
    /** Paths of media files dropped on the window (from Explorer), allowed for import. */
    droppedPaths(files: File[]): Promise<string[]>;
    ingest(paths: string[]): Promise<string>;
    onIngestEvent(listener: (event: IngestEvent) => void): () => void;
    onDerivedEvent(listener: (event: DerivedEvent) => void): () => void;
    /** Makes a noise-reduced copy of an imported file's sound in the background (see DerivedEvent). */
    denoise(fingerprint: string, level: DenoiseLevel): Promise<void>;
    saveExport(request: SaveExportRequest): Promise<SavedFile | null>;
    /** Asks where to save an export before it starts. Null when cancelled. */
    pickExportPath(suggestedName: string): Promise<string | null>;
    cacheInfo(): Promise<CacheInfo>;
    /** Deletes cached files except those of the listed fingerprints (media still in use). */
    clearCache(keepFingerprints: string[]): Promise<CacheInfo>;
  };
  /** The user's saved effect stacks and text styles (app-wide, not per project). */
  presets: {
    list(): Promise<PresetsFile>;
    save(kind: 'effects' | 'text', preset: unknown): Promise<PresetsFile>;
    remove(kind: 'effects' | 'text', id: string): Promise<PresetsFile>;
  };
  project: {
    /** Opens a project: from a dialog, or a path from the recent list. Null when cancelled. */
    open(path?: string): Promise<OpenedProject | null>;
    /** Saves; asks for a location when needed. The project takes the file's name. Null when cancelled. */
    save(request: SaveProjectRequest): Promise<{ path: string; name: string } | null>;
    recent(): Promise<RecentProject[]>;
    removeRecent(path: string): Promise<void>;
    autosave(project: Project, path: string | null): Promise<void>;
    /** The user threw away unsaved changes: don't offer them for recovery. */
    discard(projectId: string): Promise<void>;
    recoverable(): Promise<RecoverableProject[]>;
    recover(projectId: string): Promise<OpenedProject>;
    /** Keeps the window title and the close guard in step with the document. */
    setState(state: ProjectState | null): Promise<void>;
    /** The user tried to close the window with unsaved changes. */
    onCloseRequest(listener: () => void): () => void;
    /** Close the window now (after the renderer saved or the user chose not to). */
    confirmClose(): Promise<void>;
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

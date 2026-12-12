/**
 * The contract between the main process and the renderer. The preload script exposes exactly
 * this API as `window.clipper`; main validates every argument it receives.
 *
 * Type-only imports, so it's safe to bundle into main, preload and renderer alike.
 */
import type {
  CleanupStep,
  ContentPack,
  DurationFilter,
  ExportFormat,
  ExportOptions,
  LicenceFilter,
  MusicKind,
  PresetsFile,
  Profile,
  Project,
  Rational,
  Short,
  Template,
} from '@clipper/core';
import type { Settings } from './settings';

export const IPC = {
  appInfo: 'app:info',
  openLogs: 'app:open-logs',
  appOpenFolder: 'app:open-folder',
  appDiagnostics: 'app:diagnostics',
  appSystemInfo: 'app:system-info',
  setTheme: 'app:set-theme',
  revealPath: 'app:reveal-path',
  pickMedia: 'media:pick',
  allowDropped: 'media:allow-dropped',
  ingest: 'media:ingest',
  ingestEvent: 'media:ingest-event',
  cancelIngest: 'media:cancel-ingest',
  saveExport: 'media:save-export',
  pickExportPath: 'media:pick-export-path',
  derivedEvent: 'media:derived-event',
  cleanAudio: 'media:clean-audio',
  cacheInfo: 'media:cache-info',
  clearCache: 'media:clear-cache',
  projectOpen: 'project:open',
  projectSave: 'project:save',
  projectRecent: 'project:recent',
  projectRemoveRecent: 'project:remove-recent',
  projectRestoreRecent: 'project:restore-recent',
  projectDeleteRecent: 'project:delete-recent',
  projectThumbnail: 'project:thumbnail',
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
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  settingsEvent: 'settings:event',
  pickFolder: 'settings:pick-folder',
  toolsStatus: 'tools:status',
  toolsEnsure: 'tools:ensure',
  toolsUpdate: 'tools:update',
  toolsFindUpdates: 'tools:find-updates',
  toolsEvent: 'tools:event',
  linksProbe: 'links:probe',
  linksEnqueue: 'links:enqueue',
  linksList: 'links:list',
  linksControl: 'links:control',
  linksEvent: 'links:event',
  musicSearch: 'music:search',
  musicFetch: 'music:fetch',
  musicWaveform: 'music:waveform',
  exportsEnqueue: 'exports:enqueue',
  exportsList: 'exports:list',
  exportsControl: 'exports:control',
  exportsEvent: 'exports:event',
  exportWorkerReady: 'export-worker:ready',
  exportWorkerJob: 'export-worker:job',
  exportWorkerCancel: 'export-worker:cancel',
  exportWorkerProgress: 'export-worker:progress',
  exportWorkerDone: 'export-worker:done',
  exportWorkerFail: 'export-worker:fail',
  contentGet: 'content:get',
  contentCheck: 'content:check',
  contentFindUpdates: 'content:find-updates',
  contentEvent: 'content:event',
  profilesList: 'profiles:list',
  profilesCreate: 'profiles:create',
  profilesSave: 'profiles:save',
  profilesDuplicate: 'profiles:duplicate',
  profilesRemove: 'profiles:remove',
  profilesAddAsset: 'profiles:add-asset',
  profilesAssetPath: 'profiles:asset-path',
  profilesReadAsset: 'profiles:read-asset',
  profilesPrune: 'profiles:prune',
  profilesExport: 'profiles:export',
  profilesImport: 'profiles:import',
  profilesEvent: 'profiles:event',
  templatesList: 'templates:list',
  templatesSave: 'templates:save',
  templatesRemove: 'templates:remove',
  benchConfig: 'bench:config',
  benchReport: 'bench:report',
} as const;

export type ProfileAssetKind = 'image' | 'video' | 'audio' | 'font';

export type ThemeSource = 'system' | 'dark' | 'light';

/** Folders Settings can open in Explorer. */
export type AppFolder = 'cache' | 'tools' | 'content' | 'licences' | 'downloads' | 'exports';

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

/** What this PC is made of, for Help → System info. No names, folders or other personal details. */
export interface SystemInfo {
  os: string;
  osBuild: string;
  arch: string;
  cpu: { model: string; cores: number; speedMhz: number };
  /** Bytes. */
  memory: { total: number; free: number; appUsed: number };
  gpus: Array<{ description: string; active: boolean }>;
  displays: Array<{ width: number; height: number; scale: number; refreshRate: number }>;
  /** Free space on the drive that holds the media cache, in bytes; null when unknown. */
  diskFree: number | null;
  /** Hardware video encoders the app found (per codec), empty until an export has tested them. */
  encoders: Record<string, string[]>;
  /** Seconds since the PC started. */
  uptime: number;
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

/** Background work on media after import: seek-friendly copies and cleaned-up sound. */
export type DerivedEvent =
  | { type: 'seek-progress'; fingerprint: string; fraction: number }
  | { type: 'seek-ready'; fingerprint: string; seek: MediaHandle }
  | { type: 'seek-error'; fingerprint: string; message: string }
  | { type: 'clean-progress'; fingerprint: string; key: string; fraction: number }
  | { type: 'clean-ready'; fingerprint: string; key: string; audio: MediaHandle }
  | { type: 'clean-error'; fingerprint: string; key: string; message: string };

export interface CacheInfo {
  path: string;
  sizeBytes: number;
}

export interface RecentProject {
  path: string;
  name: string;
  openedAt: string;
  missing: boolean;
  /** A small JPEG of the project, as a data URL, for the home screen. */
  thumbnail?: string;
  /** When it was put in the recycle bin; absent while it is in the recent list. */
  removedAt?: string;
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
  /** `overall` is how far the whole import has got, 0..1, and never goes backwards. */
  | (IngestEventBase & { type: 'progress'; stage: string; fraction: number; overall: number })
  | (IngestEventBase & { type: 'done'; result: IngestSummary })
  | (IngestEventBase & { type: 'error'; message: string })
  /** The import was stopped by the user; nothing was added and nothing is left in the cache. */
  | (IngestEventBase & { type: 'cancelled' });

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

export type ToolId = 'yt-dlp' | 'deno';

export interface ToolStatus {
  id: ToolId;
  name: string;
  purpose: string;
  licence: string;
  homepage: string;
  /** Installed release tag, or null when not installed. */
  version: string | null;
  path: string | null;
}

/** yt-dlp and Deno: what's installed and what the tools manager is doing. */
export interface ToolsStatus {
  tools: ToolStatus[];
  /** Both installed: link import can run. */
  ready: boolean;
  state: 'idle' | 'checking' | 'installing' | 'error';
  current: ToolId | null;
  /** 0..1 while downloading. */
  fraction: number | null;
  message: string | null;
  /** Last update check (ISO time), or null. */
  lastCheck: string | null;
}

export type LinkSite = 'youtube' | 'twitch' | 'kick' | 'soundcloud' | 'vimeo' | 'bandcamp' | 'mixcloud' | 'file';
export type LinkQuality = 'best' | '1080' | '720' | 'audio';

export interface LinkChapter {
  start: number;
  end: number;
  title: string;
}

/** YouTube "most replayed": how much each stretch is watched, 0..1. */
export interface LinkHeatPoint {
  start: number;
  end: number;
  value: number;
}

/** What a link points at (from yt-dlp), shown before downloading. */
export interface LinkProbe {
  url: string;
  site: LinkSite;
  id: string;
  title: string;
  uploader: string | null;
  durationSec: number | null;
  isLive: boolean;
  /** Data URL. */
  thumbnail: string | null;
  /** Video heights on offer, highest first. */
  heights: number[];
  hasAudio: boolean;
  chapters: LinkChapter[];
  heatmap: LinkHeatPoint[];
}

/** Where the browser looks: "free" is Openverse (every track has a licence you can filter on), "trending" is Audius (new and popular songs, mostly for listening). */
export type MusicService = 'free' | 'trending';
export type TrendingSort = 'week' | 'month' | 'newest';

/** One search of the music and sound-effect browser. */
export interface MusicSearchRequest {
  /** Default "free". */
  service?: MusicService;
  /** Empty is allowed for "trending" (the chart itself); "free" needs a word. */
  query: string;
  /** "trending" only: this week's chart, this month's, or the newest releases. Default "week". */
  sort?: TrendingSort;
  /** "trending" only: one genre, as the source names it (Electronic, Hip-Hop/Rap, Lo-Fi…). */
  genre?: string;
  kind: MusicKind;
  licence: LicenceFilter;
  duration: DurationFilter;
  /** From 1; the source returns at most 240 results (12 pages). */
  page: number;
}

/** A track found by a search. The file address stays in main: the renderer asks for a track by its id. */
export interface MusicTrack {
  id: string;
  title: string;
  creator?: string;
  creatorUrl?: string;
  /** Licence code (cc0, pdm, by, by-sa, by-nc, by-nd, by-nc-sa, by-nc-nd; arr and unknown for none) and version. */
  licence: string;
  licenceVersion?: string;
  licenceUrl?: string;
  /** Where it came from (jamendo, freesound, wikimedia_audio, audius…). */
  source: string;
  landingUrl?: string;
  durationMs: number;
  genres: string[];
  /** The artist allows reuse under some licence, so the track may go in a short. Otherwise it is for listening only. */
  canUse: boolean;
}

export interface MusicSearchResult {
  tracks: MusicTrack[];
  /** What the source found in all (before the length filter). */
  total: number;
  page: number;
  pageCount: number;
  /** Answered from the saved results of an earlier search. */
  cached: boolean;
}

/** A track downloaded into the music cache: the file, and the address the preview and import use. */
export interface MusicFile {
  id: string;
  path: string;
  url: string;
  name: string;
  /** False for a song that is for listening only: it can be played but not added to a project. */
  usable: boolean;
}

/** Why a request to the music source failed. */
export type MusicErrorCode = 'rate-limited' | 'offline' | 'bad-response' | 'not-found' | 'too-large' | 'blocked';

export interface LinkJob {
  id: string;
  url: string;
  site: LinkSite;
  title: string;
  thumbnail: string | null;
  quality: LinkQuality;
  /** Seconds into the video, or null for all of it. */
  section: { start: number; end: number } | null;
  state: 'queued' | 'downloading' | 'paused' | 'done' | 'error' | 'cancelled';
  fraction: number | null;
  speedBps: number | null;
  etaSec: number | null;
  stage: string | null;
  error: string | null;
  /** The saved file, once done. */
  path: string | null;
  /** Kept with the media in the project; chapters and heatmap are re-timed to the section. */
  meta: { uploader: string | null; durationSec: number | null; chapters: LinkChapter[]; heatmap: LinkHeatPoint[] };
}

export type LinkAction = 'pause' | 'resume' | 'cancel' | 'retry' | 'remove';

/** What the export window decodes for one media item (clipper-media: URLs only). */
export interface ExportMediaRef {
  kind: 'video' | 'audio' | 'image';
  videoUrl: string | null;
  audioUrl: string | null;
  /** Microseconds; null for stills. */
  durationMicros: number | null;
  peaks: { url: string; perSecond: number } | null;
  /** Cleaned copies of the sound, by the clean-up steps that made them (core cleanupKey). */
  cleaned: Record<string, string>;
}

/** One short to export, from the export dialog. */
export interface ExportRequest {
  short: Short;
  media: Record<string, ExportMediaRef>;
  projectName: string;
  /** 1-based position in the batch, for {index} in file names. */
  index: number;
  options: ExportOptions;
  /** Cover image frame, microseconds into the short; null for none. */
  coverMicros: number | null;
}

export interface ExportJob {
  id: string;
  shortName: string;
  format: ExportFormat;
  width: number;
  height: number;
  state: 'queued' | 'rendering' | 'finishing' | 'done' | 'error' | 'cancelled';
  /** 0..1 over the whole job. */
  fraction: number;
  /** What it is doing, e.g. "Rendering 45%". */
  phase: string | null;
  etaSec: number | null;
  /** Where the file goes. */
  path: string;
  coverPath: string | null;
  sizeBytes: number | null;
  /** Which encoder made the picture, e.g. "NVIDIA GPU". */
  encoder: string | null;
  elapsedMs: number | null;
  loudness: { measured: number; target: number } | null;
  error: string | null;
  /** A warning on a finished file (e.g. still over the target size). */
  note: string | null;
}

export type ExportAction = 'cancel' | 'remove';

/** A render job for the hidden export window. */
export interface ExportWork {
  id: string;
  short: Short;
  media: Record<string, ExportMediaRef>;
  /** H.264 picture to render, or null for sound only. */
  video: { width: number; height: number; fps: Rational; bitrate: number; hardware: boolean } | null;
  audio: boolean;
  /** Cover frame (microseconds) and its size, or null. */
  cover: { micros: number; width: number; height: number } | null;
}

export interface ExportWorkProgress {
  phase: 'audio' | 'video' | 'finishing';
  fraction: number;
}

export interface ExportWorkResult {
  /** H.264 MP4 without sound. */
  video: ArrayBuffer | null;
  audioWav: ArrayBuffer | null;
  cover: ArrayBuffer | null;
  hardwareEncoder: boolean;
  /** Where the render time went (for the log). */
  timing: string | null;
}

/** A content pack in use (SPEC §9.4). */
export interface ContentPackInfo {
  id: string;
  name: string;
  version: number;
  description: string;
  source: 'built-in' | 'downloaded';
  counts: { textPresets: number; effectPresets: number; looks: number; safeZones: number };
}

/** The content packs in use and what the daily update check is doing. */
/** Something with a newer version on offer (a link tool or a content pack): what it is, what is here and what is there. */
export interface UpdateOffer {
  id: string;
  name: string;
  from: string;
  to: string;
}

export interface ContentState {
  /** Newest usable version of each pack, built-in first (later packs win on equal ids). */
  packs: ContentPack[];
  info: ContentPackInfo[];
  state: 'idle' | 'checking' | 'error';
  message: string | null;
  lastCheck: string | null;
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
    openFolder(folder: AppFolder): Promise<void>;
    /** Versions, graphics, tools, content and settings as text, without folders or file names. */
    diagnostics(): Promise<string>;
    systemInfo(): Promise<SystemInfo>;
    setTheme(source: ThemeSource): Promise<void>;
    /** Zooms the whole interface (1 = normal). */
    setZoom(factor: number): void;
    revealPath(path: string): Promise<void>;
  };
  media: {
    pick(): Promise<string[]>;
    /** Paths of media files dropped on the window (from Explorer), allowed for import. */
    droppedPaths(files: File[]): Promise<string[]>;
    ingest(paths: string[]): Promise<string>;
    onIngestEvent(listener: (event: IngestEvent) => void): () => void;
    /** Stops an import: one file of it (by its index) or, with no index, every file that has not finished. */
    cancelIngest(jobId: string, index?: number): Promise<void>;
    onDerivedEvent(listener: (event: DerivedEvent) => void): () => void;
    /** Makes a noise-reduced copy of an imported file's sound in the background (see DerivedEvent). */
    cleanAudio(fingerprint: string, steps: CleanupStep[]): Promise<void>;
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
    /** Puts a project in the recycle bin (its file is not touched). */
    removeRecent(path: string): Promise<void>;
    /** Takes projects out of the recycle bin and back into the recent list. */
    restoreRecent(paths: string[]): Promise<void>;
    /** Deletes binned projects for good: their files go to the system's recycle bin. */
    deleteRecent(paths: string[]): Promise<void>;
    /** Keeps a picture of a recent project for the home screen. */
    setThumbnail(path: string, dataUrl: string): Promise<void>;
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
  settings: {
    get(): Promise<Settings>;
    /** Saves the given keys; returns all settings. */
    update(patch: Partial<Settings>): Promise<Settings>;
    onChange(listener: (settings: Settings) => void): () => void;
    /** Picks the downloads or export folder in a dialog and saves it. Null when cancelled. */
    pickFolder(kind: 'downloads' | 'export'): Promise<string | null>;
  };
  tools: {
    status(): Promise<ToolsStatus>;
    /** Installs missing tools (first link import). */
    ensure(): Promise<ToolsStatus>;
    /** Checks for newer releases and installs them. */
    update(): Promise<ToolsStatus>;
    /** Which installed tools have a newer release (nothing is installed). */
    findUpdates(): Promise<UpdateOffer[]>;
    onStatus(listener: (status: ToolsStatus) => void): () => void;
  };
  links: {
    probe(url: string): Promise<LinkProbe>;
    /** Queues a download of a link looked up with probe(). */
    enqueue(url: string, quality: LinkQuality, section: { start: number; end: number } | null): Promise<LinkJob>;
    list(): Promise<LinkJob[]>;
    control(id: string, action: LinkAction): Promise<void>;
    onJobs(listener: (jobs: LinkJob[]) => void): () => void;
  };
  music: {
    search(request: MusicSearchRequest): Promise<MusicSearchResult>;
    /** Downloads a track found by search() into the music cache (once) and allows it for preview and import. */
    fetch(id: string): Promise<MusicFile>;
    /** The loudness outline of a track (about 100 bars, 0 to 1), from the source, without downloading it. */
    waveform(id: string): Promise<number[]>;
  };
  exports: {
    /** Queues shorts for export; they render in a hidden window while you keep editing. */
    enqueue(requests: ExportRequest[]): Promise<ExportJob[]>;
    list(): Promise<ExportJob[]>;
    control(id: string, action: ExportAction): Promise<void>;
    onJobs(listener: (jobs: ExportJob[]) => void): () => void;
  };
  content: {
    get(): Promise<ContentState>;
    /** Checks for new packs now (Settings → "Check now"). */
    check(): Promise<ContentState>;
    /** Which packs have a newer version on the server (nothing is installed). */
    findUpdates(): Promise<UpdateOffer[]>;
    onChange(listener: (state: ContentState) => void): () => void;
  };
  profiles: {
    list(): Promise<Profile[]>;
    create(name: string): Promise<Profile>;
    save(profile: Profile): Promise<Profile>;
    duplicate(id: string): Promise<Profile>;
    remove(id: string): Promise<void>;
    /** Opens a file dialog and copies the chosen file into the profile; its relative path, or null if cancelled. */
    addAsset(id: string, kind: ProfileAssetKind): Promise<string | null>;
    /** Absolute path of one of the profile's files, allowed for import into a project. */
    assetPath(id: string, rel: string): Promise<string>;
    readAsset(id: string, rel: string): Promise<ArrayBuffer>;
    /** Deletes the profile's files it no longer uses. */
    prune(id: string): Promise<void>;
    /** Saves the profile as a .clipprofile (asks where); the file path, or null if cancelled. */
    exportFile(id: string): Promise<string | null>;
    /** Asks for a .clipprofile and installs it; the new profile, or null if cancelled. */
    importFile(): Promise<Profile | null>;
    onChange(listener: (profiles: Profile[]) => void): () => void;
  };
  /** Templates the user saved from their own shorts. */
  templates: {
    list(): Promise<Template[]>;
    save(template: Template): Promise<Template>;
    remove(id: string): Promise<void>;
  };
  /** Only for the hidden export window. */
  exportWorker: {
    ready(): Promise<void>;
    onJob(listener: (work: ExportWork) => void): () => void;
    onCancel(listener: (id: string) => void): () => void;
    progress(id: string, progress: ExportWorkProgress): Promise<void>;
    done(id: string, result: ExportWorkResult): Promise<void>;
    fail(id: string, message: string): Promise<void>;
  };
  bench: {
    getConfig(): Promise<BenchConfig | null>;
    report(result: unknown): Promise<void>;
  };
}

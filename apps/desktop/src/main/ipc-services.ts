import { EXPORT_FORMAT_IDS, PLATFORM_PRESETS, ShortSchema, TRENDING_GENRES } from '@clipper/core';
import { trimCache, type ContentStore, type ToolManager } from '@clipper/media';
import { app, BrowserWindow, dialog, ipcMain, screen, shell } from 'electron';
import { cpus, freemem, homedir, release, totalmem, uptime, version as osVersion } from 'node:os';
import { mkdir, readFile, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  IPC,
  type ExportJob,
  type ExportRequest,
  type ExportWorkResult,
  type GifFile,
  type LinkJob,
  type MusicFile,
  type SystemInfo,
  type ToolsStatus,
} from '../shared/ipc';
import type { Settings } from '../shared/settings';
import { contentCacheDir, createContentStore } from './content';
import { diagnosticsText } from './diagnostics';
import { gpuSummary } from './ipc';
import { log } from './logging';
import { cacheDir, ffmpegAvailable, ffmpegPath, localDataDir, repoRoot } from './paths';
import { AUDIUS_URL, AudiusClient } from './audius';
import { MusicError, OPENVERSE_URL, OpenverseClient } from './openverse';
import { convertWithFfmpeg, GifClient } from './gifs';
import { folderSize } from './projects';
import { toolsDir } from './tools-manager';
import { devDialogs } from './dev-dialogs';
import { ExportQueue } from './export-queue';
import { handle } from './ipc-handle';
import { LinkImporter } from './link-import';
import type { MediaRegistry } from './media-registry';
import { SettingsStore } from './settings';
import { createToolsManager } from './tools-manager';
import { setUpdateChannel } from './updater';
import { isTrustedSender } from './window';

interface ServiceDeps {
  getWindow: () => BrowserWindow | null;
  registry: MediaRegistry;
}

export interface Services {
  settings: SettingsStore;
  tools: ToolManager;
  links: LinkImporter;
  exports: ExportQueue;
  content: ContentStore;
  music: { free: OpenverseClient; trending: AudiusClient };
}

/** Where link downloads go unless the user picked a folder. */
export function defaultDownloadsFolder(): string {
  return join(app.getPath('videos'), 'The Clipper');
}

/** Where exports go unless the user picked a folder. */
export function defaultExportFolder(): string {
  return join(app.getPath('videos'), 'The Clipper', 'Exports');
}

const mediaUrl = z.string().max(500).startsWith('clipper-media://');
const ExportMediaRefSchema = z.object({
  kind: z.enum(['video', 'audio', 'image']),
  videoUrl: mediaUrl.nullable(),
  audioUrl: mediaUrl.nullable(),
  durationMicros: z.number().nonnegative().nullable(),
  peaks: z.object({ url: mediaUrl, perSecond: z.number().positive() }).nullable(),
  cleaned: z.record(z.string().max(200), mediaUrl),
});
const ExportOptionsSchema = z.object({
  preset: z.enum(PLATFORM_PRESETS.map((p) => p.id) as [string, ...string[]]),
  format: z.enum(EXPORT_FORMAT_IDS as [string, ...string[]]),
  resolution: z.enum(['360', '480', '720', '1080', '1440', '2160', 'custom']),
  customWidth: z.number().int().min(16).max(7680),
  fps: z.enum(['match', '10', '12', '15', '20', '24', '25', '30', '50', '60']),
  quality: z.number().int().min(0).max(4),
  targetSizeMb: z.number().min(1).max(100_000).nullable(),
  normalizeLoudness: z.boolean(),
  cover: z.enum(['none', 'start', 'middle', 'playhead']),
  hardware: z.boolean(),
});
const ExportRequestSchema = z.object({
  short: ShortSchema,
  media: z.record(z.string().min(1).max(100), ExportMediaRefSchema),
  projectName: z.string().max(300),
  index: z.number().int().min(1).max(9999),
  options: ExportOptionsSchema,
  coverMicros: z.number().nonnegative().nullable(),
});

/** Settings, the yt-dlp/Deno tools manager, link import and the export queue. */
export function registerServices({ getWindow, registry }: ServiceDeps): Services {
  const send = (channel: string, payload: unknown): void => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  const settings = new SettingsStore();
  // Nothing uses the cache yet: trim it to the limit, oldest media first, and drop leftover scratch files.
  void trimCache(cacheDir(), settings.get().cacheLimitGb * 1024 ** 3, { keep: ['link-jobs'], scratch: ['export-tmp', 'link-probe'] })
    .then((r) => {
      if (r.removed.length) log.info(`cache: trimmed ${r.removed.length} entries, ${(r.freedBytes / 1024 ** 2).toFixed(0)} MB freed`);
    })
    .catch((err: unknown) => log.warn('cache: trim failed', err));
  settings.onChange((s, changed) => {
    send(IPC.settingsEvent, s);
    if (changed.includes('updateChannel')) setUpdateChannel(s.updateChannel);
  });
  setUpdateChannel(settings.get().updateChannel);

  const tools = createToolsManager(
    (status: ToolsStatus) => send(IPC.toolsEvent, status),
    () => settings.get().toolsAutoUpdate,
  );
  tools.startSchedule();

  // Content packs go to every window: the editor and the hidden export window draw the same looks.
  const content = createContentStore(
    (snapshot) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(IPC.contentEvent, snapshot);
    },
    () => settings.get().contentAutoUpdate,
  );
  content.startSchedule();

  const downloadsFolder = (): string => settings.get().downloadsFolder ?? defaultDownloadsFolder();
  const links = new LinkImporter({
    registry,
    tools: () => tools.paths(),
    downloadsFolder,
    emit: (jobs: LinkJob[]) => send(IPC.linksEvent, jobs),
  });

  const exportFolder = (): string => settings.get().exportFolder ?? defaultExportFolder();
  const exports = new ExportQueue({
    registry,
    folder: exportFolder,
    pattern: () => settings.get().exportPattern,
    emit: (jobs: ExportJob[]) => send(IPC.exportsEvent, jobs),
  });

  // ---------------------------------------------------------------- settings
  handle(IPC.settingsGet, () => settings.get());
  handle(IPC.settingsUpdate, (_e, patch: unknown) => {
    // Folders are only set through the folder dialog.
    const p = z.record(z.string(), z.unknown()).parse(patch);
    if ('downloadsFolder' in p && p['downloadsFolder'] !== null) throw new Error('Pick folders with the folder dialog');
    if ('exportFolder' in p && p['exportFolder'] !== null) throw new Error('Pick folders with the folder dialog');
    return settings.update(p);
  });
  handle(IPC.pickFolder, async (_e, kind: unknown): Promise<string | null> => {
    const which = z.enum(['downloads', 'export']).parse(kind);
    const current = which === 'downloads' ? downloadsFolder() : exportFolder();
    const picked = await pickFolder(getWindow(), which === 'downloads' ? 'Folder for downloaded videos' : 'Folder for exports', current);
    if (!picked) return null;
    await mkdir(picked, { recursive: true });
    const patch: Partial<Settings> = which === 'downloads' ? { downloadsFolder: picked } : { exportFolder: picked };
    await settings.update(patch);
    return picked;
  });

  // ---------------------------------------------------------------- settings screen
  handle(IPC.appOpenFolder, async (_e, which: unknown) => {
    const folder = z.enum(['cache', 'tools', 'content', 'licences', 'downloads', 'exports']).parse(which);
    const path = {
      cache: cacheDir,
      tools: toolsDir,
      content: contentCacheDir,
      // Font licences ship in resources/licenses; FFmpeg's sits next to ffmpeg.exe.
      licences: () => (app.isPackaged ? join(process.resourcesPath, 'licenses') : join(repoRoot(), 'resources', 'fonts')),
      downloads: downloadsFolder,
      exports: exportFolder,
    }[folder]();
    await mkdir(path, { recursive: true }).catch(() => undefined);
    const error = await shell.openPath(path);
    if (error) throw new Error(error);
  });
  handle(IPC.appDiagnostics, async () =>
    diagnosticsText({
      app: {
        version: app.getVersion(),
        packaged: app.isPackaged,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        os: `Windows ${release()}`,
        arch: process.arch,
      },
      gpu: await gpuSummary(),
      ffmpegFound: ffmpegAvailable(),
      encoders: await exports.testedEncoders(),
      settings: settings.get(),
      tools: await tools.getStatus(),
      content: await content.getSnapshot(),
      cacheBytes: await folderSize(cacheDir()),
      exports: exports.list(),
      home: homedir(),
    }),
  );

  handle(IPC.appSystemInfo, async (): Promise<SystemInfo> => {
    const cpu = cpus();
    const gpu = await gpuSummary();
    const memory = await process.getProcessMemoryInfo();
    const free = await statfs(cacheDir()).then(
      (s) => Number(s.bavail) * Number(s.bsize),
      () => null,
    );
    return {
      os: osVersion() || 'Windows',
      osBuild: release(),
      arch: process.arch,
      cpu: { model: (cpu[0]?.model ?? 'Unknown').replace(/\s+/g, ' ').trim(), cores: cpu.length, speedMhz: cpu[0]?.speed ?? 0 },
      memory: { total: totalmem(), free: freemem(), appUsed: (memory.private ?? memory.residentSet ?? 0) * 1024 },
      gpus: gpu.devices,
      displays: screen.getAllDisplays().map((d) => ({
        width: Math.round(d.size.width * d.scaleFactor),
        height: Math.round(d.size.height * d.scaleFactor),
        scale: d.scaleFactor,
        refreshRate: d.displayFrequency,
      })),
      diskFree: free,
      encoders: await exports.testedEncoders(),
      uptime: uptime(),
    };
  });

  // ---------------------------------------------------------------- content packs
  handle(IPC.contentGet, () => content.getSnapshot());
  handle(IPC.contentCheck, async () => {
    await content.check();
    return content.getSnapshot();
  });

  // ---------------------------------------------------------------- tools
  handle(IPC.toolsStatus, () => tools.getStatus());
  handle(IPC.toolsEnsure, async () => {
    await tools.ensure();
    return tools.getStatus();
  });
  handle(IPC.toolsUpdate, async () => {
    await tools.update();
    return tools.getStatus();
  });

  // ---------------------------------------------------------------- music and sound effects
  // Test servers stand in for the sources only in an unpackaged development run.
  const testFree = app.isPackaged ? undefined : process.env['CLIPPER_OPENVERSE_URL'];
  const testTrending = app.isPackaged ? undefined : process.env['CLIPPER_AUDIUS_URL'];
  const musicDir = join(localDataDir(), 'music');
  const free = new OpenverseClient({ dir: musicDir, baseUrl: testFree ?? OPENVERSE_URL, allowLocal: !!testFree });
  const trending = new AudiusClient({ dir: musicDir, baseUrl: testTrending ?? AUDIUS_URL, allowLocal: !!testTrending });
  // Songs that were only listened to don't stay on the disk.
  void trending.clearPreviews();
  const music = { free, trending };
  /** Errors reach the renderer as their message only, so say it in words. */
  const plain = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      if (err instanceof MusicError) throw new Error(err.message, { cause: err });
      throw err;
    }
  };
  /** The source a track id belongs to: Audius ids start "audius:", Openverse ones are UUIDs. */
  const trackId = z.string().regex(/^(?:audius:[A-Za-z0-9]{3,16}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  const sourceOf = (id: string): OpenverseClient => (id.startsWith('audius:') ? trending : free);
  const searchRequest = z
    .object({
      service: z.enum(['free', 'trending']).optional(),
      query: z.string().trim().max(100),
      sort: z.enum(['week', 'month', 'newest']).optional(),
      genre: z.enum(TRENDING_GENRES as [string, ...string[]]).optional(),
      kind: z.enum(['music', 'sfx']),
      licence: z.enum(['safe', 'commercial', 'any']),
      duration: z.enum(['any', 'short', 'medium', 'long']),
      page: z.number().int().min(1).max(12),
    })
    // The free library needs a word to look for; the chart doesn't.
    .refine((r) => r.service === 'trending' || r.query.length > 0, { message: 'Type what to search for.' });
  handle(IPC.musicSearch, (_e, request: unknown) =>
    plain(() => {
      const r = searchRequest.parse(request);
      return (r.service === 'trending' ? music.trending : music.free).search(r);
    }),
  );
  handle(IPC.musicFetch, (_e, id: unknown) =>
    plain(async (): Promise<MusicFile> => {
      const track = trackId.parse(id);
      const source = sourceOf(track);
      const path = await source.download(track);
      // A song that is only for listening gets a playback address and nothing more: it can't be imported.
      if (source.usable(track)) registry.allow(path);
      const file = registry.register(path);
      return { id: track, path, url: file.url, name: file.name, usable: source.usable(track) };
    }),
  );
  handle(IPC.musicWaveform, (_e, id: unknown) =>
    plain(() => {
      const track = trackId.parse(id);
      return sourceOf(track).waveform(track);
    }),
  );

  // ---------------------------------------------------------------- GIFs
  // The GIF source has its own test address, so a run of the checks sees the real library (or none) and not the music stand-in.
  const gifTest = app.isPackaged ? undefined : process.env['CLIPPER_GIF_URL'];
  const gifs = new GifClient({
    dir: join(localDataDir(), 'gifs'),
    baseUrl: gifTest ?? OPENVERSE_URL,
    allowLocal: !!gifTest,
    convert: (input, output) => convertWithFfmpeg(ffmpegPath(), input, output),
  });
  const gifId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  handle(IPC.gifSearch, (_e, query: unknown, page: unknown) =>
    plain(() => gifs.search(z.string().trim().min(1).max(100).parse(query), z.number().int().min(1).max(12).parse(page))),
  );
  handle(IPC.gifThumb, async (_e, id: unknown): Promise<string> => {
    const file = await gifs.thumbnail(gifId.parse(id));
    if (!file) return '';
    const bytes = await readFile(file);
    const type = bytes[0] === 0x89 ? 'image/png' : bytes[0] === 0x47 ? 'image/gif' : bytes[0] === 0x52 ? 'image/webp' : 'image/jpeg';
    return `data:${type};base64,${bytes.toString('base64')}`;
  });
  handle(IPC.gifFetch, (_e, id: unknown) =>
    plain(async (): Promise<GifFile> => {
      const gif = gifId.parse(id);
      const r = await gifs.fetch(gif);
      registry.allow(r.path);
      return { id: gif, path: r.path, name: r.name, credit: r.credit };
    }),
  );

  // ---------------------------------------------------------------- links
  handle(IPC.linksProbe, (_e, url: unknown) => links.probe(z.string().min(8).max(2000).parse(url)));
  handle(IPC.linksEnqueue, (_e, url: unknown, quality: unknown, section: unknown) =>
    links.enqueue(
      z.string().min(8).max(2000).parse(url),
      z.enum(['best', '1080', '720', 'audio']).parse(quality),
      z.object({ start: z.number().nonnegative().finite(), end: z.number().positive().finite() }).nullable().parse(section),
    ),
  );
  handle(IPC.linksList, () => links.list());
  handle(IPC.linksControl, (_e, id: unknown, action: unknown) =>
    links.control(z.string().min(1).max(100).parse(id), z.enum(['pause', 'resume', 'cancel', 'retry', 'remove']).parse(action)),
  );

  // ---------------------------------------------------------------- exports
  handle(IPC.exportsEnqueue, (_e, requests: unknown) =>
    exports.enqueue(z.array(ExportRequestSchema).min(1).max(100).parse(requests) as ExportRequest[]),
  );
  handle(IPC.exportsList, () => exports.list());
  handle(IPC.exportsControl, (_e, id: unknown, action: unknown) =>
    exports.control(z.string().min(1).max(100).parse(id), z.enum(['cancel', 'remove']).parse(action)),
  );

  // Messages from the hidden export window only.
  const fromWorker = <A extends unknown[]>(channel: string, fn: (...args: A) => void): void => {
    ipcMain.handle(channel, (event, ...args) => {
      if (!isTrustedSender(event.senderFrame?.url) || !exports.isWorker(event.sender)) throw new Error('Untrusted sender');
      fn(...(args as A));
    });
  };
  const jobId = z.string().min(1).max(100);
  const buffer = z.instanceof(ArrayBuffer).nullable();
  fromWorker(IPC.exportWorkerReady, () => exports.workerReadyNow());
  fromWorker(IPC.exportWorkerProgress, (id: unknown, p: unknown) =>
    exports.workerProgress(
      jobId.parse(id),
      z.object({ phase: z.enum(['audio', 'video', 'finishing']), fraction: z.number().min(0).max(1) }).parse(p),
    ),
  );
  fromWorker(IPC.exportWorkerDone, (id: unknown, result: unknown) =>
    exports.workerDone(
      jobId.parse(id),
      z
        .object({ video: buffer, audioWav: buffer, cover: buffer, hardwareEncoder: z.boolean(), timing: z.string().max(500).nullable() })
        .parse(result) as ExportWorkResult,
    ),
  );
  fromWorker(IPC.exportWorkerFail, (id: unknown, message: unknown) =>
    exports.workerFail(jobId.parse(id), z.string().max(4000).parse(message)),
  );

  return { settings, tools, links, exports, content, music };
}

async function pickFolder(win: BrowserWindow | null, title: string, defaultPath: string): Promise<string | null> {
  if (devDialogs.folder) return devDialogs.folder;
  const options: Electron.OpenDialogOptions = { title, defaultPath, properties: ['openDirectory', 'createDirectory'] };
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

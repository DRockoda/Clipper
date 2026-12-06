import { ingestFile, parseFfprobeJson, probeArgs, runProcess, type IngestResult } from '@clipper/media';
import { app, dialog, ipcMain, nativeTheme, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { IPC, type AppInfo, type BenchConfig, type GpuSummary, type IngestEvent, type IngestSummary, type SavedFile } from '../shared/ipc';
import type { BenchArgs } from './bench';
import { log } from './logging';
import type { MediaRegistry } from './media-registry';
import { cacheDir, ffmpegAvailable, ffmpegPath, ffprobePath, logsDir } from './paths';
import { checkForUpdates, getUpdaterStatus, installUpdate } from './updater';
import { isTrustedSender, syncTitleBar } from './window';

const MEDIA_EXTENSIONS = [
  'mp4',
  'mov',
  'mkv',
  'webm',
  'avi',
  'wmv',
  'flv',
  'm4v',
  'mpg',
  'mpeg',
  'ts',
  'mts',
  'm2ts',
  '3gp',
  'ogv',
  'mxf',
  'mp3',
  'wav',
  'aac',
  'm4a',
  'flac',
  'ogg',
  'opus',
  'wma',
  'aiff',
  'aif',
  'ac3',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'tif',
  'tiff',
];

interface IpcDeps {
  getWindow: () => BrowserWindow | null;
  registry: MediaRegistry;
  bench: BenchArgs | null;
}

/** Wraps a handler: rejects messages that don't come from our renderer. */
function handle<A extends unknown[], R>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: A) => R | Promise<R>): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event.senderFrame?.url)) {
      log.warn(`blocked IPC ${channel} from ${event.senderFrame?.url}`);
      throw new Error('Untrusted sender');
    }
    return fn(event, ...(args as A));
  });
}

export function registerIpc({ getWindow, registry, bench }: IpcDeps): void {
  // ---------------------------------------------------------------- app
  handle(IPC.appInfo, async (): Promise<AppInfo> => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
    userDataDir: app.getPath('userData'),
    cacheDir: cacheDir(),
    logsDir: logsDir(),
    ffmpegFound: ffmpegAvailable(),
    gpu: await gpuSummary(),
  }));

  handle(IPC.openLogs, async () => {
    await mkdir(logsDir(), { recursive: true });
    await shell.openPath(logsDir());
  });

  handle(IPC.setTheme, (_e, source: unknown) => {
    const parsed = z.enum(['system', 'dark', 'light']).parse(source);
    nativeTheme.themeSource = parsed;
    const win = getWindow();
    if (win) syncTitleBar(win);
  });

  handle(IPC.revealPath, (_e, path: unknown) => {
    const p = z.string().min(1).parse(path);
    if (!registry.isAllowed(p)) throw new Error('Unknown path');
    shell.showItemInFolder(p);
  });

  // ---------------------------------------------------------------- media
  handle(IPC.pickMedia, async () => {
    const win = getWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Import media',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Video, audio and images', extensions: MEDIA_EXTENSIONS },
        { name: 'All files', extensions: ['*'] },
      ],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled) return [];
    for (const p of result.filePaths) registry.allow(p);
    return result.filePaths;
  });

  handle(IPC.ingest, (event, paths: unknown) => {
    const list = z.array(z.string().min(1)).max(200).parse(paths);
    const blocked = list.filter((p) => !registry.isAllowed(p));
    if (blocked.length) throw new Error(`Not allowed: ${blocked.map((p) => basename(p)).join(', ')}`);
    const jobId = randomUUID();
    const sender = event.sender;
    const send = (e: IngestEvent): void => {
      if (!sender.isDestroyed()) sender.send(IPC.ingestEvent, e);
    };
    void (async () => {
      for (const [index, path] of list.entries()) {
        const name = basename(path);
        try {
          const result = await ingestFile(path, { ffmpeg: ffmpegPath(), ffprobe: ffprobePath() }, cacheDir(), {
            onProgress: (p) => send({ jobId, index, name, type: 'progress', stage: p.stage, fraction: p.fraction }),
          });
          send({ jobId, index, name, type: 'done', result: summarize(result, registry) });
          log.info(`ingest ${name}: ${result.plan.action}${result.fromCache ? ' (cached)' : ''}`);
        } catch (err) {
          log.warn(`ingest failed for ${name}`, err);
          send({ jobId, index, name, type: 'error', message: err instanceof Error ? err.message : String(err) });
        }
      }
    })();
    return jobId;
  });

  handle(IPC.saveExport, async (_e, request: unknown): Promise<SavedFile | null> => {
    const { suggestedName, data } = z.object({ suggestedName: z.string().min(1).max(200), data: z.instanceof(ArrayBuffer) }).parse(request);
    const safeName = suggestedName.replace(/[<>:"/\\|?*]/g, '_');
    let target: string;
    if (bench) {
      await mkdir(bench.outDir, { recursive: true });
      target = join(bench.outDir, safeName);
    } else {
      const win = getWindow();
      const options: Electron.SaveDialogOptions = {
        title: 'Save export',
        defaultPath: join(app.getPath('videos'), safeName),
        filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
      };
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return null;
      target = result.filePath;
    }
    await writeFile(target, Buffer.from(data));
    registry.allow(target);
    registry.register(target);
    return { path: target, sizeBytes: (await stat(target)).size, verify: await verifyVideo(target) };
  });

  // ---------------------------------------------------------------- updater
  handle(IPC.updaterGet, () => getUpdaterStatus());
  handle(IPC.updaterCheck, () => checkForUpdates());
  handle(IPC.updaterInstall, () => installUpdate());

  // ---------------------------------------------------------------- bench
  handle(IPC.benchConfig, (): BenchConfig | null => {
    if (!bench) return null;
    for (const p of [...bench.media, ...(bench.seekMedia ? [bench.seekMedia] : [])]) registry.allow(p);
    return {
      tests: bench.tests,
      layers: bench.media.map((p) => registry.register(p)),
      seekMedia: bench.seekMedia ? registry.register(bench.seekMedia) : null,
      playbackSeconds: bench.playbackSeconds,
      exportSeconds: bench.exportSeconds,
      label: bench.label,
    };
  });

  handle(IPC.benchReport, async (_e, result: unknown) => {
    if (!bench) return;
    await mkdir(bench.outDir, { recursive: true });
    const report = {
      label: bench.label,
      gpuMode: bench.gpu,
      at: new Date().toISOString(),
      app: { version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome },
      gpu: await gpuSummary(),
      result,
    };
    const file = join(bench.outDir, `bench-${bench.label}.json`);
    await writeFile(file, JSON.stringify(report, null, 2));
    log.info(`bench report written to ${file}`);
    setTimeout(() => app.quit(), 200);
  });
}

function summarize(r: IngestResult, registry: MediaRegistry): IngestSummary {
  const v = r.probe.video;
  // Report the size as displayed (phones store portrait video sideways plus a rotation flag).
  const sideways = v?.rotation === 90 || v?.rotation === 270;
  return {
    source: registry.register(r.source),
    playable: registry.register(r.playablePath, basename(r.source)),
    kind: r.plan.kind,
    action: r.plan.action,
    audio: r.plan.audio,
    reasons: r.plan.reasons,
    needsDecodeCheck: r.plan.needsDecodeCheck,
    proxyRecommended: r.plan.proxyRecommended,
    durationSec: r.probe.durationSec,
    width: (sideways ? v?.height : v?.width) ?? null,
    height: (sideways ? v?.width : v?.height) ?? null,
    videoCodec: v?.codec ?? null,
    audioCodec: r.probe.audio?.codec ?? null,
    fromCache: r.fromCache,
    timingsMs: r.timingsMs as Record<string, number>,
  };
}

async function verifyVideo(path: string): Promise<SavedFile['verify']> {
  if (!ffmpegAvailable()) return null;
  try {
    const { stdout } = await runProcess(ffprobePath(), probeArgs(path), { captureStdout: true });
    const probe = parseFfprobeJson(JSON.parse(stdout.toString('utf8')));
    return {
      durationSec: probe.durationSec,
      frames: probe.video?.frameCount ?? null,
      codec: probe.video?.codec ?? null,
      width: probe.video?.width ?? null,
      height: probe.video?.height ?? null,
    };
  } catch (err) {
    log.warn('verify export failed', err);
    return null;
  }
}

async function gpuSummary(): Promise<GpuSummary> {
  const featureStatus = app.getGPUFeatureStatus() as unknown as Record<string, string>;
  try {
    const info = (await app.getGPUInfo('basic')) as {
      gpuDevice?: Array<{ vendorId: number; deviceId: number; active: boolean; driverVendor?: string; deviceString?: string }>;
    };
    const devices = (info.gpuDevice ?? []).map((d) => ({
      description: d.deviceString || `${d.driverVendor ?? 'GPU'} ${d.vendorId.toString(16)}:${d.deviceId.toString(16)}`,
      active: d.active,
    }));
    return { devices, featureStatus };
  } catch {
    return { devices: [], featureStatus };
  }
}

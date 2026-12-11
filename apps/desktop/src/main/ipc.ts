import { CLEANUP_TYPES, cleanupSteps } from '@clipper/core';
import {
  ingestFile,
  isIngestCancelled,
  loudnessFilter,
  measureLoudness,
  parseFfprobeJson,
  probeArgs,
  runProcess,
  SHORTS_LOUDNESS,
  type IngestResult,
} from '@clipper/media';
import { app, dialog, nativeTheme, shell, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import {
  IPC,
  type AppInfo,
  type BenchConfig,
  type CacheInfo,
  type GpuSummary,
  type IngestEvent,
  type IngestSummary,
  type SavedFile,
} from '../shared/ipc';
import type { BenchArgs } from './bench';
import { DerivedJobs } from './derived-jobs';
import { captureRequest } from './dev-capture';
import { devDialogs } from './dev-dialogs';
import { handle } from './ipc-handle';
import { log } from './logging';
import { isMediaPath, MEDIA_EXTENSIONS } from './media-extensions';
import type { MediaRegistry } from './media-registry';
import { cacheDir, ffmpegAvailable, ffmpegPath, ffprobePath, logsDir } from './paths';
import { presetKindSchema, PresetStore } from './presets';
import { folderSize } from './projects';
import { checkForUpdates, getUpdaterStatus, installUpdate } from './updater';
import { syncTitleBar } from './window';

interface IpcDeps {
  getWindow: () => BrowserWindow | null;
  registry: MediaRegistry;
  bench: BenchArgs | null;
}

const tools = (): { ffmpeg: string; ffprobe: string } => ({ ffmpeg: ffmpegPath(), ffprobe: ffprobePath() });

export function registerIpc({ getWindow, registry, bench }: IpcDeps): { derived: DerivedJobs } {
  const derived = new DerivedJobs({
    tools,
    cacheRoot: cacheDir,
    registry,
    emit: (event) => {
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send(IPC.derivedEvent, event);
    },
  });

  /** Imported files this session, by fingerprint (derived jobs need their paths). */
  const ingested = new Map<string, IngestResult>();
  /** Running imports: one AbortController per file, so a file (or all) can be cancelled. */
  const ingestJobs = new Map<
    string,
    { controllers: AbortController[]; started: boolean[]; names: string[]; send: (e: IngestEvent) => void }
  >();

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
    devCapture: captureRequest() !== null,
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
    if (devDialogs.nextPick) {
      const picked = devDialogs.nextPick;
      devDialogs.nextPick = null;
      for (const p of picked) registry.allow(p);
      return picked;
    }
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

  // Files dropped from Explorer. Only media files, and only ones that exist.
  handle(IPC.allowDropped, async (_event, paths: unknown) => {
    const list = z.array(z.string().min(1)).max(200).parse(paths).filter(isMediaPath);
    const allowed: string[] = [];
    for (const p of list) {
      const info = await stat(p).catch(() => null);
      if (!info?.isFile()) continue;
      registry.allow(p);
      allowed.push(p);
    }
    return allowed;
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
    const controllers = list.map(() => new AbortController());
    const started = list.map(() => false);
    ingestJobs.set(jobId, { controllers, started, names: list.map((p) => basename(p)), send });
    void (async () => {
      for (const [index, path] of list.entries()) {
        const name = basename(path);
        const signal = controllers[index]!.signal;
        // Cancelled while it was waiting its turn: the cancel request already said so.
        if (signal.aborted) continue;
        started[index] = true;
        try {
          const result = await ingestFile(path, tools(), cacheDir(), {
            signal,
            onProgress: (p) => send({ jobId, index, name, type: 'progress', stage: p.stage, fraction: p.fraction, overall: p.overall }),
          });
          ingested.set(result.fingerprint, result);
          const seekPending = derived.enqueue(result);
          send({ jobId, index, name, type: 'done', result: summarize(result, registry, seekPending) });
          log.info(`ingest ${name}: ${result.plan.action}${result.fromCache ? ' (cached)' : ''}`);
        } catch (err) {
          if (isIngestCancelled(err)) {
            log.info(`ingest ${name}: cancelled`);
            send({ jobId, index, name, type: 'cancelled' });
            continue;
          }
          log.warn(`ingest failed for ${name}`, err);
          send({ jobId, index, name, type: 'error', message: err instanceof Error ? err.message : String(err) });
        }
      }
      ingestJobs.delete(jobId);
    })();
    return jobId;
  });

  handle(IPC.cancelIngest, (_e, jobId: unknown, index: unknown) => {
    const id = z.string().min(1).max(100).parse(jobId);
    const which = z
      .number()
      .int()
      .min(0)
      .max(199)
      .optional()
      .parse(index ?? undefined);
    const job = ingestJobs.get(id);
    if (!job) return;
    for (const [i, c] of job.controllers.entries()) {
      if ((which !== undefined && which !== i) || c.signal.aborted) continue;
      c.abort();
      // A file that has not started has nothing to stop: it is gone at once instead of when its turn would have come.
      if (!job.started[i]) job.send({ jobId: id, index: i, name: job.names[i]!, type: 'cancelled' });
    }
  });

  handle(IPC.cleanAudio, (_e, fingerprint: unknown, wanted: unknown) => {
    const fp = z.string().min(1).max(200).parse(fingerprint);
    const asked = z
      .array(z.object({ type: z.enum(CLEANUP_TYPES), level: z.string().max(20) }))
      .min(1)
      .max(CLEANUP_TYPES.length)
      .parse(wanted);
    // Rebuilt from the list, so only known settings reach FFmpeg, in the right order.
    const steps = cleanupSteps(asked.map((s) => ({ type: s.type, enabled: true, params: { level: s.level } })));
    const result = ingested.get(fp);
    if (!result) throw new Error('That file is not imported in this session.');
    if (!result.probe.audio) throw new Error('That file has no sound to clean.');
    derived.enqueueCleanup(result, steps);
  });

  /** Export destinations the user chose in a dialog this session. */
  const exportTargets = new Set<string>();

  const askExportPath = async (suggestedName: string): Promise<string | null> => {
    const safeName = suggestedName.replace(/[<>:"/\\|?*]/g, '_');
    if (bench) {
      await mkdir(bench.outDir, { recursive: true });
      return join(bench.outDir, safeName);
    }
    if (devDialogs.exportDir) {
      const target = join(devDialogs.exportDir, safeName);
      exportTargets.add(target.toLowerCase());
      return target;
    }
    const win = getWindow();
    const options: Electron.SaveDialogOptions = {
      title: 'Export short',
      defaultPath: join(app.getPath('videos'), safeName),
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    };
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    const target = result.filePath.toLowerCase().endsWith('.mp4') ? result.filePath : `${result.filePath}.mp4`;
    exportTargets.add(target.toLowerCase());
    return target;
  };

  handle(IPC.pickExportPath, (_e, name: unknown) => askExportPath(z.string().min(1).max(200).parse(name)));

  handle(IPC.saveExport, async (_e, request: unknown): Promise<SavedFile | null> => {
    const req = z
      .object({
        suggestedName: z.string().min(1).max(200),
        data: z.instanceof(ArrayBuffer),
        targetPath: z.string().min(1).optional(),
        audioWav: z.instanceof(ArrayBuffer).optional(),
        normalizeLoudness: z.boolean().optional(),
      })
      .parse(request);
    let target: string | null;
    if (req.targetPath) {
      if (!exportTargets.has(req.targetPath.toLowerCase())) throw new Error('Export path was not chosen in a dialog');
      target = req.targetPath;
    } else {
      target = await askExportPath(req.suggestedName);
    }
    if (!target) return null;
    let loudness: SavedFile['loudness'] = null;
    if (req.audioWav) {
      loudness = await muxWithAudio(Buffer.from(req.data), Buffer.from(req.audioWav), target, req.normalizeLoudness ?? false);
    } else {
      await writeFile(target, Buffer.from(req.data));
    }
    registry.allow(target);
    registry.register(target);
    return { path: target, sizeBytes: (await stat(target)).size, verify: await verifyVideo(target), loudness };
  });

  handle(IPC.cacheInfo, async (): Promise<CacheInfo> => ({ path: cacheDir(), sizeBytes: await folderSize(cacheDir()) }));

  handle(IPC.clearCache, async (_e, keep: unknown): Promise<CacheInfo> => {
    const keepSet = new Set(z.array(z.string().min(1)).max(10_000).parse(keep));
    let entries: string[] = [];
    try {
      entries = await readdir(cacheDir());
    } catch {
      // No cache yet.
    }
    // Running exports and link downloads keep their working folders.
    const busy = new Set(['export-tmp', 'link-jobs', 'link-probe']);
    const doomed = entries.filter((e) => !keepSet.has(e) && !busy.has(e));
    // Seek copies for removed media would only be thrown away.
    derived.cancel(new Set(doomed));
    await Promise.all(doomed.map((e) => rm(join(cacheDir(), e), { recursive: true, force: true }).catch(() => undefined)));
    log.info(`cache cleared: ${doomed.length} entries removed, ${keepSet.size} kept`);
    return { path: cacheDir(), sizeBytes: await folderSize(cacheDir()) };
  });

  // ---------------------------------------------------------------- presets
  const presets = new PresetStore(join(app.getPath('userData'), 'presets.json'));
  handle(IPC.presetsList, () => presets.list());
  handle(IPC.presetsSave, (_e, kind: unknown, preset: unknown) => presets.save(presetKindSchema.parse(kind), preset));
  handle(IPC.presetsRemove, (_e, kind: unknown, id: unknown) =>
    presets.remove(presetKindSchema.parse(kind), z.string().min(1).max(200).parse(id)),
  );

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

  return { derived };
}

function summarize(r: IngestResult, registry: MediaRegistry, seekPending: boolean): IngestSummary {
  const v = r.probe.video;
  const name = basename(r.source);
  // Report the size as displayed (phones store portrait video sideways plus a rotation flag).
  const sideways = v?.rotation === 90 || v?.rotation === 270;
  return {
    source: registry.register(r.source),
    playable: registry.register(r.playablePath, name),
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
    fingerprint: r.fingerprint,
    fps: r.plan.conformFps ?? v?.avgFps ?? null,
    rotation: v?.rotation ?? 0,
    hasVideo: !!v,
    hasAudio: !!r.probe.audio,
    peaks: r.peaksPath ? registry.register(r.peaksPath, `${name} peaks`) : null,
    peaksPerSecond: r.peaksPerSecond,
    filmstrip: r.filmstrip
      ? {
          image: registry.register(r.filmstrip.path, `${name} filmstrip`),
          intervalSec: r.filmstrip.intervalSec,
          count: r.filmstrip.count,
          cols: r.filmstrip.cols,
          rows: r.filmstrip.rows,
          thumbWidth: r.filmstrip.thumbWidth,
          thumbHeight: r.filmstrip.thumbHeight,
        }
      : null,
    keyframeIntervalSec: r.keyframes?.maxSec ?? null,
    seek: r.seekPath ? registry.register(r.seekPath, name) : null,
    seekPending,
  };
}

/**
 * Muxes the video-only MP4 with the mixed WAV, encoding the audio to AAC with FFmpeg; video is
 * copied untouched. With `normalize`, a first pass measures the mix and the encode applies
 * loudnorm with those numbers (two-pass: one exact gain instead of a guessing limiter).
 */
async function muxWithAudio(videoMp4: Buffer, wav: Buffer, target: string, normalize: boolean): Promise<SavedFile['loudness']> {
  const dir = join(cacheDir(), 'export-tmp', randomUUID());
  await mkdir(dir, { recursive: true });
  const video = join(dir, 'video.mp4');
  const audio = join(dir, 'audio.wav');
  try {
    await writeFile(video, videoMp4);
    await writeFile(audio, wav);
    const stats = normalize ? await measureLoudness(ffmpegPath(), audio) : null;
    const filter = stats ? ['-af', loudnessFilter(stats)] : [];
    await runProcess(ffmpegPath(), [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-i',
      video,
      '-i',
      audio,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c:v',
      'copy',
      ...filter,
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest',
      '-movflags',
      '+faststart',
      target,
    ]);
    if (stats) log.info(`export loudness: ${stats.inputI} LUFS, true peak ${stats.inputTp} dBTP -> ${SHORTS_LOUDNESS.integrated} LUFS`);
    return stats ? { measured: stats.inputI, target: SHORTS_LOUDNESS.integrated } : null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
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

export async function gpuSummary(): Promise<GpuSummary> {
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

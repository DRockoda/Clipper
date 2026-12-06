import {
  audioBitrate,
  EXPORT_FORMATS,
  expandPattern,
  exportFps,
  exportSize,
  intermediateBitrate,
  MB,
  normalizeExportOptions,
  platformPreset,
  shortDuration,
  targetBitrates,
  videoBitrate,
  type ExportOptions,
  type Rational,
  type VideoCodecFamily,
} from '@clipper/core';
import {
  chooseEncoder,
  detectWorkingEncoders,
  encoderLabel,
  finishArgs,
  HARDWARE_ENCODERS,
  isHardwareEncoder,
  loudnessFilter,
  measureLoudness,
  retryBitrate,
  runProcess,
  SHORTS_LOUDNESS,
  type FinishRequest,
} from '@clipper/media';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BrowserWindow, type WebContents } from 'electron';
import { IPC, type ExportJob, type ExportRequest, type ExportWork, type ExportWorkProgress, type ExportWorkResult } from '../shared/ipc';
import { log } from './logging';
import type { MediaRegistry } from './media-registry';
import { cacheDir, ffmpegPath } from './paths';

interface ExportDeps {
  registry: MediaRegistry;
  emit: (jobs: ExportJob[]) => void;
  folder: () => string;
  pattern: () => string;
}

/** Everything decided before rendering starts. */
interface Plan {
  request: ExportRequest;
  options: ExportOptions;
  seconds: number;
  size: { width: number; height: number };
  fps: Rational;
  /** WebCodecs makes the final H.264; FFmpeg only adds the sound. */
  direct: boolean;
  videoBitrate: number;
  audioBitrate: number;
  targetBytes: number | null;
}

/** Close the hidden window after this long with nothing to do (frees GPU memory). */
const WORKER_IDLE_MS = 60_000;
const WORKER_LOAD_TIMEOUT_MS = 30_000;

/**
 * The export queue (SPEC §6.14, §8.2): shorts export one after another in a hidden window running
 * the preview's compositor, then FFmpeg finishes each file. The editor stays usable meanwhile.
 */
export class ExportQueue {
  private jobs: ExportJob[] = [];
  private plans = new Map<string, Plan>();
  private running: { id: string; abort: AbortController; started: number } | null = null;
  private worker: BrowserWindow | null = null;
  private workerReady: Promise<void> | null = null;
  private resolveReady: (() => void) | null = null;
  private pendingRender: { id: string; resolve: (r: ExportWorkResult) => void; reject: (e: Error) => void } | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private encoders = new Map<VideoCodecFamily, Promise<string[]>>();
  /** Paths given to queued or running jobs, so a batch never writes two files to one name. */
  private reserved = new Set<string>();
  private lastEmit = 0;
  private emitTimer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: ExportDeps) {}

  list(): ExportJob[] {
    return this.jobs;
  }

  get busy(): boolean {
    return this.running !== null;
  }

  enqueue(requests: ExportRequest[]): ExportJob[] {
    const now = new Date();
    const added: ExportJob[] = [];
    for (const request of requests) {
      const plan = this.plan(request);
      const info = EXPORT_FORMATS[plan.options.format];
      const name = expandPattern(this.deps.pattern(), {
        project: request.projectName,
        short: request.short.name,
        preset: platformPreset(plan.options.preset).label,
        width: plan.size.width,
        height: plan.size.height,
        index: request.index,
        date: now,
      });
      const path = this.uniquePath(join(this.deps.folder(), name), info.ext);
      const job: ExportJob = {
        id: randomUUID(),
        shortName: request.short.name,
        format: plan.options.format,
        width: info.kind === 'audio' ? 0 : plan.size.width,
        height: info.kind === 'audio' ? 0 : plan.size.height,
        state: 'queued',
        fraction: 0,
        phase: null,
        etaSec: null,
        path,
        coverPath:
          request.coverMicros !== null && info.kind !== 'audio' ? this.uniquePath(path.replace(/\.[^.]+$/, ' cover'), 'png') : null,
        sizeBytes: null,
        encoder: null,
        elapsedMs: null,
        loudness: null,
        error: null,
        note: null,
      };
      this.plans.set(job.id, plan);
      added.push(job);
    }
    this.jobs = [...this.jobs, ...added];
    this.changed();
    this.pump();
    return added;
  }

  control(id: string, action: 'cancel' | 'remove'): void {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return;
    if (action === 'cancel') {
      if (this.running?.id === id) {
        this.running.abort.abort();
        this.worker?.webContents.send(IPC.exportWorkerCancel, id);
      } else if (job.state === 'queued') {
        this.release(job);
        this.patch(id, { state: 'cancelled', phase: null });
      }
    } else if (this.running?.id !== id && job.state !== 'queued') {
      this.jobs = this.jobs.filter((j) => j.id !== id);
      this.plans.delete(id);
      this.changed();
    }
  }

  /** Cancels everything (app quitting). */
  stopAll(): void {
    for (const j of this.jobs) if (j.state === 'queued') this.patch(j.id, { state: 'cancelled' });
    if (this.running) {
      this.running.abort.abort();
      this.pendingRender?.reject(new Error('cancelled'));
    }
    this.closeWorker();
  }

  // ---------------------------------------------------------------- hidden window messages

  isWorker(sender: WebContents): boolean {
    return !!this.worker && !this.worker.isDestroyed() && sender.id === this.worker.webContents.id;
  }

  workerReadyNow(): void {
    this.resolveReady?.();
  }

  workerProgress(id: string, p: ExportWorkProgress): void {
    if (this.running?.id !== id) return;
    const plan = this.plans.get(id);
    if (!plan) return;
    const share = this.renderShare(plan);
    const within = p.phase === 'audio' ? 0.02 : p.phase === 'video' ? 0.03 + p.fraction * 0.95 : 1;
    const phase = p.phase === 'audio' ? 'Mixing sound…' : p.phase === 'video' ? `Rendering ${Math.round(p.fraction * 100)}%` : 'Finishing…';
    this.progress(id, within * share, phase);
  }

  workerDone(id: string, result: ExportWorkResult): void {
    if (this.pendingRender?.id === id) this.pendingRender.resolve(result);
  }

  workerFail(id: string, message: string): void {
    if (this.pendingRender?.id === id) this.pendingRender.reject(new Error(message));
  }

  // ---------------------------------------------------------------- internals

  private plan(request: ExportRequest): Plan {
    const options = normalizeExportOptions(request.options);
    const info = EXPORT_FORMATS[options.format];
    const seconds = shortDuration(request.short) / 1e6;
    if (seconds <= 0) throw new Error(`“${request.short.name}” is empty.`);
    const size = exportSize(request.short.canvas, options);
    const fps = exportFps(request.short.canvas.fps, options.fps);
    let vb = info.kind === 'video' ? videoBitrate(size, fps, options.quality, info.efficiency) : 0;
    let ab = audioBitrate(options.format, options.quality);
    let targetBytes: number | null = null;
    if (options.targetSizeMb && info.kind === 'video') {
      const t = targetBitrates(options.targetSizeMb, seconds, options.format);
      if ('error' in t) throw new Error(`“${request.short.name}”: ${t.error}`);
      vb = t.video;
      ab = t.audio;
      targetBytes = options.targetSizeMb * MB;
    }
    return {
      request,
      options,
      seconds,
      size,
      fps,
      direct: info.codec === 'h264' && targetBytes === null,
      videoBitrate: vb,
      audioBitrate: ab,
      targetBytes,
    };
  }

  /** Part of the progress bar the render takes; FFmpeg finishing gets the rest. */
  private renderShare(plan: Plan): number {
    const info = EXPORT_FORMATS[plan.options.format];
    if (info.kind === 'audio') return 0.4;
    return plan.direct ? 0.92 : 0.6;
  }

  private uniquePath(base: string, ext: string): string {
    let n = 1;
    let candidate = `${base}.${ext}`;
    while (existsSync(candidate) || this.reserved.has(candidate.toLowerCase())) candidate = `${base} (${++n}).${ext}`;
    this.reserved.add(candidate.toLowerCase());
    return candidate;
  }

  private release(job: ExportJob): void {
    this.reserved.delete(job.path.toLowerCase());
    if (job.coverPath) this.reserved.delete(job.coverPath.toLowerCase());
  }

  private pump(): void {
    if (this.running) return;
    const next = this.jobs.find((j) => j.state === 'queued');
    if (!next) {
      this.scheduleIdleClose();
      return;
    }
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    void this.run(next);
  }

  private async run(job: ExportJob): Promise<void> {
    const plan = this.plans.get(job.id)!;
    const info = EXPORT_FORMATS[plan.options.format];
    const abort = new AbortController();
    const started = Date.now();
    this.running = { id: job.id, abort, started };
    this.patch(job.id, { state: 'rendering', fraction: 0, phase: 'Starting…', etaSec: null });
    log.info(
      `export: ${job.shortName} → ${job.path} (${info.label}${info.kind === 'audio' ? '' : `, ${plan.size.width}x${plan.size.height}`})`,
    );
    try {
      const renderStarted = Date.now();
      const result = await this.render(job, plan);
      if (abort.signal.aborted) throw new Error('cancelled');
      log.info(`export: rendered in ${((Date.now() - renderStarted) / 1000).toFixed(1)} s${result.timing ? ` (${result.timing})` : ''}`);
      this.patch(job.id, { state: 'finishing', phase: 'Finishing…' });
      const finished = await this.finish(job, plan, result, abort.signal);
      this.deps.registry.allow(job.path);
      if (job.coverPath && finished.cover) this.deps.registry.allow(job.coverPath);
      this.patch(job.id, {
        state: 'done',
        fraction: 1,
        phase: null,
        etaSec: null,
        sizeBytes: finished.sizeBytes,
        encoder: finished.encoder,
        loudness: finished.loudness,
        note: finished.note,
        coverPath: finished.cover ? job.coverPath : null,
        elapsedMs: Date.now() - started,
      });
      log.info(
        `export: done in ${((Date.now() - started) / 1000).toFixed(1)} s, ${(finished.sizeBytes / MB).toFixed(1)} MB (${finished.encoder})`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const cancelled = abort.signal.aborted || message === 'cancelled';
      if (!cancelled) log.warn(`export failed: ${job.shortName}`, err);
      this.patch(job.id, {
        state: cancelled ? 'cancelled' : 'error',
        phase: null,
        etaSec: null,
        error: cancelled ? null : friendlyError(message),
      });
    } finally {
      this.release(job);
      this.running = null;
      this.pump();
    }
  }

  private async render(job: ExportJob, plan: Plan): Promise<ExportWorkResult> {
    const worker = await this.ensureWorker();
    const info = EXPORT_FORMATS[plan.options.format];
    const work: ExportWork = {
      id: job.id,
      short: plan.request.short,
      media: plan.request.media,
      video:
        info.kind === 'audio'
          ? null
          : {
              ...plan.size,
              fps: plan.fps,
              bitrate: plan.direct ? plan.videoBitrate : intermediateBitrate(plan.size, plan.fps),
              hardware: plan.options.hardware,
            },
      audio: info.kind !== 'gif',
      cover: job.coverPath && plan.request.coverMicros !== null ? { micros: plan.request.coverMicros, ...plan.size } : null,
    };
    return new Promise<ExportWorkResult>((resolve, reject) => {
      this.pendingRender = { id: job.id, resolve, reject };
      worker.webContents.send(IPC.exportWorkerJob, work);
    }).finally(() => {
      this.pendingRender = null;
    });
  }

  private async finish(
    job: ExportJob,
    plan: Plan,
    result: ExportWorkResult,
    signal: AbortSignal,
  ): Promise<{ sizeBytes: number; encoder: string; loudness: ExportJob['loudness']; note: string | null; cover: boolean }> {
    const info = EXPORT_FORMATS[plan.options.format];
    const dir = join(cacheDir(), 'export-tmp', job.id);
    await mkdir(dir, { recursive: true });
    await mkdir(dirname(job.path), { recursive: true });
    const partial = job.path.replace(/(\.[^.]+)$/, '.part$1');
    try {
      const video = result.video ? join(dir, 'video.mp4') : null;
      const audio = result.audioWav ? join(dir, 'audio.wav') : null;
      if (video) await writeFile(video, Buffer.from(result.video!));
      if (audio) await writeFile(audio, Buffer.from(result.audioWav!));
      if (info.kind === 'audio' && !audio) throw new Error('This short has no sound to export.');

      let cover = false;
      if (job.coverPath && result.cover) {
        await writeFile(job.coverPath, Buffer.from(result.cover));
        cover = true;
      }

      const stats = audio && plan.options.normalizeLoudness ? await measureLoudness(ffmpegPath(), audio) : null;
      let encoder: string | null = null;
      if (info.kind === 'video' && !plan.direct) {
        encoder = chooseEncoder(info.codec!, await this.workingEncoders(info.codec!), plan.options.hardware);
      }

      const share = this.renderShare(plan);
      let bitrate = plan.videoBitrate;
      let note: string | null = null;
      for (let attempt = 0; ; attempt++) {
        const req: FinishRequest = {
          format: plan.options.format,
          video,
          audio,
          output: partial,
          encoder,
          videoBitrate: bitrate,
          audioBitrate: plan.audioBitrate,
          loudness: stats ? loudnessFilter(stats) : null,
          progress: true,
          ...(info.kind === 'gif'
            ? { gif: { fps: plan.fps.num / plan.fps.den, colors: [64, 96, 128, 192, 256][plan.options.quality] ?? 256 } }
            : {}),
        };
        const label = encoder ? `Encoding (${encoderLabel(encoder)})…` : info.kind === 'audio' ? 'Encoding sound…' : 'Adding sound…';
        this.progress(job.id, share, attempt ? `Re-encoding to fit ${plan.options.targetSizeMb} MB…` : label);
        try {
          await runProcess(ffmpegPath(), finishArgs(req), {
            signal,
            durationSec: plan.seconds,
            onProgress: (f) => this.progress(job.id, share + (1 - share) * f * 0.98, null),
          });
        } catch (err) {
          if (signal.aborted) throw new Error('cancelled', { cause: err });
          // A GPU encoder that passed the test can still refuse a size or setting: use software.
          if (encoder && isHardwareEncoder(encoder)) {
            log.warn(`export: ${encoder} failed, retrying in software`, err);
            encoder = chooseEncoder(info.codec!, [], false);
            continue;
          }
          throw err;
        }
        const size = (await stat(partial)).size;
        if (plan.targetBytes && size > plan.targetBytes && encoder) {
          if (attempt < 2) {
            bitrate = retryBitrate(bitrate, size, plan.targetBytes);
            continue;
          }
          note = `Came out at ${(size / MB).toFixed(1)} MB, over the ${plan.options.targetSizeMb} MB target.`;
        }
        break;
      }
      await moveInto(partial, job.path);
      const sizeBytes = (await stat(job.path)).size;
      return {
        sizeBytes,
        encoder: encoder
          ? encoderLabel(encoder)
          : info.kind === 'video' || info.kind === 'gif'
            ? result.hardwareEncoder
              ? 'GPU'
              : 'software'
            : 'FFmpeg',
        loudness: stats ? { measured: stats.inputI, target: SHORTS_LOUDNESS.integrated } : null,
        note,
        cover,
      };
    } catch (err) {
      await rm(partial, { force: true }).catch(() => undefined);
      throw err;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** GPU encoders tested so far this session, per codec (for diagnostics). */
  async testedEncoders(): Promise<Record<string, string[]>> {
    const out: Record<string, string[]> = {};
    for (const [codec, found] of this.encoders) out[codec] = await found.catch(() => []);
    return out;
  }

  private workingEncoders(codec: VideoCodecFamily): Promise<string[]> {
    let found = this.encoders.get(codec);
    if (!found) {
      found = detectWorkingEncoders(ffmpegPath(), HARDWARE_ENCODERS[codec]).then((list) => {
        log.info(`export: ${codec} GPU encoders that work here: ${list.join(', ') || 'none'}`);
        return list;
      });
      this.encoders.set(codec, found);
    }
    return found;
  }

  private progress(id: string, fraction: number, phase: string | null): void {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || !this.running || this.running.id !== id) return;
    const f = Math.min(0.995, Math.max(job.fraction, fraction));
    const elapsed = (Date.now() - this.running.started) / 1000;
    const etaSec = f > 0.04 && elapsed > 1.5 ? Math.max(0, Math.round((elapsed / f) * (1 - f))) : null;
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, fraction: f, etaSec, ...(phase !== null ? { phase } : {}) } : j));
    this.changed(true);
  }

  private patch(id: string, patch: Partial<ExportJob>): void {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));
    this.changed();
  }

  private changed(throttle = false): void {
    const send = (): void => {
      this.lastEmit = Date.now();
      this.emitTimer = null;
      this.deps.emit(this.jobs);
    };
    if (!throttle) {
      if (this.emitTimer) clearTimeout(this.emitTimer);
      send();
      return;
    }
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(send, Math.max(0, 250 - (Date.now() - this.lastEmit)));
  }

  private ensureWorker(): Promise<BrowserWindow> {
    if (this.worker && !this.worker.isDestroyed() && this.workerReady) {
      const w = this.worker;
      return this.workerReady.then(() => w);
    }
    const win = new BrowserWindow({
      show: false,
      width: 480,
      height: 320,
      title: 'The Clipper export',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
        // Hidden windows are throttled by default; exports must run at full speed.
        backgroundThrottling: false,
      },
    });
    this.worker = win;
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.on('render-process-gone', (_e, details) => {
      log.warn(`export window gone: ${details.reason}`);
      this.pendingRender?.reject(new Error(`The export window stopped (${details.reason}).`));
      this.worker = null;
      this.workerReady = null;
    });
    win.on('closed', () => {
      if (this.worker === win) {
        this.worker = null;
        this.workerReady = null;
      }
    });
    this.workerReady = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The export window did not start.')), WORKER_LOAD_TIMEOUT_MS);
      this.resolveReady = () => {
        clearTimeout(timer);
        resolve();
      };
      win.webContents.once('did-fail-load', (_e, code, description) => {
        clearTimeout(timer);
        reject(new Error(`The export window did not load: ${description} (${code})`));
      });
    });
    this.workerReady.catch(() => this.closeWorker());
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devUrl) void win.loadURL(`${devUrl}/export.html`);
    else void win.loadFile(join(__dirname, '../renderer/export.html'));
    return this.workerReady.then(() => win);
  }

  private scheduleIdleClose(): void {
    if (this.idleTimer || !this.worker) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.running) this.closeWorker();
    }, WORKER_IDLE_MS);
  }

  private closeWorker(): void {
    const w = this.worker;
    this.worker = null;
    this.workerReady = null;
    if (w && !w.isDestroyed()) w.destroy();
  }
}

/** Moves a finished file into place (rename, or copy when the cache is on another drive). */
async function moveInto(from: string, to: string): Promise<void> {
  await rm(to, { force: true });
  try {
    await rename(from, to);
  } catch {
    await copyFile(from, to);
    await rm(from, { force: true });
  }
}

function friendlyError(message: string): string {
  if (/ENOSPC|no space/i.test(message)) return 'The disk is full.';
  if (/EACCES|EPERM|permission denied/i.test(message)) return 'Windows did not allow writing to the export folder. Pick another folder.';
  return message.length > 300 ? `${message.slice(0, 300)}…` : message;
}

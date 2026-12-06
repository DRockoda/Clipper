import {
  clipRanges,
  linkDownloadArgs,
  errorSummary,
  parseInfo,
  parseProgressLine,
  linkProbeArgs,
  siteOf,
  type LinkInfo,
  type LinkQuality,
  type TimeRange,
  type ToolPaths,
} from '@clipper/media';
import { app, net } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { LinkJob, LinkProbe } from '../shared/ipc';
import { log } from './logging';
import type { MediaRegistry } from './media-registry';
import { binDir, cacheDir } from './paths';

const PROBE_TIMEOUT_MS = 90_000;
const MAX_THUMBNAIL_BYTES = 3 * 1024 * 1024;

interface RunningJob {
  child: ChildProcess;
  /** Files yt-dlp said it was writing ("Destination: …"), removed on cancel. */
  destinations: Set<string>;
  stopping: 'pause' | 'cancel' | null;
}

export interface LinkImportDeps {
  registry: MediaRegistry;
  tools: () => Promise<{ ytdlp: string; deno: string } | null>;
  downloadsFolder: () => string;
  emit: (jobs: LinkJob[]) => void;
}

/** yt-dlp gets UTF-8 on its console streams, so titles and paths survive any Windows code page. */
const ENV = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };

/**
 * Link import (SPEC §6.1): looks a link up, then downloads it (or a section of it) in a queue,
 * one at a time, with progress, pause, cancel and retry. Finished files are allowed for import.
 */
export class LinkImporter {
  private jobs: LinkJob[] = [];
  private readonly probes = new Map<string, LinkInfo & { thumbnailData: string | null }>();
  private running: { id: string; run: RunningJob } | null = null;
  /** Files of paused or failed downloads, kept for resuming and removed when the job is cancelled or removed. */
  private partials = new Map<string, Set<string>>();

  constructor(private readonly deps: LinkImportDeps) {}

  list(): LinkJob[] {
    return this.jobs;
  }

  private async toolPaths(): Promise<ToolPaths> {
    const t = await this.deps.tools();
    if (!t) throw new Error('The link tools are not installed yet.');
    return { ...t, ffmpegDir: binDir() };
  }

  /** Title, length, thumbnail, qualities, chapters and heatmap of a link. */
  async probe(link: string): Promise<LinkProbe> {
    const site = siteOf(link);
    if (!site) throw new Error('Paste a YouTube, Twitch or Kick link.');
    const tools = await this.toolPaths();
    const dir = join(cacheDir(), 'link-probe', randomUUID());
    await mkdir(dir, { recursive: true });
    try {
      const base = join(dir, 'probe');
      const { code, stderr } = await runYtdlp(tools.ytdlp, linkProbeArgs(link.trim(), tools, base), { timeoutMs: PROBE_TIMEOUT_MS });
      let raw: string;
      try {
        raw = await readFile(`${base}.info.json`, 'utf8');
      } catch {
        throw new Error(code === 0 ? 'yt-dlp found nothing to download at that link.' : errorSummary(stderr));
      }
      const info = parseInfo(JSON.parse(raw), site);
      if (info.isLive) throw new Error('This stream is live. Import it once it has ended.');
      if (!info.url) info.url = link.trim();
      const thumbnailData = await fetchThumbnail(info.thumbnail);
      this.probes.set(info.url, { ...info, thumbnailData });
      this.probes.set(link.trim(), { ...info, thumbnailData });
      return { ...info, thumbnail: thumbnailData };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Queues a download of a link already looked up with probe(). */
  enqueue(link: string, quality: LinkQuality, section: TimeRange | null): LinkJob {
    const info = this.probes.get(link.trim());
    if (!info) throw new Error('Look the link up first.');
    if (section) {
      if (!(section.end > section.start) || section.start < 0) throw new Error('The section must end after it starts.');
      if (info.durationSec !== null && section.start >= info.durationSec) throw new Error('The section starts after the video ends.');
    }
    const clipped = section && info.durationSec !== null ? { start: section.start, end: Math.min(section.end, info.durationSec) } : section;
    const job: LinkJob = {
      id: randomUUID(),
      url: info.url,
      site: info.site,
      title: info.title,
      thumbnail: info.thumbnailData,
      quality,
      section: clipped,
      state: 'queued',
      fraction: null,
      speedBps: null,
      etaSec: null,
      stage: null,
      error: null,
      path: null,
      meta: {
        uploader: info.uploader,
        durationSec: clipped ? clipped.end - clipped.start : info.durationSec,
        chapters: clipRanges(info.chapters, clipped),
        heatmap: clipRanges(info.heatmap, clipped),
      },
    };
    this.jobs = [...this.jobs, job];
    this.changed();
    this.pump();
    return job;
  }

  control(id: string, action: 'pause' | 'resume' | 'cancel' | 'retry' | 'remove'): void {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return;
    const isRunning = this.running?.id === id;
    switch (action) {
      case 'pause':
        if (isRunning) this.stop('pause');
        else if (job.state === 'queued') this.patch(id, { state: 'paused' });
        break;
      case 'resume':
      case 'retry':
        if (job.state === 'paused' || job.state === 'error' || job.state === 'cancelled') {
          this.patch(id, { state: 'queued', error: null, fraction: null, speedBps: null, etaSec: null, stage: null });
          this.pump();
        }
        break;
      case 'cancel':
        if (isRunning) this.stop('cancel');
        else if (job.state === 'queued' || job.state === 'paused') {
          this.patch(id, { state: 'cancelled', fraction: null });
          void this.discardPartials(id);
        }
        break;
      case 'remove':
        if (isRunning) return;
        this.jobs = this.jobs.filter((j) => j.id !== id);
        this.changed();
        if (job.state !== 'done') void this.discardPartials(id);
        break;
    }
  }

  private async discardPartials(id: string): Promise<void> {
    const files = this.partials.get(id);
    this.partials.delete(id);
    if (files) await removePartials(files);
  }

  /** Stops any download (app quitting). */
  stopAll(): void {
    if (this.running) this.stop('cancel');
  }

  get busy(): boolean {
    return this.running !== null;
  }

  private stop(how: 'pause' | 'cancel'): void {
    const r = this.running?.run;
    if (!r) return;
    r.stopping = how;
    killTree(r.child);
  }

  private patch(id: string, patch: Partial<LinkJob>): void {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));
    this.changed();
  }

  private lastEmit = 0;
  private emitTimer: NodeJS.Timeout | null = null;

  /** Progress events at most ~4 times a second; state changes go out at once. */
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

  private pump(): void {
    if (this.running) return;
    const next = this.jobs.find((j) => j.state === 'queued');
    if (!next) return;
    void this.download(next);
  }

  private async download(job: LinkJob): Promise<void> {
    let tools: ToolPaths;
    try {
      tools = await this.toolPaths();
    } catch (err) {
      this.patch(job.id, { state: 'error', error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const folder = this.deps.downloadsFolder();
    const pathFile = join(cacheDir(), 'link-jobs', `${job.id}.txt`);
    await mkdir(folder, { recursive: true });
    await mkdir(join(cacheDir(), 'link-jobs'), { recursive: true });
    await rm(pathFile, { force: true });
    const args = linkDownloadArgs({ url: job.url, quality: job.quality, section: job.section, folder, pathFile }, tools);
    log.info(`links: downloading ${job.url}${job.section ? ` [${job.section.start}-${job.section.end}s]` : ''} (${job.quality})`);

    const child = spawn(tools.ytdlp, args, { windowsHide: true, shell: false, env: ENV });
    const run: RunningJob = { child, destinations: this.partials.get(job.id) ?? new Set(), stopping: null };
    this.partials.delete(job.id);
    this.running = { id: job.id, run };
    this.patch(job.id, { state: 'downloading', fraction: 0, stage: 'Starting…', error: null });

    const sectionLength = job.section ? job.section.end - job.section.start : null;
    let stream = 0;
    let stderrTail = '';
    const onLine = (line: string): void => {
      const dest = /^\[download\] Destination: (.+)$/.exec(line.trim()) ?? /^\[Merger\] Merging formats into "(.+)"$/.exec(line.trim());
      if (dest?.[1]) run.destinations.add(dest[1]);
      const p = parseProgressLine(line);
      if (!p) return;
      if (p.kind === 'bytes') {
        if (p.finished) stream++;
        const fraction = p.total ? p.downloaded / p.total : null;
        this.patch(job.id, {
          fraction: fraction === null ? null : Math.min(0.99, fraction),
          speedBps: p.speed,
          etaSec: p.eta,
          stage: stream > 0 && !p.finished ? 'Downloading audio…' : 'Downloading…',
        });
        this.changed(true);
      } else if (p.kind === 'time' && sectionLength) {
        this.patch(job.id, {
          fraction: Math.min(0.99, p.seconds / sectionLength),
          stage: 'Downloading section…',
          speedBps: null,
          etaSec: null,
        });
      } else if (p.kind === 'stage') {
        this.patch(job.id, { stage: p.text, fraction: 0.99, speedBps: null, etaSec: null });
      }
    };
    lineReader(child.stdout!, onLine);
    lineReader(child.stderr!, (line) => {
      stderrTail = `${stderrTail}\n${line}`.slice(-8000);
      onLine(line);
    });

    const code = await new Promise<number>((resolve) => {
      child.on('error', (err) => {
        stderrTail += `\nERROR: ${err.message}`;
        resolve(-1);
      });
      child.on('close', (c) => resolve(c ?? -1));
    });
    this.running = null;

    if (run.stopping === 'pause' || (run.stopping === null && code !== 0)) this.partials.set(job.id, run.destinations);
    if (run.stopping === 'cancel') {
      await removePartials(run.destinations);
      this.patch(job.id, { state: 'cancelled', fraction: null, speedBps: null, etaSec: null, stage: null });
    } else if (run.stopping === 'pause') {
      this.patch(job.id, { state: 'paused', speedBps: null, etaSec: null, stage: null });
    } else if (code === 0) {
      const path = await finalPath(pathFile);
      if (path) {
        this.deps.registry.allow(path);
        this.patch(job.id, { state: 'done', path, fraction: 1, speedBps: null, etaSec: null, stage: null });
        log.info(`links: saved ${path}`);
      } else {
        this.patch(job.id, { state: 'error', error: "yt-dlp finished but didn't say where it saved the file.", stage: null });
      }
    } else {
      log.warn(`links: yt-dlp exited ${code}: ${stderrTail.slice(-1500)}`);
      this.patch(job.id, { state: 'error', error: errorSummary(stderrTail), speedBps: null, etaSec: null, stage: null });
    }
    await rm(pathFile, { force: true }).catch(() => undefined);
    this.pump();
  }
}

/** Runs yt-dlp to completion, collecting stderr. */
function runYtdlp(exe: string, args: string[], { timeoutMs }: { timeoutMs: number }): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(exe, args, { windowsHide: true, shell: false, env: ENV });
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => (stderr = `${stderr}${d.toString('utf8')}`.slice(-16000)));
    child.stdout.resume();
    const timer = setTimeout(() => {
      stderr += '\nERROR: Timed out looking up the link';
      killTree(child);
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stderr: `${stderr}\nERROR: ${err.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stderr });
    });
  });
}

function lineReader(stream: NodeJS.ReadableStream, onLine: (line: string) => void): void {
  let buffer = '';
  stream.on('data', (d: Buffer) => {
    buffer += d.toString('utf8');
    // FFmpeg rewrites its status line with \r.
    const lines = buffer.split(/\r\n|\n|\r/);
    buffer = lines.pop() ?? '';
    for (const l of lines) if (l) onLine(l);
  });
  stream.on('end', () => {
    if (buffer) onLine(buffer);
  });
}

/** Ends yt-dlp and the FFmpeg it started (killing only the parent would leave FFmpeg running). */
function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false }).on('error', () => child.kill());
  } else {
    child.kill('SIGTERM');
  }
}

async function finalPath(pathFile: string): Promise<string | null> {
  try {
    const lines = (await readFile(pathFile, 'utf8')).split(/\r?\n/).filter((l) => l.trim());
    return lines.pop()?.trim() ?? null;
  } catch {
    return null;
  }
}

async function removePartials(destinations: Set<string>): Promise<void> {
  // Give taskkill a moment to release the files.
  await new Promise((r) => setTimeout(r, 400));
  for (const d of destinations) {
    for (const f of [d, `${d}.part`, `${d}.ytdl`, `${d}.part-Frag1`]) await rm(f, { force: true }).catch(() => undefined);
  }
}

/** The link's thumbnail as a data URL (the page's CSP doesn't load remote images). */
async function fetchThumbnail(url: string | null): Promise<string | null> {
  if (!url || !url.startsWith('https://')) return null;
  try {
    const res = await net.fetch(url, { headers: { 'User-Agent': `TheClipper/${app.getVersion()}` } });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(type.split(';')[0]!.trim())) return null;
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > MAX_THUMBNAIL_BYTES) return null;
    return `data:${type.split(';')[0]!.trim()};base64,${data.toString('base64')}`;
  } catch {
    return null;
  }
}

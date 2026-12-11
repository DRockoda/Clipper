import { cleanupKey, type CleanupStep } from '@clipper/core';
import { cleanedPath, makeCleanedCopy, makeSeekCopy, type IngestResult, type IngestTools } from '@clipper/media';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import type { DerivedEvent } from '../shared/ipc';
import { log } from './logging';
import type { MediaRegistry } from './media-registry';

interface DerivedDeps {
  tools: () => IngestTools;
  cacheRoot: () => string;
  registry: MediaRegistry;
  emit: (event: DerivedEvent) => void;
}

interface Job {
  /** Unique per output: `seek:<fp>` or `clean-<steps>:<fp>`. */
  key: string;
  fingerprint: string;
  run: (signal: AbortSignal) => Promise<void>;
  fail: (message: string) => void;
}

/**
 * Background queue for derived files: seek-friendly copies (docs/adr/0002) and cleaned audio
 * (noise reduction and the other clean-up effects). One job at a time, at low process priority, so editing stays smooth while a
 * long podcast is re-encoded.
 */
export class DerivedJobs {
  private readonly queue: Job[] = [];
  private readonly pending = new Set<string>();
  private running = false;
  private current: Job | null = null;
  private abort = new AbortController();

  constructor(private readonly deps: DerivedDeps) {}

  /** Queues a seek copy if the file needs one. Returns true if one is (now) pending. */
  enqueue(result: IngestResult): boolean {
    if (!result.seekCopyRecommended || result.seekPath) return false;
    const { fingerprint } = result;
    const name = basename(result.source);
    this.add({
      key: `seek:${fingerprint}`,
      fingerprint,
      run: async (signal) => {
        const t0 = performance.now();
        const done = await makeSeekCopy(result, this.deps.tools(), this.deps.cacheRoot(), {
          signal,
          onProgress: throttle((fraction) => this.deps.emit({ type: 'seek-progress', fingerprint, fraction })),
        });
        if (!done.seekPath) return;
        log.info(`seek copy for ${name} took ${Math.round(performance.now() - t0)} ms`);
        this.deps.emit({ type: 'seek-ready', fingerprint, seek: this.deps.registry.register(done.seekPath, name) });
      },
      fail: (message) => this.deps.emit({ type: 'seek-error', fingerprint, message }),
    });
    return true;
  }

  /** Queues a cleaned copy of a file's sound. Already-made copies are announced at once. */
  enqueueCleanup(result: IngestResult, steps: readonly CleanupStep[]): void {
    const { fingerprint } = result;
    const name = basename(result.source);
    const key = cleanupKey(steps);
    const ready = (path: string): void =>
      this.deps.emit({ type: 'clean-ready', fingerprint, key, audio: this.deps.registry.register(path, `${name} (cleaned)`) });
    // Made in an earlier session: no need to wait behind other jobs.
    const done = cleanedPath(this.deps.cacheRoot(), fingerprint, steps);
    if (existsSync(done)) return ready(done);
    this.add({
      key: `clean-${key}:${fingerprint}`,
      fingerprint,
      run: async (signal) => {
        const t0 = performance.now();
        const path = await makeCleanedCopy(result, this.deps.tools(), this.deps.cacheRoot(), steps, {
          signal,
          onProgress: throttle((fraction) => this.deps.emit({ type: 'clean-progress', fingerprint, key, fraction })),
        });
        log.info(`audio clean-up ${key} for ${name} took ${Math.round(performance.now() - t0)} ms`);
        ready(path);
      },
      fail: (message) => this.deps.emit({ type: 'clean-error', fingerprint, key, message }),
    });
  }

  isPending(fingerprint: string): boolean {
    return this.pending.has(`seek:${fingerprint}`);
  }

  /** Stops the running job and drops the queue (app quit). */
  cancelAll(): void {
    this.queue.length = 0;
    this.pending.clear();
    this.abort.abort();
    this.abort = new AbortController();
  }

  /** Drops jobs for these files (their cache entries are being deleted). */
  cancel(fingerprints: Set<string>): void {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const job = this.queue[i]!;
      if (fingerprints.has(job.fingerprint)) {
        this.queue.splice(i, 1);
        this.pending.delete(job.key);
      }
    }
    if (this.current && fingerprints.has(this.current.fingerprint)) {
      this.abort.abort();
      this.abort = new AbortController();
    }
  }

  private add(job: Job): void {
    if (this.pending.has(job.key)) return;
    this.pending.add(job.key);
    this.queue.push(job);
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let job = this.queue.shift(); job; job = this.queue.shift()) {
        const signal = this.abort.signal;
        this.current = job;
        try {
          await job.run(signal);
        } catch (err) {
          if (signal.aborted) continue;
          log.warn(`derived job ${job.key} failed`, err);
          job.fail(err instanceof Error ? err.message : String(err));
        } finally {
          this.pending.delete(job.key);
          this.current = null;
        }
      }
    } finally {
      this.running = false;
    }
  }
}

/** At most two progress events a second (plus the last one). */
function throttle(send: (fraction: number) => void): (fraction: number) => void {
  let lastSent = 0;
  return (fraction) => {
    const now = performance.now();
    if (now - lastSent < 500 && fraction < 1) return;
    lastSent = now;
    send(fraction);
  };
}

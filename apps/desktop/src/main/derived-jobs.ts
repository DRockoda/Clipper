import { makeSeekCopy, type IngestResult, type IngestTools } from '@clipper/media';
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

/**
 * Background queue for seek-friendly copies (docs/adr/0002). One job at a time, at low process
 * priority, so editing stays smooth while a long podcast is re-encoded.
 */
export class DerivedJobs {
  private readonly queue: IngestResult[] = [];
  private readonly pending = new Set<string>();
  private running = false;
  private current: string | null = null;
  private abort = new AbortController();

  constructor(private readonly deps: DerivedDeps) {}

  /** Queues a seek copy if the file needs one. Returns true if one is (now) pending. */
  enqueue(result: IngestResult): boolean {
    if (!result.seekCopyRecommended || result.seekPath) return false;
    if (this.pending.has(result.fingerprint)) return true;
    this.pending.add(result.fingerprint);
    this.queue.push(result);
    void this.pump();
    return true;
  }

  isPending(fingerprint: string): boolean {
    return this.pending.has(fingerprint);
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
      const fp = this.queue[i]!.fingerprint;
      if (fingerprints.has(fp)) {
        this.queue.splice(i, 1);
        this.pending.delete(fp);
      }
    }
    if (this.current && fingerprints.has(this.current)) {
      this.abort.abort();
      this.abort = new AbortController();
    }
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let job = this.queue.shift(); job; job = this.queue.shift()) {
        const { fingerprint } = job;
        const signal = this.abort.signal;
        this.current = fingerprint;
        let lastSent = 0;
        try {
          const t0 = performance.now();
          const done = await makeSeekCopy(job, this.deps.tools(), this.deps.cacheRoot(), {
            signal,
            onProgress: (fraction) => {
              const now = performance.now();
              if (now - lastSent < 500 && fraction < 1) return;
              lastSent = now;
              this.deps.emit({ type: 'seek-progress', fingerprint, fraction });
            },
          });
          if (!done.seekPath) continue;
          log.info(`seek copy for ${basename(job.source)} took ${Math.round(performance.now() - t0)} ms`);
          this.deps.emit({ type: 'seek-ready', fingerprint, seek: this.deps.registry.register(done.seekPath, basename(job.source)) });
        } catch (err) {
          if (signal.aborted) continue;
          log.warn(`seek copy failed for ${basename(job.source)}`, err);
          this.deps.emit({ type: 'seek-error', fingerprint, message: err instanceof Error ? err.message : String(err) });
        } finally {
          this.pending.delete(fingerprint);
          this.current = null;
        }
      }
    } finally {
      this.running = false;
    }
  }
}

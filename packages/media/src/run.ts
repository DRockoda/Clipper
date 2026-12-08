import { spawn } from 'node:child_process';
import { constants, setPriority } from 'node:os';

export interface RunResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

export interface RunOptions {
  /** Total media duration; enables percentage progress from ffmpeg's `-progress` output. */
  durationSec?: number | null;
  /** Called with 0..1 while an ffmpeg job runs. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** Keep stdout as a buffer (for ffprobe JSON or raw PCM). Off for ffmpeg jobs that report progress there. */
  captureStdout?: boolean;
  /** With `captureStdout`: called with how many bytes of output there are so far (progress of a decode written to the pipe). */
  onBytes?: (bytes: number) => void;
  /** Run below normal priority (background jobs that must not slow the editor down). */
  lowPriority?: boolean;
}

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly stderr: string,
  ) {
    super(message);
    this.name = 'ProcessError';
  }
}

/** Spawns a binary with an argument array (never through a shell). */
export function runProcess(binary: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, shell: false });
    if (options.lowPriority && child.pid) {
      try {
        setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        // Not fatal: the job just runs at normal priority.
      }
    }
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let progressBuffer = '';
    let stdoutBytes = 0;

    const onAbort = (): void => {
      child.kill();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      if (options.captureStdout) {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.length;
        options.onBytes?.(stdoutBytes);
        return;
      }
      if (options.onProgress && options.durationSec) {
        progressBuffer += chunk.toString('utf8');
        const lines = progressBuffer.split('\n');
        progressBuffer = lines.pop() ?? '';
        const seconds = lastOutTimeSeconds(lines);
        if (seconds !== null) {
          options.onProgress(Math.min(1, Math.max(0, seconds / options.durationSec)));
        }
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk);
      // Keep only the tail of very chatty stderr output.
      if (stderrChunks.length > 200) stderrChunks.splice(0, stderrChunks.length - 200);
    });
    child.on('error', (err) => {
      options.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      options.signal?.removeEventListener('abort', onAbort);
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (options.signal?.aborted) {
        reject(new ProcessError('Cancelled', code ?? -1, stderr));
        return;
      }
      if (code !== 0) {
        reject(new ProcessError(`${binaryName(binary)} exited with code ${code}: ${tail(stderr)}`, code ?? -1, stderr));
        return;
      }
      options.onProgress?.(1);
      resolve({ code: 0, stdout: Buffer.concat(stdoutChunks), stderr });
    });
  });
}

/** Extracts the latest `out_time_us` / `out_time_ms` value from ffmpeg `-progress` lines, in seconds. */
export function lastOutTimeSeconds(lines: string[]): number | null {
  let result: number | null = null;
  for (const line of lines) {
    const m = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim());
    if (m?.[1]) result = Number(m[1]) / 1_000_000; // both keys are microseconds in ffmpeg
  }
  return result;
}

function binaryName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function tail(text: string, lines = 4): string {
  return text.trim().split(/\r?\n/).slice(-lines).join(' | ');
}

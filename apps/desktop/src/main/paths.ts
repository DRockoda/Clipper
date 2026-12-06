import { app } from 'electron';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Repo root when running from source (apps/desktop is the Electron app path). */
export function repoRoot(): string {
  return resolve(app.getAppPath(), '..', '..');
}

/** Folder holding ffmpeg.exe / ffprobe.exe and their DLLs. */
export function binDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'bin') : join(repoRoot(), 'resources', 'bin');
}

export function ffmpegPath(): string {
  return join(binDir(), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
}

export function ffprobePath(): string {
  return join(binDir(), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
}

export function ffmpegAvailable(): boolean {
  return existsSync(ffmpegPath()) && existsSync(ffprobePath());
}

/**
 * Machine-local data (caches, browser session). Kept out of the roaming profile so large caches
 * don't sync between PCs.
 */
export function localDataDir(): string {
  return join(process.env.LOCALAPPDATA ?? app.getPath('userData'), 'TheClipper');
}

export function cacheDir(): string {
  return join(localDataDir(), 'cache');
}

export function logsDir(): string {
  return app.getPath('logs');
}

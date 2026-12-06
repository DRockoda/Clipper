import { app, type BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IPC, type UpdaterStatus } from '../shared/ipc';
import { log } from './logging';

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

let status: UpdaterStatus = { state: 'idle', currentVersion: app.getVersion() };
let window: BrowserWindow | null = null;
let channel: 'stable' | 'beta' = 'stable';

/** Beta gets GitHub pre-releases too (Settings → Updates). Takes effect at the next check. */
export function setUpdateChannel(next: 'stable' | 'beta'): void {
  channel = next;
  autoUpdater.allowPrerelease = process.env.CLIPPER_UPDATE_CHANNEL === 'beta' || channel === 'beta';
  // Moving back to stable may mean "downgrading" from a beta; electron-updater only does that when asked.
  autoUpdater.allowDowngrade = channel === 'stable' && /-/.test(app.getVersion());
}

function setStatus(next: Omit<UpdaterStatus, 'currentVersion'>): void {
  status = { ...next, currentVersion: app.getVersion() };
  if (window && !window.isDestroyed()) window.webContents.send(IPC.updaterStatus, status);
}

export function getUpdaterStatus(): UpdaterStatus {
  return status;
}

/**
 * Auto-update from GitHub Releases (docs/SPEC.md §9.1). Downloads in the background, then the
 * user chooses when to restart. Only runs in the installed app.
 *
 * CLIPPER_UPDATE_URL points the updater at another feed (a folder served over HTTP with
 * latest.yml + the installer), used to test updates end to end without publishing a release.
 */
export function initUpdater(win: BrowserWindow): void {
  window = win;
  if (!app.isPackaged) {
    setStatus({ state: 'disabled', message: 'Updates are checked in the installed app.' });
    return;
  }

  autoUpdater.logger = log;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  setUpdateChannel(channel);
  const overrideUrl = process.env.CLIPPER_UPDATE_URL;
  if (!overrideUrl && !updatesConfigured()) {
    setStatus({ state: 'disabled', message: 'This build was made without an update source.' });
    return;
  }
  if (overrideUrl) {
    log.info(`updater: using override feed ${overrideUrl}`);
    autoUpdater.setFeedURL({ provider: 'generic', url: overrideUrl });
  }

  autoUpdater.on('checking-for-update', () => setStatus({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => setStatus({ state: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => setStatus({ state: 'not-available' }));
  autoUpdater.on('download-progress', (p) => setStatus({ state: 'downloading', version: status.version, percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => setStatus({ state: 'downloaded', version: info.version }));
  autoUpdater.on('error', (err) => {
    log.warn('updater error', err);
    // Being offline during a background check isn't worth a warning; a failed download is.
    if (status.state === 'downloading') setStatus({ state: 'error', message: err?.message ?? String(err) });
    else setStatus({ state: 'idle', message: err?.message ?? String(err) });
  });

  const check = (): void => {
    autoUpdater.checkForUpdates().catch((err: unknown) => log.warn('update check failed', err));
  };
  setTimeout(check, 5_000);
  setInterval(check, CHECK_INTERVAL_MS);
}

export async function checkForUpdates(): Promise<void> {
  if (!app.isPackaged) return;
  await autoUpdater.checkForUpdates();
}

export function installUpdate(): void {
  if (status.state !== 'downloaded') return;
  // isSilent=false shows the installer progress; isForceRunAfter=true relaunches the app.
  autoUpdater.quitAndInstall(false, true);
}

/** False for installers built without CLIPPER_GH_OWNER (see electron-builder.config.cjs). */
function updatesConfigured(): boolean {
  const file = join(process.resourcesPath, 'app-update.yml');
  if (!existsSync(file)) return false;
  return !readFileSync(file, 'utf8').includes('updates-not-configured');
}

import { ToolManager } from '@clipper/media';
import { app, net } from 'electron';
import { join } from 'node:path';
import type { ToolsStatus } from '../shared/ipc';
import { log } from './logging';
import { localDataDir } from './paths';

export function toolsDir(): string {
  return join(localDataDir(), 'tools');
}

/** The app's yt-dlp/Deno manager: Electron's network stack (system proxy), the app's logs, the local data folder. */
export function createToolsManager(emit: (status: ToolsStatus) => void, autoUpdate: () => boolean): ToolManager {
  return new ToolManager({
    dir: toolsDir(),
    fetch: (url, init) => net.fetch(url, init),
    userAgent: `TheClipper/${app.getVersion()}`,
    emit,
    autoUpdate,
    log: { info: (m) => log.info(m), warn: (m, err) => log.warn(m, err) },
  });
}

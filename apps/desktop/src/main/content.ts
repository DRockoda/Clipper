import { ContentStore, type ContentSnapshot } from '@clipper/media';
import { app, net } from 'electron';
import { join } from 'node:path';
import { log } from './logging';
import { localDataDir, repoRoot } from './paths';

/** The hosted manifest (the public repo's main branch). Packs it lists are fetched from the same server. */
export const CONTENT_MANIFEST_URL = 'https://raw.githubusercontent.com/DRockoda/Clipper/main/content/content-manifest.json';

/** Packs shipped with the app (extraResources in the installer, content/packs in the repo). */
export function builtInContentDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'content') : join(repoRoot(), 'content', 'packs');
}

/** Downloaded packs. End-to-end runs keep theirs in the run's own user-data folder. */
export function contentCacheDir(): string {
  return process.env['CLIPPER_CAPTURE'] ? join(app.getPath('userData'), 'content') : join(localDataDir(), 'content');
}

/**
 * Development builds can point at another manifest (CLIPPER_CONTENT_MANIFEST, e.g. a local test
 * server); end-to-end runs without one stay offline.
 */
function manifestUrl(): string | null {
  const override = app.isPackaged ? undefined : process.env['CLIPPER_CONTENT_MANIFEST'];
  if (override) return override;
  return process.env['CLIPPER_CAPTURE'] ? null : CONTENT_MANIFEST_URL;
}

export function createContentStore(emit: (snapshot: ContentSnapshot) => void, autoUpdate: () => boolean): ContentStore {
  return new ContentStore({
    builtInDir: builtInContentDir(),
    cacheDir: contentCacheDir(),
    manifestUrl: manifestUrl(),
    appVersion: app.getVersion(),
    fetch: (url, init) => net.fetch(url, init),
    userAgent: `TheClipper/${app.getVersion()}`,
    emit,
    autoUpdate,
    log: { info: (m) => log.info(m), warn: (m, err) => log.warn(m, err) },
  });
}

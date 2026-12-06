import { randomUUID } from 'node:crypto';
import { basename, resolve } from 'node:path';
import type { MediaHandle } from '../shared/ipc';

/**
 * Tracks which files the renderer is allowed to touch. The renderer can only ingest files the
 * user picked in a dialog (or passed on the command line), and can only read files registered
 * here, through opaque ids. It never gets general file-system access.
 */
export class MediaRegistry {
  private readonly byId = new Map<string, { path: string; name: string }>();
  private readonly byPath = new Map<string, string>();
  private readonly allowed = new Set<string>();

  allow(path: string): void {
    this.allowed.add(normalize(path));
  }

  isAllowed(path: string): boolean {
    return this.allowed.has(normalize(path));
  }

  register(path: string, name = basename(path)): MediaHandle {
    const key = normalize(path);
    let id = this.byPath.get(key);
    if (!id) {
      id = randomUUID().replace(/-/g, '');
      this.byId.set(id, { path, name });
      this.byPath.set(key, id);
    }
    return { id, name, path, url: `clipper-media://media/${id}` };
  }

  resolve(id: string): { path: string; name: string } | undefined {
    return this.byId.get(id);
  }
}

function normalize(path: string): string {
  const abs = resolve(path);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

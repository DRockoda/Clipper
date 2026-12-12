import { mediaFilePath, migrateProject, ProjectSchema, type Project } from '@clipper/core';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import type { RecentProject, RecoverableProject } from '../shared/ipc';

/**
 * Project files, recent projects and autosave/crash recovery (SPEC §6.2). No Electron imports, so
 * it can be tested against a temp folder.
 *
 * Autosave: every snapshot goes to <autosaveRoot>/<projectId>/<time>.clipper (newest 20 kept), and
 * meta.json says whether the newest snapshot holds changes that never reached the project file.
 * Saving or discarding clears that flag, so a flag still set at startup means the app didn't close
 * normally, and the snapshot is offered for recovery.
 */

export const PROJECT_EXTENSION = 'clipper';
const RECENT_LIMIT = 10;
/** How many projects the recycle bin keeps before the oldest drop out of it (their files stay where they are). */
const BIN_LIMIT = 100;
const AUTOSAVE_KEEP = 20;

export interface LoadedProject {
  project: Project;
  /** Media whose file is missing at both its saved path and its path relative to the project. */
  missingMediaIds: string[];
}

/** Reads, migrates and validates a project file; relinks media that moved along with the project folder. */
export async function readProjectFile(path: string): Promise<LoadedProject> {
  const raw: unknown = JSON.parse(await readFile(path, 'utf8'));
  return resolveMediaPaths(migrateProject(raw), dirname(path));
}

export function resolveMediaPaths(project: Project, projectDir: string | null): LoadedProject {
  const missingMediaIds: string[] = [];
  const media = project.media.map((m) => {
    const path = mediaFilePath(m.origin);
    if (path && existsSync(path)) return m;
    if (projectDir && m.origin.relPath) {
      const moved = resolve(projectDir, m.origin.relPath);
      if (existsSync(moved)) return { ...m, origin: { ...m.origin, path: moved } };
    }
    missingMediaIds.push(m.id);
    return m;
  });
  return { project: { ...project, media }, missingMediaIds };
}

/** Validates and writes a project file atomically, recording media paths relative to it. */
export async function writeProjectFile(path: string, project: Project): Promise<void> {
  const dir = dirname(path);
  const withRel: Project = {
    ...project,
    media: project.media.map((m) => {
      const path = mediaFilePath(m.origin);
      if (!path) return m;
      const rel = relative(dir, path);
      // Different drive: no relative path.
      const relPath = rel && !isAbsolute(rel) ? rel.split('\\').join('/') : undefined;
      return { ...m, origin: { ...m.origin, relPath } };
    }),
  };
  await atomicWrite(path, JSON.stringify(ProjectSchema.parse(withRel), null, 2));
}

/** Writes to a temp file in the same folder, then renames over the target. Retries briefly if the file is locked. */
export async function atomicWrite(path: string, data: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID().slice(0, 8)}.tmp`;
  await writeFile(tmp, data, 'utf8');
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(tmp, path);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
        await unlink(tmp).catch(() => undefined);
        throw err;
      }
      await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
    }
  }
}

export function withProjectExtension(path: string): string {
  return extname(path).toLowerCase() === `.${PROJECT_EXTENSION}` ? path : `${path}.${PROJECT_EXTENSION}`;
}

// ------------------------------------------------------------------ recents

export class RecentProjects {
  constructor(private readonly file: string) {}

  async list(): Promise<RecentProject[]> {
    let items: RecentProject[];
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8')) as { items?: RecentProject[] };
      items = (parsed.items ?? []).filter((i) => typeof i?.path === 'string' && typeof i?.name === 'string');
    } catch {
      return [];
    }
    return items.map((i) => ({ ...i, missing: !existsSync(i.path) }));
  }

  async has(path: string): Promise<boolean> {
    const key = norm(path);
    return (await this.list()).some((i) => !i.removedAt && norm(i.path) === key);
  }

  async add(path: string, name: string, now = new Date()): Promise<void> {
    const key = norm(path);
    const items = await this.list();
    const rest = items.filter((i) => norm(i.path) !== key);
    // Opening or saving again keeps the picture it had (and takes the project out of the recycle bin).
    const thumbnail = items.find((i) => norm(i.path) === key)?.thumbnail;
    const kept = [
      { path, name, openedAt: now.toISOString(), missing: false, ...(thumbnail ? { thumbnail } : {}) },
      ...rest.filter((i) => !i.removedAt),
    ];
    await this.write([...kept.slice(0, RECENT_LIMIT), ...rest.filter((i) => i.removedAt).slice(0, BIN_LIMIT)]);
  }

  /** The picture shown for a project already in the list; for any other path nothing happens. */
  async setThumbnail(path: string, thumbnail: string): Promise<void> {
    const key = norm(path);
    const items = await this.list();
    if (!items.some((i) => norm(i.path) === key)) return;
    await this.write(items.map((i) => (norm(i.path) === key ? { ...i, thumbnail } : i)));
  }

  /** Puts a project in the recycle bin: it leaves the recent list but can come back. */
  async remove(path: string, now = new Date()): Promise<void> {
    const key = norm(path);
    await this.write((await this.list()).map((i) => (norm(i.path) === key && !i.removedAt ? { ...i, removedAt: now.toISOString() } : i)));
  }

  /** Brings binned projects back to the recent list (the list's own limit applies to the oldest). */
  async restore(paths: string[]): Promise<void> {
    const keys = new Set(paths.map(norm));
    const items = (await this.list()).map((i): RecentProject => {
      if (!keys.has(norm(i.path)) || !i.removedAt) return i;
      const { removedAt: _r, ...back } = i;
      return back;
    });
    const live = items.filter((i) => !i.removedAt).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
    await this.write([...live.slice(0, RECENT_LIMIT), ...items.filter((i) => i.removedAt)]);
  }

  /** Forgets binned projects for good; only the entries in the bin can be dropped, and the paths of those are returned. */
  async purge(paths: string[]): Promise<string[]> {
    const keys = new Set(paths.map(norm));
    const items = await this.list();
    const gone = items.filter((i) => i.removedAt && keys.has(norm(i.path)));
    await this.write(items.filter((i) => !gone.includes(i)));
    return gone.map((i) => i.path);
  }

  private async write(items: RecentProject[]): Promise<void> {
    await atomicWrite(this.file, JSON.stringify({ version: 1, items: items.map(({ missing: _m, ...i }) => i) }, null, 2));
  }
}

// ------------------------------------------------------------------ autosave

interface AutosaveMeta {
  projectId: string;
  name: string;
  filePath: string | null;
  latest: string;
  savedAt: string;
  unsaved: boolean;
}

export class Autosaver {
  constructor(private readonly root: string) {}

  /** Writes a snapshot of unsaved work and prunes old ones. */
  async snapshot(project: Project, filePath: string | null, now = new Date()): Promise<void> {
    const valid = ProjectSchema.parse(project);
    const dir = this.dirFor(valid.id);
    await mkdir(dir, { recursive: true });
    const file = `${now.toISOString().replace(/[:.]/g, '-')}.${PROJECT_EXTENSION}`;
    await atomicWrite(join(dir, file), JSON.stringify(valid));
    const meta: AutosaveMeta = { projectId: valid.id, name: valid.name, filePath, latest: file, savedAt: now.toISOString(), unsaved: true };
    await atomicWrite(join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
    await this.prune(dir);
  }

  /** The project's changes are now in its file (or were thrown away): nothing to recover. */
  async markClean(projectId: string, filePath?: string | null): Promise<void> {
    const meta = await this.readMeta(projectId);
    if (!meta) return;
    await atomicWrite(
      join(this.dirFor(projectId), 'meta.json'),
      JSON.stringify({ ...meta, unsaved: false, filePath: filePath === undefined ? meta.filePath : filePath }, null, 2),
    );
  }

  /** Snapshots left with unsaved changes, newest first. */
  async recoverable(): Promise<RecoverableProject[]> {
    let ids: string[];
    try {
      ids = await readdir(this.root);
    } catch {
      return [];
    }
    const out: RecoverableProject[] = [];
    for (const id of ids) {
      const meta = await this.readMeta(id);
      if (!meta?.unsaved) continue;
      if (!existsSync(join(this.dirFor(id), meta.latest))) continue;
      out.push({ projectId: meta.projectId, name: meta.name, filePath: meta.filePath, savedAt: meta.savedAt });
    }
    return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  /** Loads the newest snapshot for recovery. */
  async load(projectId: string): Promise<{ loaded: LoadedProject; filePath: string | null }> {
    const meta = await this.readMeta(projectId);
    if (!meta) throw new Error('Nothing to recover for this project.');
    const raw: unknown = JSON.parse(await readFile(join(this.dirFor(projectId), meta.latest), 'utf8'));
    const filePath = meta.filePath;
    return { loaded: resolveMediaPaths(migrateProject(raw), filePath ? dirname(filePath) : null), filePath };
  }

  async remove(projectId: string): Promise<void> {
    await rm(this.dirFor(projectId), { recursive: true, force: true });
  }

  private dirFor(projectId: string): string {
    // Project ids are generated by the app, but never trust them as path segments.
    const safe = projectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    return join(this.root, safe);
  }

  private async readMeta(projectId: string): Promise<AutosaveMeta | null> {
    try {
      return JSON.parse(await readFile(join(this.dirFor(projectId), 'meta.json'), 'utf8')) as AutosaveMeta;
    } catch {
      return null;
    }
  }

  private async prune(dir: string): Promise<void> {
    const snapshots = (await readdir(dir)).filter((f) => f.endsWith(`.${PROJECT_EXTENSION}`)).sort();
    const old = snapshots.slice(0, Math.max(0, snapshots.length - AUTOSAVE_KEEP));
    await Promise.all(old.map((f) => unlink(join(dir, f)).catch(() => undefined)));
  }
}

/** Size of everything under a folder, for the cache settings panel. */
export async function folderSize(dir: string): Promise<number> {
  let total = 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += await folderSize(p);
    else total += (await stat(p).catch(() => ({ size: 0 }))).size;
  }
  return total;
}

export function projectNameFromPath(path: string): string {
  return basename(path, extname(path));
}

function norm(path: string): string {
  const abs = resolve(path);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

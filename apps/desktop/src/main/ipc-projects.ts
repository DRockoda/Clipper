import { devDialogs } from './dev-dialogs';
import { ProjectSchema, ProjectVersionError, type Project } from '@clipper/core';
import { app, dialog, shell, type BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { IPC, type OpenedProject, type ProjectState } from '../shared/ipc';
import { handle } from './ipc-handle';
import { log } from './logging';
import { isMediaPath } from './media-extensions';
import type { MediaRegistry } from './media-registry';
import { localDataDir } from './paths';
import {
  Autosaver,
  PROJECT_EXTENSION,
  projectNameFromPath,
  readProjectFile,
  RecentProjects,
  withProjectExtension,
  writeProjectFile,
  type LoadedProject,
} from './projects';

interface ProjectIpcDeps {
  getWindow: () => BrowserWindow | null;
  registry: MediaRegistry;
}

const FILTERS = [{ name: 'The Clipper project', extensions: [PROJECT_EXTENSION] }];

/** Project files the renderer may write to without a dialog: ones the user opened or saved via a dialog. */
const knownProjectPaths = new Set<string>();
/** A project's picture: a small JPEG and nothing else. */
const THUMBNAIL = z
  .string()
  .max(200_000)
  .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/);
let projectState: ProjectState | null = null;
let closeConfirmed = false;

export function registerProjectIpc({ getWindow, registry }: ProjectIpcDeps): void {
  const recents = new RecentProjects(join(app.getPath('userData'), 'recent.json'));
  const autosaver = new Autosaver(join(localDataDir(), 'autosave'));

  /** Lets the renderer read the project's media (only media file types, never arbitrary files). */
  const allowMedia = (project: Project): void => {
    for (const m of project.media) {
      if (m.origin.type === 'file' && isMediaPath(m.origin.path)) registry.allow(m.origin.path);
      if (m.origin.type === 'url' && m.origin.path && isMediaPath(m.origin.path)) registry.allow(m.origin.path);
    }
  };

  const opened = (loaded: LoadedProject, path: string | null, recovered: boolean): OpenedProject => {
    allowMedia(loaded.project);
    if (path) knownProjectPaths.add(key(path));
    // A saved project is named after its file (it may have been renamed in Explorer).
    const project = path && !recovered ? { ...loaded.project, name: projectNameFromPath(path) } : loaded.project;
    return { project, path, missingMediaIds: loaded.missingMediaIds, recovered };
  };

  handle(IPC.projectOpen, async (_e, maybePath: unknown): Promise<OpenedProject | null> => {
    let path = z.string().min(1).optional().parse(maybePath);
    if (path) {
      if (!(await recents.has(path)) && !knownProjectPaths.has(key(path))) throw new Error('Unknown project path');
    } else {
      const win = getWindow();
      const options: Electron.OpenDialogOptions = { title: 'Open project', properties: ['openFile'], filters: FILTERS };
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (result.canceled || !result.filePaths[0]) return null;
      path = result.filePaths[0];
    }
    let loaded: LoadedProject;
    try {
      loaded = await readProjectFile(path);
    } catch (err) {
      log.warn(`open project failed: ${path}`, err);
      if (err instanceof ProjectVersionError) throw new Error(err.message, { cause: err });
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') throw new Error('The project file no longer exists.', { cause: err });
      throw new Error("This file isn't a project The Clipper can read.", { cause: err });
    }
    await recents.add(path, projectNameFromPath(path));
    log.info(`opened project ${path} (${loaded.project.media.length} media, ${loaded.missingMediaIds.length} missing)`);
    return opened(loaded, path, false);
  });

  handle(IPC.projectSave, async (_e, request: unknown): Promise<{ path: string; name: string } | null> => {
    const req = z.object({ project: z.unknown(), path: z.string().min(1).nullable(), saveAs: z.boolean() }).parse(request);
    const project = ProjectSchema.parse(req.project);
    let target = !req.saveAs && req.path && knownProjectPaths.has(key(req.path)) ? req.path : devDialogs.projectSave;
    if (!target) {
      const win = getWindow();
      const options: Electron.SaveDialogOptions = {
        title: req.saveAs ? 'Save project as' : 'Save project',
        defaultPath: req.path ?? join(app.getPath('documents'), `${safeFileName(project.name) || 'Untitled project'}.${PROJECT_EXTENSION}`),
        filters: FILTERS,
      };
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return null;
      target = withProjectExtension(result.filePath);
    }
    const name = projectNameFromPath(target);
    await writeProjectFile(target, { ...project, name });
    knownProjectPaths.add(key(target));
    await recents.add(target, name);
    await autosaver.markClean(project.id, target);
    log.info(`saved project ${target}`);
    return { path: target, name };
  });

  handle(IPC.projectRecent, () => recents.list());
  handle(IPC.projectRemoveRecent, (_e, path: unknown) => recents.remove(z.string().min(1).parse(path)));
  handle(IPC.projectRestoreRecent, (_e, paths: unknown) => recents.restore(z.array(z.string().min(1)).max(500).parse(paths)));
  handle(IPC.projectDeleteRecent, async (_e, paths: unknown) => {
    // Only what is in the bin can go, and the file is moved to the system's recycle bin rather than erased.
    const gone = await recents.purge(z.array(z.string().min(1)).max(500).parse(paths));
    for (const path of gone) {
      knownProjectPaths.delete(key(path));
      try {
        if (existsSync(path)) await shell.trashItem(path);
      } catch (err) {
        log.warn(`couldn't move ${path} to the recycle bin`, err);
      }
    }
  });
  handle(IPC.projectThumbnail, (_e, path: unknown, dataUrl: unknown) =>
    recents.setThumbnail(z.string().min(1).parse(path), THUMBNAIL.parse(dataUrl)),
  );

  handle(IPC.projectAutosave, async (_e, project: unknown, path: unknown) => {
    const p = z.string().min(1).nullable().parse(path);
    // Only remember a file path the user actually chose; recovery later trusts it.
    await autosaver.snapshot(ProjectSchema.parse(project), p && knownProjectPaths.has(key(p)) ? p : null);
  });

  handle(IPC.projectDiscard, (_e, projectId: unknown) => autosaver.markClean(z.string().min(1).parse(projectId)));
  handle(IPC.projectRecoverable, () => autosaver.recoverable());

  handle(IPC.projectRecover, async (_e, projectId: unknown): Promise<OpenedProject> => {
    const { loaded, filePath } = await autosaver.load(z.string().min(1).parse(projectId));
    const path = filePath && filePath.toLowerCase().endsWith(`.${PROJECT_EXTENSION}`) ? filePath : null;
    log.info(`recovered project ${loaded.project.id} (${path ?? 'never saved'})`);
    return opened(loaded, path, true);
  });

  handle(IPC.projectSetState, async (_e, state: unknown) => {
    const next = z
      .object({ projectId: z.string().min(1), name: z.string(), dirty: z.boolean() })
      .nullable()
      .parse(state);
    const win = getWindow();
    if (!next) {
      // Project closed (back to the welcome screen).
      projectState = null;
      if (win && !win.isDestroyed()) win.setTitle('The Clipper');
      return;
    }
    // Back to a clean state (saved, or undone to the saved version): nothing to recover.
    if (projectState?.dirty && !next.dirty && projectState.projectId === next.projectId) await autosaver.markClean(next.projectId);
    projectState = next;
    if (win && !win.isDestroyed()) win.setTitle(`${next.dirty ? '• ' : ''}${next.name || 'Untitled project'} — The Clipper`);
  });

  handle(IPC.confirmClose, () => {
    closeConfirmed = true;
    getWindow()?.close();
  });
}

/** Asks the renderer first when the window closes with unsaved changes. */
export function attachCloseGuard(win: BrowserWindow): void {
  win.on('close', (event) => {
    if (closeConfirmed || !projectState?.dirty) return;
    event.preventDefault();
    win.webContents.send(IPC.closeRequest);
  });
}

function safeFileName(name: string): string {
  return name
    .replace(/[<>:"/\\|?*]/g, '_')
    .trim()
    .slice(0, 120);
}

function key(path: string): string {
  const abs = resolve(path);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

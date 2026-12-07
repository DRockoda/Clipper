import { ProfileSchema, TemplateSchema } from '@clipper/core';
import { app, BrowserWindow, dialog } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { IPC, type ProfileAssetKind } from '../shared/ipc';
import { devDialogs } from './dev-dialogs';
import { handle } from './ipc-handle';
import { log } from './logging';
import type { MediaRegistry } from './media-registry';
import { MEDIA_EXTENSIONS } from './media-extensions';
import { ProfileStore } from './profiles';
import { UserTemplateStore } from './user-templates';

/** Profiles (SPEC §6.11) and the templates the user saved (§6.10): the files, and the dialogs that pick them. */

const FONT_EXTENSIONS = ['ttf', 'otf', 'woff', 'woff2'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];

const id = z.string().min(1).max(60);

export interface ProfileServices {
  profiles: ProfileStore;
  templates: UserTemplateStore;
}

export function registerProfileIpc(deps: { getWindow: () => BrowserWindow | null; registry: MediaRegistry }): ProfileServices {
  const root = app.getPath('userData');
  const profiles = new ProfileStore(join(root, 'profiles'), (m) => log.warn(m));
  const templates = new UserTemplateStore(join(root, 'templates'), (m) => log.warn(m));

  const broadcast = (): void => {
    const list = profiles.list();
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(IPC.profilesEvent, list);
  };

  handle(IPC.profilesList, () => profiles.list());
  handle(IPC.profilesCreate, (_e, name: unknown) => {
    const p = profiles.create(z.string().max(60).parse(name));
    broadcast();
    return p;
  });
  handle(IPC.profilesSave, (_e, profile: unknown) => {
    const p = profiles.save(ProfileSchema.parse(profile));
    broadcast();
    return p;
  });
  handle(IPC.profilesDuplicate, (_e, pid: unknown) => {
    const p = profiles.duplicate(id.parse(pid));
    broadcast();
    return p;
  });
  handle(IPC.profilesRemove, (_e, pid: unknown) => {
    profiles.remove(id.parse(pid));
    broadcast();
  });

  handle(IPC.profilesAddAsset, async (_e, pid: unknown, kind: unknown) => {
    const profileId = id.parse(pid);
    const k = z.enum(['image', 'video', 'audio', 'font']).parse(kind) as ProfileAssetKind;
    let source: string | null;
    if (devDialogs.profileAsset) {
      source = devDialogs.profileAsset;
      devDialogs.profileAsset = null;
    } else {
      const win = deps.getWindow();
      const extensions = k === 'font' ? FONT_EXTENSIONS : k === 'image' ? IMAGE_EXTENSIONS : MEDIA_EXTENSIONS;
      const options: Electron.OpenDialogOptions = {
        title: k === 'font' ? 'Add a font' : 'Choose a file',
        properties: ['openFile'],
        filters: [
          { name: k === 'font' ? 'Fonts' : k === 'image' ? 'Images' : 'Media', extensions },
          { name: 'All files', extensions: ['*'] },
        ],
      };
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      source = result.canceled ? null : (result.filePaths[0] ?? null);
    }
    if (!source) return null;
    const rel = profiles.addAsset(profileId, source);
    return rel;
  });

  handle(IPC.profilesAssetPath, (_e, pid: unknown, rel: unknown) => {
    const path = profiles.assetPath(id.parse(pid), z.string().max(200).parse(rel));
    deps.registry.allow(path);
    return path;
  });
  handle(IPC.profilesReadAsset, (_e, pid: unknown, rel: unknown) => {
    const bytes = profiles.readAsset(id.parse(pid), z.string().max(200).parse(rel));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  });
  handle(IPC.profilesPrune, (_e, pid: unknown) => profiles.prune(id.parse(pid)));

  handle(IPC.profilesExport, async (_e, pid: unknown) => {
    const profileId = id.parse(pid);
    const profile = profiles.get(profileId);
    if (!profile) throw new Error('That profile no longer exists.');
    let target: string | null;
    if (devDialogs.profileExport) {
      target = devDialogs.profileExport;
      devDialogs.profileExport = null;
    } else {
      const win = deps.getWindow();
      const options: Electron.SaveDialogOptions = {
        title: 'Export profile',
        defaultPath: join(app.getPath('documents'), `${profile.name.replace(/[\\/:*?"<>|]/g, '_')}.clipprofile`),
        filters: [{ name: 'Clipper profile', extensions: ['clipprofile'] }],
      };
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      target = result.canceled ? null : (result.filePath ?? null);
    }
    if (!target) return null;
    writeFileSync(target, profiles.pack(profileId));
    return target;
  });

  handle(IPC.profilesImport, async () => {
    let source: string | null;
    if (devDialogs.profileImport) {
      source = devDialogs.profileImport;
      devDialogs.profileImport = null;
    } else {
      const win = deps.getWindow();
      const options: Electron.OpenDialogOptions = {
        title: 'Import profile',
        properties: ['openFile'],
        filters: [{ name: 'Clipper profile', extensions: ['clipprofile'] }],
      };
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      source = result.canceled ? null : (result.filePaths[0] ?? null);
    }
    if (!source) return null;
    const profile = profiles.unpack(readFileSync(source));
    broadcast();
    return profile;
  });

  // ---------------------------------------------------------------- templates the user saved
  handle(IPC.templatesList, () => templates.list());
  handle(IPC.templatesSave, (_e, template: unknown) => templates.save({ ...TemplateSchema.parse(template), category: 'custom' }));
  handle(IPC.templatesRemove, (_e, tid: unknown) => templates.remove(id.parse(tid)));

  return { profiles, templates };
}

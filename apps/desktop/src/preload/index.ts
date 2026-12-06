import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { IPC, type ClipperApi, type DerivedEvent, type IngestEvent, type UpdaterStatus } from '../shared/ipc';

/**
 * The only bridge between the sandboxed renderer and the main process. Exposes a small, typed
 * API, never ipcRenderer itself.
 */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

const api: ClipperApi = {
  app: {
    getInfo: () => ipcRenderer.invoke(IPC.appInfo),
    openLogs: () => ipcRenderer.invoke(IPC.openLogs),
    setTheme: (source) => ipcRenderer.invoke(IPC.setTheme, source),
    revealPath: (path) => ipcRenderer.invoke(IPC.revealPath, path),
  },
  media: {
    pick: () => ipcRenderer.invoke(IPC.pickMedia),
    droppedPaths: (files) => {
      // Only real dropped files have a path; files made in script come back empty.
      const paths = files.map((f) => webUtils.getPathForFile(f)).filter(Boolean);
      return paths.length ? ipcRenderer.invoke(IPC.allowDropped, paths) : Promise.resolve([]);
    },
    ingest: (paths) => ipcRenderer.invoke(IPC.ingest, paths),
    onIngestEvent: (listener) => subscribe<IngestEvent>(IPC.ingestEvent, listener),
    onDerivedEvent: (listener) => subscribe<DerivedEvent>(IPC.derivedEvent, listener),
    denoise: (fingerprint, level) => ipcRenderer.invoke(IPC.denoise, fingerprint, level),
    saveExport: (request) => ipcRenderer.invoke(IPC.saveExport, request),
    pickExportPath: (name) => ipcRenderer.invoke(IPC.pickExportPath, name),
    cacheInfo: () => ipcRenderer.invoke(IPC.cacheInfo),
    clearCache: (keep) => ipcRenderer.invoke(IPC.clearCache, keep),
  },
  presets: {
    list: () => ipcRenderer.invoke(IPC.presetsList),
    save: (kind, preset) => ipcRenderer.invoke(IPC.presetsSave, kind, preset),
    remove: (kind, id) => ipcRenderer.invoke(IPC.presetsRemove, kind, id),
  },
  project: {
    open: (path) => ipcRenderer.invoke(IPC.projectOpen, path),
    save: (request) => ipcRenderer.invoke(IPC.projectSave, request),
    recent: () => ipcRenderer.invoke(IPC.projectRecent),
    removeRecent: (path) => ipcRenderer.invoke(IPC.projectRemoveRecent, path),
    autosave: (project, path) => ipcRenderer.invoke(IPC.projectAutosave, project, path),
    discard: (projectId) => ipcRenderer.invoke(IPC.projectDiscard, projectId),
    recoverable: () => ipcRenderer.invoke(IPC.projectRecoverable),
    recover: (projectId) => ipcRenderer.invoke(IPC.projectRecover, projectId),
    setState: (state) => ipcRenderer.invoke(IPC.projectSetState, state),
    onCloseRequest: (listener) => subscribe<void>(IPC.closeRequest, listener),
    confirmClose: () => ipcRenderer.invoke(IPC.confirmClose),
  },
  updater: {
    getStatus: () => ipcRenderer.invoke(IPC.updaterGet),
    check: () => ipcRenderer.invoke(IPC.updaterCheck),
    install: () => ipcRenderer.invoke(IPC.updaterInstall),
    onStatus: (listener) => subscribe<UpdaterStatus>(IPC.updaterStatus, listener),
  },
  bench: {
    getConfig: () => ipcRenderer.invoke(IPC.benchConfig),
    report: (result) => ipcRenderer.invoke(IPC.benchReport, result),
  },
};

contextBridge.exposeInMainWorld('clipper', api);

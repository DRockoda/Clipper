import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type ClipperApi, type IngestEvent, type UpdaterStatus } from '../shared/ipc';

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
    ingest: (paths) => ipcRenderer.invoke(IPC.ingest, paths),
    onIngestEvent: (listener) => subscribe<IngestEvent>(IPC.ingestEvent, listener),
    saveExport: (request) => ipcRenderer.invoke(IPC.saveExport, request),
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

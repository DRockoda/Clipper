import type { Profile } from '@clipper/core';
import { contextBridge, ipcRenderer, webFrame, webUtils, type IpcRendererEvent } from 'electron';
import {
  IPC,
  type ClipperApi,
  type ContentState,
  type DerivedEvent,
  type ExportJob,
  type ExportWork,
  type IngestEvent,
  type LinkJob,
  type ToolsStatus,
  type UpdaterStatus,
} from '../shared/ipc';
import type { Settings } from '../shared/settings';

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
    openFolder: (folder) => ipcRenderer.invoke(IPC.appOpenFolder, folder),
    diagnostics: () => ipcRenderer.invoke(IPC.appDiagnostics),
    systemInfo: () => ipcRenderer.invoke(IPC.appSystemInfo),
    setTheme: (source) => ipcRenderer.invoke(IPC.setTheme, source),
    setZoom: (factor) => webFrame.setZoomFactor(Math.min(2, Math.max(0.5, Number(factor) || 1))),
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
    cancelIngest: (jobId, index) => ipcRenderer.invoke(IPC.cancelIngest, jobId, index),
    onDerivedEvent: (listener) => subscribe<DerivedEvent>(IPC.derivedEvent, listener),
    cleanAudio: (fingerprint, steps) => ipcRenderer.invoke(IPC.cleanAudio, fingerprint, steps),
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
    restoreRecent: (paths) => ipcRenderer.invoke(IPC.projectRestoreRecent, paths),
    deleteRecent: (paths) => ipcRenderer.invoke(IPC.projectDeleteRecent, paths),
    setThumbnail: (path, dataUrl) => ipcRenderer.invoke(IPC.projectThumbnail, path, dataUrl),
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
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    update: (patch) => ipcRenderer.invoke(IPC.settingsUpdate, patch),
    onChange: (listener) => subscribe<Settings>(IPC.settingsEvent, listener),
    pickFolder: (kind) => ipcRenderer.invoke(IPC.pickFolder, kind),
  },
  tools: {
    status: () => ipcRenderer.invoke(IPC.toolsStatus),
    ensure: () => ipcRenderer.invoke(IPC.toolsEnsure),
    update: () => ipcRenderer.invoke(IPC.toolsUpdate),
    findUpdates: () => ipcRenderer.invoke(IPC.toolsFindUpdates),
    onStatus: (listener) => subscribe<ToolsStatus>(IPC.toolsEvent, listener),
  },
  links: {
    probe: (url) => ipcRenderer.invoke(IPC.linksProbe, url),
    enqueue: (url, quality, section) => ipcRenderer.invoke(IPC.linksEnqueue, url, quality, section),
    list: () => ipcRenderer.invoke(IPC.linksList),
    control: (id, action) => ipcRenderer.invoke(IPC.linksControl, id, action),
    onJobs: (listener) => subscribe<LinkJob[]>(IPC.linksEvent, listener),
  },
  music: {
    search: (request) => ipcRenderer.invoke(IPC.musicSearch, request),
    fetch: (id) => ipcRenderer.invoke(IPC.musicFetch, id),
    waveform: (id) => ipcRenderer.invoke(IPC.musicWaveform, id),
  },
  exports: {
    enqueue: (requests) => ipcRenderer.invoke(IPC.exportsEnqueue, requests),
    list: () => ipcRenderer.invoke(IPC.exportsList),
    control: (id, action) => ipcRenderer.invoke(IPC.exportsControl, id, action),
    onJobs: (listener) => subscribe<ExportJob[]>(IPC.exportsEvent, listener),
  },
  content: {
    get: () => ipcRenderer.invoke(IPC.contentGet),
    check: () => ipcRenderer.invoke(IPC.contentCheck),
    findUpdates: () => ipcRenderer.invoke(IPC.contentFindUpdates),
    onChange: (listener) => subscribe<ContentState>(IPC.contentEvent, listener),
  },
  profiles: {
    list: () => ipcRenderer.invoke(IPC.profilesList),
    create: (name) => ipcRenderer.invoke(IPC.profilesCreate, name),
    save: (profile) => ipcRenderer.invoke(IPC.profilesSave, profile),
    duplicate: (id) => ipcRenderer.invoke(IPC.profilesDuplicate, id),
    remove: (id) => ipcRenderer.invoke(IPC.profilesRemove, id),
    addAsset: (id, kind) => ipcRenderer.invoke(IPC.profilesAddAsset, id, kind),
    assetPath: (id, rel) => ipcRenderer.invoke(IPC.profilesAssetPath, id, rel),
    readAsset: (id, rel) => ipcRenderer.invoke(IPC.profilesReadAsset, id, rel),
    prune: (id) => ipcRenderer.invoke(IPC.profilesPrune, id),
    exportFile: (id) => ipcRenderer.invoke(IPC.profilesExport, id),
    importFile: () => ipcRenderer.invoke(IPC.profilesImport),
    onChange: (listener) => subscribe<Profile[]>(IPC.profilesEvent, listener),
  },
  templates: {
    list: () => ipcRenderer.invoke(IPC.templatesList),
    save: (template) => ipcRenderer.invoke(IPC.templatesSave, template),
    remove: (id) => ipcRenderer.invoke(IPC.templatesRemove, id),
  },
  exportWorker: {
    ready: () => ipcRenderer.invoke(IPC.exportWorkerReady),
    onJob: (listener) => subscribe<ExportWork>(IPC.exportWorkerJob, listener),
    onCancel: (listener) => subscribe<string>(IPC.exportWorkerCancel, listener),
    progress: (id, progress) => ipcRenderer.invoke(IPC.exportWorkerProgress, id, progress),
    done: (id, result) => ipcRenderer.invoke(IPC.exportWorkerDone, id, result),
    fail: (id, message) => ipcRenderer.invoke(IPC.exportWorkerFail, id, message),
  },
  bench: {
    getConfig: () => ipcRenderer.invoke(IPC.benchConfig),
    report: (result) => ipcRenderer.invoke(IPC.benchReport, result),
  },
};

contextBridge.exposeInMainWorld('clipper', api);

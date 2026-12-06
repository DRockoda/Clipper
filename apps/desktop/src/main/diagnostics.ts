import type { ContentSnapshot, ToolsSnapshot } from '@clipper/media';
import type { ExportJob, GpuSummary } from '../shared/ipc';
import type { Settings } from '../shared/settings';

export interface DiagnosticsInput {
  app: { version: string; packaged: boolean; electron: string; chrome: string; os: string; arch: string };
  gpu: GpuSummary;
  ffmpegFound: boolean;
  /** GPU encoders that passed a test encode this session, per codec. */
  encoders: Record<string, string[]>;
  settings: Settings;
  tools: ToolsSnapshot;
  content: ContentSnapshot;
  cacheBytes: number;
  exports: ExportJob[];
  /** The user's home folder, replaced in the text so it doesn't show their Windows user name. */
  home: string;
}

const gb = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(2)} GB`;
const onOff = (v: boolean): string => (v ? 'on' : 'off');

/**
 * Settings → About → "Copy diagnostics": what a friend pastes when something goes wrong. Versions,
 * graphics, tools, content and settings, but no file names, folders or project details.
 */
export function diagnosticsText(d: DiagnosticsInput): string {
  const s = d.settings;
  const done = d.exports.filter((j) => j.state === 'done');
  const failed = d.exports.filter((j) => j.state === 'error');
  const keys = ['gpu_compositing', 'webgl', 'video_decode', 'video_encode'];
  const lines = [
    `The Clipper ${d.app.version} (${d.app.packaged ? 'installed' : 'development'}) · ${d.app.os} ${d.app.arch}`,
    `Electron ${d.app.electron} · Chromium ${d.app.chrome}`,
    `Graphics: ${d.gpu.devices.map((g) => `${g.description}${g.active ? ' (active)' : ''}`).join('; ') || 'unknown'}`,
    `Acceleration: ${keys.map((k) => `${k.replace(/_/g, ' ')} ${d.gpu.featureStatus[k] ?? '?'}`).join(', ')}`,
    `FFmpeg: ${d.ffmpegFound ? 'found' : 'MISSING'}`,
    `GPU encoders tested: ${
      Object.entries(d.encoders)
        .map(([codec, list]) => `${codec} ${list.join('/') || 'none'}`)
        .join(', ') || 'not yet (no exports needing them)'
    }`,
    `Tools: ${d.tools.tools.map((t) => `${t.name} ${t.version ?? 'not installed'}`).join(', ')}; last check ${d.tools.lastCheck ?? 'never'}${
      d.tools.state === 'error' ? `; error: ${d.tools.message}` : ''
    }`,
    `Content: ${d.content.info.map((p) => `${p.id} v${p.version} (${p.source})`).join(', ') || 'none'}; last check ${d.content.lastCheck ?? 'never'}${
      d.content.state === 'error' ? `; ${d.content.message}` : ''
    }`,
    `Settings: autosave ${s.autosaveSeconds} s, GPU encoding ${onOff(s.hardwareEncoding)}, cache limit ${s.cacheLimitGb} GB, tools updates ${onOff(
      s.toolsAutoUpdate,
    )}, content updates ${onOff(s.contentAutoUpdate)}, update channel ${s.updateChannel}, link quality ${s.linkQuality}, downloads folder ${
      s.downloadsFolder ? 'custom' : 'default'
    }, export folder ${s.exportFolder ? 'custom' : 'default'}`,
    `Cache: ${gb(d.cacheBytes)}`,
    `Exports this session: ${done.length} done, ${failed.length} failed${
      failed.length ? `; last error: ${failed[failed.length - 1]!.error}` : ''
    }${done.length ? `; encoders used: ${[...new Set(done.map((j) => j.encoder ?? 'FFmpeg'))].join(', ')}` : ''}`,
  ];
  return redactHome(lines.join('\n'), d.home);
}

/** Replaces the home folder (either slash direction, any case) with %USERPROFILE%. */
export function redactHome(text: string, home: string): string {
  const parts = home.split(/[\\/]+/).filter(Boolean);
  if (!parts.length) return text;
  const escape = (x: string): string => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(parts.map(escape).join('[\\\\/]+'), 'gi'), '%USERPROFILE%');
}

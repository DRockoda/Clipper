import {
  EXPORT_FORMATS,
  estimateBytes,
  expandPattern,
  exportFps,
  exportSize,
  GIF_FPS,
  GIF_RESOLUTIONS,
  MB,
  normalizeExportOptions,
  PATTERN_TOKENS,
  PLATFORM_PRESETS,
  platformPreset,
  presetFitsCanvas,
  QUALITY_LABELS,
  hasRange,
  shortDuration,
  shortRange,
  targetBitrates,
  type CoverChoice,
  type ExportFormat,
  type ExportOptions,
  type FpsChoice,
  type ResolutionChoice,
  type Short,
} from '@clipper/core';
import { Button, cn, Toggle, Select } from '@clipper/ui';
import { AlertTriangle, FolderOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import { activeShort, mediaAsset, notify, pendingCleanup, useEditor } from '../state/editor';
import { exportShorts, savedExportOptions, shortMediaIds } from '../state/exports';
import { updateSettings, useServices } from '../state/services';
import { formatDuration, Modal, SectionTitle, Segmented } from './common';

const NO_SHORTS: Short[] = [];

const FORMAT_GROUPS: Array<{ label: string; formats: ExportFormat[] }> = [
  { label: 'Video', formats: ['mp4-h264', 'mp4-h265', 'mov-h264', 'webm-vp9', 'webm-av1'] },
  { label: 'Animation', formats: ['gif'] },
  { label: 'Sound only', formats: ['mp3', 'wav', 'm4a'] },
];

const VIDEO_RESOLUTIONS: Array<{ value: ResolutionChoice; label: string }> = [
  { value: '720', label: '720p' },
  { value: '1080', label: '1080p' },
  { value: '1440', label: '1440p' },
  { value: '2160', label: '4K' },
  { value: 'custom', label: 'Custom' },
];
const VIDEO_FPS: FpsChoice[] = ['match', '24', '25', '30', '50', '60'];
const COVER: Array<{ value: CoverChoice; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'start', label: 'First frame' },
  { value: 'middle', label: 'Middle' },
  { value: 'playhead', label: 'Playhead' },
];

const ratio = (w: number, h: number): string => {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(w, h);
  const [a, b] = [w / g, h / g];
  return a > 40 || b > 40 ? `${(w / h).toFixed(2)}:1` : `${a}:${b}`;
};

const formatBytes = (n: number): string => (n < 10 * MB ? `${(n / MB).toFixed(1)} MB` : `${Math.round(n / MB)} MB`);

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const shorts = useEditor((s) => s.doc?.project.shorts ?? NO_SHORTS);
  const projectName = useEditor((s) => s.doc?.project.name ?? '');
  const media = useEditor((s) => s.media);
  const settings = useServices((s) => s.settings);
  const [selected, setSelected] = useState<string[]>(() => {
    const active = activeShort()?.id ?? shorts[0]?.id;
    return active ? [active] : [];
  });
  const [options, setOptionsRaw] = useState<ExportOptions>(() => normalizeExportOptions(savedExportOptions()));
  const [targetText, setTargetText] = useState(() => String(options.targetSizeMb ?? 50));
  const [pattern, setPattern] = useState(settings.exportPattern);
  const [region, setRegion] = useState<'whole' | 'selection'>('selection');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (patch: Partial<ExportOptions>, keepPreset = false): void =>
    setOptionsRaw((o) => normalizeExportOptions({ ...o, ...patch, ...(keepPreset ? {} : { preset: 'custom' }) }));
  const applyPreset = (id: string): void => {
    const p = platformPreset(id);
    setOptionsRaw((o) => normalizeExportOptions({ ...o, ...p.options, preset: p.id, targetSizeMb: null }));
  };

  const info = EXPORT_FORMATS[options.format];
  const chosen = shorts.filter((s) => selected.includes(s.id));
  const first = chosen[0] ?? null;
  const preset = platformPreset(options.preset);

  const rows = useMemo(
    () =>
      chosen.map((short) => {
        const size = exportSize(short.canvas, options);
        const fps = exportFps(short.canvas.fps, options.fps);
        const seconds =
          (region === 'selection' && hasRange(short) ? shortRange(short).end - shortRange(short).start : shortDuration(short)) / 1e6;
        const missing = shortMediaIds(short).filter((id) => media[id]?.status !== 'ready');
        const cleaning = pendingCleanup(short, media);
        const target = options.targetSizeMb && info.kind === 'video' ? targetBitrates(options.targetSizeMb, seconds, options.format) : null;
        return {
          short,
          size,
          seconds,
          bytes: estimateBytes(options, size, fps, seconds),
          missing,
          cleaning,
          targetError: target && 'error' in target ? target.error : null,
          fitsPreset: presetFitsCanvas(preset, short.canvas),
        };
      }),
    [chosen, options, media, info.kind, preset, region],
  );

  const empty = rows.filter((r) => r.seconds <= 0);
  const blocked = rows.some((r) => r.missing.length || r.cleaning.length || r.targetError) || empty.length > 0;
  const totalBytes = rows.every((r) => r.bytes !== null) ? rows.reduce((a, r) => a + (r.bytes ?? 0), 0) : null;
  const misfits = rows.filter((r) => !r.fitsPreset);
  const firstSize = rows[0]?.size ?? { width: 0, height: 0 };
  const previewName = first
    ? `${expandPattern(pattern || '{short}', {
        project: projectName,
        short: first.name,
        preset: preset.label,
        width: firstSize.width,
        height: firstSize.height,
        index: 1,
        date: new Date(),
      })}.${info.ext}`
    : '';

  const savePattern = (): void => {
    const p = pattern.trim() || '{project} - {short}';
    setPattern(p);
    if (p !== settings.exportPattern) void updateSettings({ exportPattern: p });
  };

  const start = async (): Promise<void> => {
    if (!chosen.length || blocked) return;
    setBusy(true);
    setError(null);
    try {
      savePattern();
      const jobs = await exportShorts(
        chosen.map((s) => s.id),
        { ...options, hardware: settings.hardwareEncoding },
        region,
      );
      notify(
        jobs.length === 1
          ? `Exporting “${jobs[0]!.shortName}”. You can keep editing.`
          : `Exporting ${jobs.length} shorts. You can keep editing.`,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err));
      setBusy(false);
    }
  };

  const toggleShort = (id: string): void => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <Modal
      title="Export"
      size="xl"
      onClose={onClose}
      footer={
        <>
          <span className="tabular mr-auto self-center text-[11px] text-subtle">
            {chosen.length === 0
              ? 'Pick at least one short'
              : `${chosen.length} short${chosen.length === 1 ? '' : 's'} · ${totalBytes === null ? 'size varies' : `about ${formatBytes(totalBytes)}`}`}
          </span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!chosen.length || blocked || busy} onClick={() => void start()}>
            {chosen.length > 1 ? `Export ${chosen.length} shorts` : 'Export'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)] gap-5">
        {/* ------------------------------------------------ shorts */}
        <section className="min-w-0">
          <SectionTitle
            action={
              shorts.length > 1 && (
                <button
                  type="button"
                  className="text-[11px] text-accent-text hover:underline"
                  onClick={() => setSelected(selected.length === shorts.length ? [] : shorts.map((s) => s.id))}
                >
                  {selected.length === shorts.length ? 'None' : 'All'}
                </button>
              )
            }
          >
            Shorts
          </SectionTitle>
          <ul className="max-h-80 space-y-1 overflow-y-auto" aria-label="Shorts to export">
            {shorts.map((s) => {
              const on = selected.includes(s.id);
              return (
                <li key={s.id}>
                  <label
                    className={cn(
                      'flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-xs',
                      on ? 'border-accent bg-accent-soft' : 'border-border hover:bg-surface-2',
                    )}
                  >
                    <input type="checkbox" checked={on} onChange={() => toggleShort(s.id)} className="accent-[var(--accent)]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-text">{s.name}</span>
                      <span className="tabular block text-[11px] text-subtle">
                        {ratio(s.canvas.width, s.canvas.height)} · {formatDuration(shortDuration(s))}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>

        {/* ------------------------------------------------ settings */}
        <div className="min-w-0 space-y-4">
          {chosen.some(hasRange) && (
            <section>
              <SectionTitle>What to export</SectionTitle>
              <div className="flex gap-1" role="radiogroup" aria-label="What to export">
                {(
                  [
                    ['selection', 'Selected region', 'Only the part between the start and end anchors'],
                    ['whole', 'Whole timeline', 'Everything on the timeline, including the greyed-out parts'],
                  ] as const
                ).map(([id, label, hint]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={region === id}
                    title={hint}
                    onClick={() => setRegion(id)}
                    className={cn(
                      'h-6 rounded-md border px-2 text-[11px] font-medium',
                      region === id ? 'border-accent bg-accent-soft text-accent-text' : 'border-border text-muted hover:text-text',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>
          )}

          <section>
            <SectionTitle>Made for</SectionTitle>
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Platform preset">
              {PLATFORM_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={options.preset === p.id}
                  title={p.hint || undefined}
                  onClick={() => applyPreset(p.id)}
                  className={cn(
                    'h-6 rounded-md border px-2 text-[11px] font-medium',
                    options.preset === p.id ? 'border-accent bg-accent-soft text-accent-text' : 'border-border text-muted hover:text-text',
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {misfits.length > 0 && preset.aspect && (
              <p className="mt-1.5 flex items-start gap-1 text-[11px] text-warning">
                <AlertTriangle size={12} className="mt-px shrink-0" />
                {misfits.length === 1 ? `“${misfits[0]!.short.name}” is` : `${misfits.length} shorts are`} not {preset.aspect.join(':')},
                the shape {preset.label} expects. Change the frame in Properties, or export as it is.
              </p>
            )}
          </section>

          <section className="grid grid-cols-2 gap-3">
            <div>
              <SectionTitle>Format</SectionTitle>
              <Select
                className="h-7 w-full rounded-md border border-border bg-surface-2 px-2 text-xs text-text outline-none focus:border-accent"
                value={options.format}
                aria-label="Format"
                onChange={(e) => set({ format: e.target.value as ExportFormat })}
              >
                {FORMAT_GROUPS.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.formats.map((f) => (
                      <option key={f} value={f}>
                        {EXPORT_FORMATS[f].label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
              <p className="mt-1 text-[11px] text-subtle">{info.hint}</p>
            </div>
            {info.kind !== 'audio' && (
              <div>
                <SectionTitle>Frame rate</SectionTitle>
                <Segmented<FpsChoice>
                  value={options.fps}
                  onChange={(fps) => set({ fps })}
                  options={(info.kind === 'gif' ? GIF_FPS : VIDEO_FPS).map((f) => ({
                    value: f,
                    label:
                      f === 'match'
                        ? `Match${first ? ` (${Math.round((first.canvas.fps.num / first.canvas.fps.den) * 100) / 100})` : ''}`
                        : f,
                  }))}
                />
              </div>
            )}
          </section>

          {info.kind !== 'audio' && (
            <section>
              <SectionTitle>Resolution</SectionTitle>
              <div className="flex items-center gap-2">
                <Segmented<ResolutionChoice>
                  className="flex-1"
                  value={options.resolution}
                  onChange={(resolution) => set({ resolution })}
                  options={info.kind === 'gif' ? GIF_RESOLUTIONS.map((r) => ({ value: r, label: `${r}p` })) : VIDEO_RESOLUTIONS}
                />
                {options.resolution === 'custom' && (
                  <label className="flex h-7 items-center gap-1 rounded-md border border-border bg-surface-2 px-2 text-xs">
                    <span className="text-subtle">Width</span>
                    <input
                      type="number"
                      min={16}
                      max={7680}
                      step={2}
                      className="tabular w-14 bg-transparent text-right text-text outline-none"
                      value={options.customWidth}
                      aria-label="Custom width"
                      onChange={(e) => set({ customWidth: Math.round(Number(e.target.value) || 0) })}
                    />
                  </label>
                )}
              </div>
              {first && (
                <p className="tabular mt-1 text-[11px] text-subtle">
                  {firstSize.width} × {firstSize.height}
                  {chosen.length > 1 && ' for the first short (each keeps its own shape)'}
                </p>
              )}
            </section>
          )}

          <section>
            <SectionTitle
              action={
                info.kind === 'video' && (
                  <Segmented<'quality' | 'size'>
                    value={options.targetSizeMb ? 'size' : 'quality'}
                    onChange={(m) => set({ targetSizeMb: m === 'size' ? Math.max(1, Number(targetText) || 50) : null }, true)}
                    options={[
                      { value: 'quality', label: 'Quality' },
                      { value: 'size', label: 'Target size' },
                    ]}
                  />
                )
              }
            >
              {options.targetSizeMb ? 'File size' : 'Quality'}
            </SectionTitle>
            {options.targetSizeMb && info.kind === 'video' ? (
              <div className="flex items-center gap-2 text-xs">
                <span>Keep each file under</span>
                <input
                  type="number"
                  min={1}
                  className="tabular h-7 w-20 rounded-md border border-border bg-surface-2 px-2 text-right text-text outline-none focus:border-accent"
                  value={targetText}
                  aria-label="Target size in MB"
                  onChange={(e) => {
                    setTargetText(e.target.value);
                    const v = Number(e.target.value);
                    if (v >= 1) set({ targetSizeMb: v }, true);
                  }}
                />
                <span>MB</span>
                <span className="text-[11px] text-subtle">Re-encoded if it comes out bigger.</span>
              </div>
            ) : (
              <>
                <input
                  type="range"
                  min={0}
                  max={4}
                  step={1}
                  value={options.quality}
                  aria-label="Quality"
                  className="w-full accent-[var(--accent)]"
                  onChange={(e) => set({ quality: Number(e.target.value) })}
                />
                <p className="tabular text-[11px] text-subtle">
                  {QUALITY_LABELS[options.quality]}
                  {rows[0]?.bytes != null && ` · about ${formatBytes(rows[0].bytes)}${chosen.length > 1 ? ' for the first short' : ''}`}
                  {info.kind === 'gif' && ' · more colours as quality goes up'}
                </p>
              </>
            )}
            {rows
              .filter((r) => r.targetError)
              .map((r) => (
                <p key={r.short.id} className="mt-1 text-[11px] text-danger">
                  {r.short.name}: {r.targetError}
                </p>
              ))}
          </section>

          <section className="space-y-2">
            {info.kind !== 'gif' && (
              <Toggle checked={options.normalizeLoudness} onChange={(v) => set({ normalizeLoudness: v }, true)} label="Normalize loudness">
                Normalize loudness <span className="text-subtle">(−14 LUFS, the level TikTok, Reels and Shorts play at)</span>
              </Toggle>
            )}
            {info.kind !== 'audio' && (
              <div className="flex items-center gap-2 text-xs">
                <span className="w-24 shrink-0 text-muted">Cover image</span>
                <Segmented<CoverChoice>
                  className="flex-1"
                  value={options.cover}
                  onChange={(cover) => set({ cover }, true)}
                  options={COVER}
                />
              </div>
            )}
            <p className="text-[11px] text-subtle">
              Graphics card encoding is {settings.hardwareEncoding ? 'on' : 'off'} (Settings › Performance).
            </p>
          </section>

          <section>
            <SectionTitle>Save to</SectionTitle>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-xs text-text" title={settings.exportFolder ?? undefined}>
                {settings.exportFolder ?? 'Videos › The Clipper › Exports'}
              </span>
              <Button
                size="sm"
                variant="secondary"
                icon={<FolderOpen size={13} />}
                onClick={() => void window.clipper.settings.pickFolder('export')}
              >
                Change…
              </Button>
            </div>
            <label className="mt-2 flex h-7 items-center gap-2 rounded-md border border-border bg-surface-2 px-2 text-xs focus-within:border-accent">
              <span className="text-subtle">Name</span>
              <input
                className="min-w-0 flex-1 bg-transparent text-text outline-none"
                value={pattern}
                spellCheck={false}
                aria-label="File name pattern"
                onChange={(e) => setPattern(e.target.value)}
                onBlur={savePattern}
              />
            </label>
            <div className="mt-1 flex flex-wrap gap-1">
              {PATTERN_TOKENS.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="rounded bg-surface-3 px-1 font-mono text-[10px] text-muted hover:text-text"
                  onClick={() => setPattern((p) => `${p}${p.endsWith(' ') || !p ? '' : ' '}${t}`)}
                >
                  {t}
                </button>
              ))}
            </div>
            {previewName && (
              <p className="mt-1 truncate text-[11px] text-subtle" title={previewName}>
                {previewName}
              </p>
            )}
          </section>

          {rows.some((r) => r.missing.length) && (
            <p className="text-xs text-danger">
              {rows
                .filter((r) => r.missing.length)
                .map((r) => r.short.name)
                .join(', ')}{' '}
              {rows.filter((r) => r.missing.length).length === 1 ? 'uses' : 'use'} media that is offline or still importing.
            </p>
          )}
          {rows.some((r) => r.cleaning.length) && (
            <p className="text-xs text-warning">
              Cleaning up noise in{' '}
              {[...new Set(rows.flatMap((r) => r.cleaning.map((c) => mediaAsset(c.mediaId)?.name ?? 'a file')))].join(', ')}. Export is
              ready when it finishes.
            </p>
          )}
          {empty.length > 0 && <p className="text-xs text-danger">{empty.map((r) => r.short.name).join(', ')}: nothing to export yet.</p>}
          {error && <p className="text-xs text-danger">{error}</p>}
        </div>
      </div>
    </Modal>
  );
}

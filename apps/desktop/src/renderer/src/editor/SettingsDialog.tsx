import { PATTERN_TOKENS } from '@clipper/core';
import { Badge, Button, cn, Kbd, ProgressBar, Toggle, Select } from '@clipper/ui';
import { Check, Copy, FolderOpen, RefreshCw } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { AppFolder, AppInfo, CacheInfo, ThemeSource } from '../../../shared/ipc';
import type { Settings } from '../../../shared/settings';
import { checkContentNow, useContent } from '../state/content';
import { useEditor } from '../state/editor';
import { setQuality, usePlayback, type PlaybackQuality } from '../state/playback';
import { updateSettings, useServices } from '../state/services';
import { useApp } from '../store';
import { Modal, Segmented } from './common';
import { DEFAULT_COMBOS, SHORTCUT_GROUPS } from './shortcut-list';
import { setAccessibility, useAccessibility, type Accessibility, type ColourVision } from '../state/accessibility';
import { comboOfEvent, normalizeCombo } from './shortcut-map';

type Section = 'general' | 'accessibility' | 'performance' | 'tools' | 'updates' | 'about';

const SECTIONS: Array<{ id: Section; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'accessibility', label: 'Accessibility' },
  { id: 'performance', label: 'Performance' },
  { id: 'tools', label: 'Link tools' },
  { id: 'updates', label: 'Updates' },
  { id: 'about', label: 'About' },
];

/** Settings (SPEC §6.15): one dialog, a section list on the left. Changes apply at once. */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [section, setSection] = useState<Section>(() => (localStorage.getItem('clipper.settingsSection') as Section | null) ?? 'general');
  const choose = (s: Section): void => {
    setSection(s);
    localStorage.setItem('clipper.settingsSection', s);
  };
  return (
    <Modal
      title="Settings"
      size="xl"
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="-mx-4 -my-3 flex h-[min(560px,70vh)]">
        <nav className="w-40 shrink-0 border-r border-border p-2" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-current={section === s.id ? 'page' : undefined}
              onClick={() => choose(s.id)}
              className={cn(
                'flex h-8 w-full items-center rounded-md px-2.5 text-left text-xs font-medium',
                section === s.id ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text',
              )}
            >
              {s.label}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto px-5 py-4" data-settings-section={section}>
          {section === 'general' && <General />}
          {section === 'accessibility' && <AccessibilitySettings />}
          {section === 'performance' && <Performance />}
          {section === 'tools' && <Tools />}
          {section === 'updates' && <Updates />}
          {section === 'about' && <About />}
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ building blocks

function Group({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="mb-6 last:mb-0">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="flex-1 text-[11px] font-semibold tracking-wide text-subtle uppercase">{title}</h3>
        {action}
      </div>
      <div className="divide-y divide-border rounded-lg border border-border bg-surface-2/40">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-xs text-text">{label}</div>
        {hint && <div className="mt-0.5 text-[11px] leading-snug text-subtle">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

function Pick<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <Select
      aria-label={label}
      className="h-7 rounded-md border border-border bg-surface-2 px-2 text-xs text-text outline-none"
      value={String(value)}
      onChange={(e) => {
        const picked = options.find((o) => String(o.value) === e.target.value);
        if (picked) onChange(picked.value);
      }}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

const openFolder = (folder: AppFolder): void => void window.clipper.app.openFolder(folder).catch(() => undefined);

const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString() : 'never');

function formatBytes(n: number): string {
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(0)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

/** "3 text styles · 1 look": what a content pack holds, leaving out what it has none of. */
function packContents(c: { textPresets: number; effectPresets: number; looks: number; safeZones: number }): string {
  const part = (n: number, one: string, many: string): string | null => (n ? `${n} ${n === 1 ? one : many}` : null);
  return (
    [
      part(c.textPresets, 'text style', 'text styles'),
      part(c.effectPresets, 'effect preset', 'effect presets'),
      part(c.looks, 'look', 'looks'),
      part(c.safeZones, 'safe zone', 'safe zones'),
    ]
      .filter(Boolean)
      .join(' · ') || 'Empty'
  );
}

function useSetting<K extends keyof Settings>(key: K): [Settings[K], (v: Settings[K]) => void] {
  const value = useServices((s) => s.settings[key]);
  return [value, (v) => void updateSettings({ [key]: v } as Partial<Settings>)];
}

// ------------------------------------------------------------------ sections

const CVD_OPTIONS: Array<{ value: ColourVision; label: string; hint: string }> = [
  { value: 'none', label: 'Standard colours', hint: 'The usual look.' },
  {
    value: 'red-green',
    label: 'Red-green safe',
    hint: 'For red-green colour blindness (protanopia and deuteranopia): blues, oranges and teals that stay apart.',
  },
  {
    value: 'blue-yellow',
    label: 'Blue-yellow safe',
    hint: 'For blue-yellow colour blindness (tritanopia): pinks, greens and greys that stay apart.',
  },
  { value: 'mono', label: 'Greys only', hint: 'No colour at all on the timeline: clips differ by their names and shapes.' },
];

/** Ways to make the app easier to see and use. They apply at once and stay on this computer. */
function AccessibilitySettings() {
  const a = useAccessibility();
  return (
    <>
      <Group title="Colours">
        <Row label="Colour vision" hint={CVD_OPTIONS.find((o) => o.value === a.colourVision)?.hint}>
          <Select
            aria-label="Colour vision"
            className="w-44"
            value={a.colourVision}
            onChange={(e) => setAccessibility({ colourVision: e.target.value as ColourVision })}
          >
            {CVD_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </Row>
        <Row label="High contrast" hint="Stronger text and clearer lines everywhere.">
          <Toggle label="High contrast" checked={a.contrast} onChange={(v) => setAccessibility({ contrast: v })} />
        </Row>
      </Group>
      <Group title="Size">
        <Row label="Interface size" hint="Makes text, buttons and panels larger or smaller. Your video is not affected.">
          <Select
            aria-label="Interface size"
            className="w-32"
            value={String(a.size)}
            onChange={(e) => setAccessibility({ size: Number(e.target.value) as Accessibility['size'] })}
          >
            {[90, 100, 110, 125, 150].map((v) => (
              <option key={v} value={String(v)}>
                {v === 100 ? '100% (normal)' : `${v}%`}
              </option>
            ))}
          </Select>
        </Row>
        <Row label="Roomy controls" hint="Taller buttons and rows, easier to hit with a mouse or a trackpad.">
          <Toggle label="Roomy controls" checked={a.roomy} onChange={(v) => setAccessibility({ roomy: v })} />
        </Row>
      </Group>
      <Group title="Movement and focus">
        <Row label="Reduce motion" hint="No sliding or fading: panels and tabs just appear.">
          <Toggle label="Reduce motion" checked={a.reduceMotion} onChange={(v) => setAccessibility({ reduceMotion: v })} />
        </Row>
        <Row label="Strong focus outline" hint="A thick outline round whatever the keyboard is on.">
          <Toggle label="Strong focus outline" checked={a.focusRing} onChange={(v) => setAccessibility({ focusRing: v })} />
        </Row>
      </Group>
    </>
  );
}

function FolderRow({
  label,
  kind,
  value,
  fallback,
}: {
  label: string;
  kind: 'downloads' | 'export';
  value: string | null;
  fallback: string;
}) {
  return (
    <Row
      label={label}
      hint={
        <span className="block max-w-80 truncate font-mono" title={value ?? undefined}>
          {value ?? fallback}
        </span>
      }
    >
      <Button
        size="sm"
        variant="ghost"
        icon={<FolderOpen size={13} />}
        onClick={() => openFolder(kind === 'export' ? 'exports' : 'downloads')}
      >
        Open
      </Button>
      <Button size="sm" onClick={() => void window.clipper.settings.pickFolder(kind)}>
        Change…
      </Button>
      {value && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void updateSettings(kind === 'export' ? { exportFolder: null } : { downloadsFolder: null })}
        >
          Default
        </Button>
      )}
    </Row>
  );
}

function General() {
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const [autosave, setAutosave] = useSetting('autosaveSeconds');
  const [quality, setLinkQuality] = useSetting('linkQuality');
  const [pattern, setPattern] = useSetting('exportPattern');
  const downloads = useServices((s) => s.settings.downloadsFolder);
  const exportsFolder = useServices((s) => s.settings.exportFolder);
  const [draft, setDraft] = useState(pattern);
  useEffect(() => setDraft(pattern), [pattern]);

  return (
    <>
      <Group title="Look">
        <Row label="Theme">
          <Segmented<ThemeSource>
            className="w-64"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
              { value: 'system', label: 'Match Windows' },
            ]}
          />
        </Row>
      </Group>
      <Group title="Saving">
        <Row label="Back up unsaved work every" hint="Used to recover your work if the app or PC stops unexpectedly.">
          <Pick
            label="Autosave interval"
            value={autosave}
            onChange={setAutosave}
            options={[15, 30, 60, 120, 300].map((s) => ({
              value: s,
              label: s < 60 ? `${s} seconds` : `${s / 60} minute${s === 60 ? '' : 's'}`,
            }))}
          />
        </Row>
      </Group>
      <Group title="Folders and names">
        <FolderRow label="Downloaded videos" kind="downloads" value={downloads} fallback="Videos › The Clipper" />
        <FolderRow label="Exports" kind="export" value={exportsFolder} fallback="Videos › The Clipper › Exports" />
        <Row label="Export file names" hint={`Words in braces are filled in: ${PATTERN_TOKENS.join(' ')}`}>
          <input
            aria-label="Export file name pattern"
            className="h-7 w-56 rounded-md border border-border bg-surface-2 px-2 font-mono text-[11px] text-text outline-none focus:border-accent"
            value={draft}
            maxLength={200}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              const next = draft.trim();
              if (next && next !== pattern) setPattern(next);
              else setDraft(pattern);
            }}
          />
        </Row>
      </Group>
      <Group title="Links">
        <Row label="Download quality" hint="Picked first in the link dialog; you can change it per download.">
          <Pick
            label="Link download quality"
            value={quality}
            onChange={setLinkQuality}
            options={[
              { value: 'best', label: 'Best available' },
              { value: '1080', label: '1080p' },
              { value: '720', label: '720p' },
              { value: 'audio', label: 'Sound only' },
            ]}
          />
        </Row>
      </Group>
    </>
  );
}

function Performance() {
  const preview = usePlayback((s) => s.quality);
  const [hardware, setHardware] = useSetting('hardwareEncoding');
  const [limit, setLimit] = useSetting('cacheLimitGb');
  const runtime = useEditor((s) => s.media);
  const [cache, setCache] = useState<CacheInfo | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void window.clipper.media.cacheInfo().then(setCache);
  }, []);
  const clear = async (): Promise<void> => {
    setBusy(true);
    const keep = Object.values(runtime)
      .map((r) => r.summary?.fingerprint)
      .filter((f): f is string => !!f);
    try {
      setCache(await window.clipper.media.clearCache(keep));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Group title="Preview">
        <Row label="Playback resolution" hint="Lower is smoother on slow PCs. Exports are always full quality.">
          <Segmented<string>
            className="w-48"
            value={String(preview)}
            onChange={(v) => setQuality(Number(v) as PlaybackQuality)}
            options={[
              { value: '1', label: 'Full' },
              { value: '0.5', label: '1/2' },
              { value: '0.25', label: '1/4' },
            ]}
          />
        </Row>
      </Group>
      <Group title="Export">
        <Row
          label="Use the graphics card to encode"
          hint="NVIDIA, Intel or AMD encoders are much faster. Turn this off if exports fail or look wrong; the app also falls back on its own."
        >
          <Toggle label="Use the graphics card to encode" checked={hardware} onChange={setHardware} />
        </Row>
      </Group>
      <Group title="Cache">
        <Row
          label="Converted copies, thumbnails and waveforms"
          hint={cache ? `${formatBytes(cache.sizeBytes)} used. Rebuilt automatically when a project needs them again.` : 'Measuring…'}
        >
          <Button size="sm" variant="ghost" icon={<FolderOpen size={13} />} onClick={() => openFolder('cache')}>
            Open
          </Button>
          <Button size="sm" disabled={busy || !cache?.sizeBytes} onClick={() => void clear()}>
            Clear unused
          </Button>
        </Row>
        <Row label="Keep the cache under" hint="Checked when the app starts; the media used longest ago goes first.">
          <Pick
            label="Cache size limit"
            value={limit}
            onChange={setLimit}
            options={[5, 10, 20, 50, 100, 200].map((g) => ({ value: g, label: `${g} GB` }))}
          />
        </Row>
      </Group>
    </>
  );
}

function Tools() {
  const status = useServices((s) => s.tools);
  const [auto, setAuto] = useSetting('toolsAutoUpdate');
  const [error, setError] = useState<string | null>(null);
  const busy = status?.state === 'checking' || status?.state === 'installing';
  const run = (fn: () => Promise<unknown>): void => {
    setError(null);
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };
  return (
    <>
      <p className="mb-4 text-[11px] leading-relaxed text-subtle">
        Importing from a link uses two free tools, downloaded the first time you paste a link and checked against their published checksums.
        Sites change often, so keeping them current is what keeps links working.
      </p>
      <Group
        title="Installed"
        action={
          <Button size="sm" variant="ghost" icon={<FolderOpen size={13} />} onClick={() => openFolder('tools')}>
            Open folder
          </Button>
        }
      >
        {(status?.tools ?? []).map((t) => (
          <Row key={t.id} label={t.name} hint={`${t.purpose} · ${t.licence}`}>
            {t.version ? <Badge tone="success">{t.version}</Badge> : <Badge>Not installed</Badge>}
          </Row>
        ))}
        {busy && (
          <div className="px-3 py-2.5">
            <div className="mb-1.5 text-[11px] text-muted">{status?.message}</div>
            <ProgressBar value={status?.fraction ?? -1} label="Tools progress" />
          </div>
        )}
      </Group>
      {(error || status?.state === 'error') && <p className="-mt-3 mb-4 text-[11px] text-danger">{error ?? status?.message}</p>}
      <Group title="Updates">
        <Row label="Check for new versions every week">
          <Toggle label="Check for new tool versions every week" checked={auto} onChange={setAuto} />
        </Row>
        <Row label={status?.ready ? `Last checked ${when(status.lastCheck)}` : 'Not installed yet'}>
          <Button
            size="sm"
            icon={<RefreshCw size={13} className={busy ? 'animate-spin' : undefined} />}
            disabled={busy}
            onClick={() => run(() => (status?.ready ? window.clipper.tools.update() : window.clipper.tools.ensure()))}
          >
            {status?.ready ? 'Check now' : 'Install'}
          </Button>
        </Row>
      </Group>
    </>
  );
}

function Updates() {
  const updater = useApp((s) => s.updater);
  const [channel, setChannel] = useSetting('updateChannel');
  const [contentAuto, setContentAuto] = useSetting('contentAutoUpdate');
  const packs = useContent((s) => s.info);
  const contentState = useContent((s) => s.state);
  const contentMessage = useContent((s) => s.message);
  const lastCheck = useContent((s) => s.lastCheck);
  const disabled = !updater || updater.state === 'disabled';
  const checking = updater?.state === 'checking' || updater?.state === 'downloading';
  const updaterText = ((): string => {
    switch (updater?.state) {
      case undefined:
      case 'disabled':
        return 'Updates are switched off in development builds.';
      case 'checking':
        return 'Checking…';
      case 'available':
      case 'downloading':
        return `Downloading ${updater.version ?? 'the new version'}${updater.percent ? ` (${Math.round(updater.percent)}%)` : ''}…`;
      case 'downloaded':
        return `Version ${updater.version} is ready: restart the app to finish.`;
      case 'not-available':
        return 'You have the latest version.';
      case 'error':
        return `Couldn't check: ${updater.message ?? 'unknown error'}`;
      default:
        return 'Checks when the app starts and every few hours.';
    }
  })();

  return (
    <>
      <Group title="App">
        <Row label={`The Clipper ${updater?.currentVersion ?? ''}`} hint={updaterText}>
          {updater?.state === 'downloaded' ? (
            <Button size="sm" variant="primary" onClick={() => void window.clipper.updater.install()}>
              Restart now
            </Button>
          ) : (
            <Button
              size="sm"
              icon={<RefreshCw size={13} className={checking ? 'animate-spin' : undefined} />}
              disabled={disabled || checking}
              onClick={() => void window.clipper.updater.check()}
            >
              Check now
            </Button>
          )}
        </Row>
        <Row label="Update channel" hint="Beta gets new features first, for trying them out with friends. They may have rough edges.">
          <Segmented<Settings['updateChannel']>
            className="w-40"
            value={channel}
            onChange={setChannel}
            options={[
              { value: 'stable', label: 'Stable' },
              { value: 'beta', label: 'Beta' },
            ]}
          />
        </Row>
      </Group>
      <Group title="Presets, looks and safe zones">
        {packs.map((p) => (
          <Row key={p.id} label={`${p.name} v${p.version}`} hint={packContents(p.counts)}>
            <Badge tone={p.source === 'downloaded' ? 'accent' : 'neutral'}>{p.source === 'downloaded' ? 'Updated' : 'Built in'}</Badge>
          </Row>
        ))}
        <Row label="Check daily for new ones">
          <Toggle label="Check daily for new presets and looks" checked={contentAuto} onChange={setContentAuto} />
        </Row>
        <Row
          label={`Last checked ${when(lastCheck)}`}
          hint={
            <span className={contentState === 'error' ? 'text-danger' : undefined}>
              {contentMessage ?? 'Presets, looks and safe zones update without an app update.'}
            </span>
          }
        >
          <Button
            size="sm"
            icon={<RefreshCw size={13} className={contentState === 'checking' ? 'animate-spin' : undefined} />}
            disabled={contentState === 'checking'}
            onClick={() => void checkContentNow().catch(() => undefined)}
          >
            Check now
          </Button>
        </Row>
      </Group>
    </>
  );
}

/** The `?` / F1 sheet: every shortcut on one screen. */
export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title="Keyboard shortcuts"
      size="xl"
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto self-center text-[11px] text-subtle">
            Press <Kbd>?</Kbd> or <Kbd>F1</Kbd> any time to see this again. Click a shortcut to change it.
          </span>
          <Button variant="primary" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <ShortcutList columns={2} editable />
    </Modal>
  );
}

/**
 * The keyboard shortcut reference (Settings → Shortcuts and the sheet). In Settings a shortcut with
 * a single key combination can be changed: click it, then press the new keys.
 */
export function ShortcutList({ columns = 1, editable = false }: { columns?: 1 | 2; editable?: boolean }) {
  const overrides = useServices((s) => s.settings.shortcuts);
  const [capturing, setCapturing] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const effective = (e: { id?: string; keys: string[][] }): string[][] => {
    const chosen = e.id ? overrides[e.id] : undefined;
    return chosen ? [chosen.split('+')] : e.keys;
  };

  // Every combination in use, to refuse a key that already does something else.
  const taken = new Map<string, string>();
  for (const g of SHORTCUT_GROUPS)
    for (const e of g.entries) for (const combo of effective(e)) taken.set(normalizeCombo(combo.join('+')) ?? combo.join('+'), e.label);

  const save = (next: Record<string, string>): void => void updateSettings({ shortcuts: next });

  useEffect(() => {
    if (!capturing) return;
    const id = capturing;
    const onKey = (ev: KeyboardEvent): void => {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.code === 'Escape') {
        setCapturing(null);
        setMessage(null);
        return;
      }
      const combo = comboOfEvent(ev);
      if (!combo) return; // a modifier on its own: wait for the key
      const owner = taken.get(combo);
      const mine = SHORTCUT_GROUPS.flatMap((g) => g.entries).find((x) => x.id === id)?.label;
      if (owner && owner !== mine) {
        setMessage(`${combo} is already used for “${owner}”.`);
        return;
      }
      const own = DEFAULT_COMBOS.get(id) === combo;
      const next = { ...overrides };
      if (own) delete next[id];
      else next[id] = combo;
      save(next);
      setCapturing(null);
      setMessage(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturing, overrides]);

  const changed = Object.keys(overrides).length;
  return (
    <div>
      {editable && (
        <div className="mb-3 flex items-center gap-3 text-xs text-muted">
          <span className="min-w-0 flex-1">
            {message ?? (capturing ? 'Press the new keys, or Esc to cancel.' : 'Click a shortcut to change it.')}
          </span>
          <Button size="sm" variant="secondary" disabled={changed === 0} onClick={() => save({})}>
            Reset all
          </Button>
        </div>
      )}
      <div className={cn('gap-x-6', columns === 2 && 'columns-2')}>
        {SHORTCUT_GROUPS.map((g) => (
          <section key={g.title} className="mb-5 break-inside-avoid">
            <h3 className="mb-1.5 text-[11px] font-semibold tracking-wide text-subtle uppercase">{g.title}</h3>
            <dl className="space-y-1">
              {g.entries.map((e) => {
                const keys = effective(e);
                const custom = !!e.id && !!overrides[e.id];
                const canEdit = editable && !!e.id;
                return (
                  <div key={e.label} className="flex items-center gap-3 text-xs">
                    <dt className="min-w-0 flex-1 text-muted">{e.label}</dt>
                    <dd className="flex shrink-0 items-center gap-1">
                      {canEdit ? (
                        <button
                          type="button"
                          aria-label={`Change the shortcut for ${e.label}`}
                          onClick={() => {
                            setMessage(null);
                            setCapturing(capturing === e.id ? null : e.id!);
                          }}
                          className={cn(
                            'flex items-center gap-0.5 rounded-md border px-1 py-0.5',
                            capturing === e.id ? 'border-accent bg-accent-soft' : 'border-transparent hover:border-border',
                          )}
                        >
                          {capturing === e.id ? (
                            <span className="px-1 text-[11px] text-accent-text">Press keys…</span>
                          ) : (
                            keys[0]!.map((key) => <Kbd key={key}>{key}</Kbd>)
                          )}
                        </button>
                      ) : (
                        keys.map((combo, i) => (
                          <span key={i} className="flex items-center gap-0.5">
                            {i > 0 && <span className="px-0.5 text-[10px] text-subtle">or</span>}
                            {combo.map((key) => (
                              <Kbd key={key}>{key}</Kbd>
                            ))}
                          </span>
                        ))
                      )}
                      {canEdit && custom && (
                        <button
                          type="button"
                          aria-label={`Reset the shortcut for ${e.label}`}
                          onClick={() => {
                            const next = { ...overrides };
                            delete next[e.id!];
                            save(next);
                          }}
                          className="px-1 text-[10px] text-subtle hover:text-text"
                        >
                          Reset
                        </button>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}

const LICENCES: Array<[string, string]> = [
  ['FFmpeg (separate program, GPL build)', 'GPL-3.0'],
  ['yt-dlp (downloaded on first use)', 'Unlicense'],
  ['Deno (downloaded on first use)', 'MIT'],
  ['Electron and Chromium', 'MIT, BSD and others'],
  ['Mediabunny', 'MPL-2.0'],
  ['React, Zustand, Zod, Radix UI', 'MIT'],
  ['Lucide icons', 'ISC'],
  ['Bundled fonts', 'SIL OFL 1.1, Apache-2.0'],
  ['Essentials content pack', 'CC0'],
];

function About() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [copied, setCopied] = useState<'ok' | 'error' | null>(null);
  useEffect(() => {
    void window.clipper.app.getInfo().then(setInfo);
  }, []);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(await window.clipper.app.diagnostics());
      setCopied('ok');
    } catch {
      setCopied('error');
    }
  };
  const gpu = info?.gpu.devices.find((d) => d.active) ?? info?.gpu.devices[0];
  return (
    <>
      <Group title="This copy">
        <Row label={`The Clipper ${info?.version ?? ''}`} hint={info ? `Electron ${info.electron} · Chromium ${info.chrome}` : undefined}>
          <Badge tone={info?.ffmpegFound ? 'success' : 'danger'}>{info?.ffmpegFound ? 'FFmpeg found' : 'FFmpeg missing'}</Badge>
        </Row>
        <Row label="Graphics" hint={gpu?.description ?? 'Unknown'}>
          {gpu?.active && <Badge tone="accent">In use</Badge>}
        </Row>
      </Group>
      <Group title="When something goes wrong">
        <Row label="Logs" hint="What the app did, kept on this PC for a few days.">
          <Button size="sm" icon={<FolderOpen size={13} />} onClick={() => void window.clipper.app.openLogs()}>
            Open logs folder
          </Button>
        </Row>
        <Row
          label="Diagnostics"
          hint={
            copied === 'ok'
              ? 'Copied. Paste it in a message along with what happened.'
              : copied === 'error'
                ? "Couldn't copy to the clipboard."
                : 'Versions, graphics, tools and settings. No file names, folders or projects.'
          }
        >
          <Button size="sm" icon={copied === 'ok' ? <Check size={13} /> : <Copy size={13} />} onClick={() => void copy()}>
            Copy diagnostics
          </Button>
        </Row>
      </Group>
      <Group
        title="Open-source licences"
        action={
          <Button size="sm" variant="ghost" icon={<FolderOpen size={13} />} onClick={() => openFolder('licences')}>
            Licence files
          </Button>
        }
      >
        {LICENCES.map(([name, licence]) => (
          <Row key={name} label={name}>
            <span className="text-[11px] text-subtle">{licence}</span>
          </Row>
        ))}
      </Group>
    </>
  );
}

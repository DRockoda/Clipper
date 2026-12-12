import { listTransitions, newEffect, PLATFORM_PRESETS, slotDefaults, type Profile, type SlotValue, type Template } from '@clipper/core';
import { hasSafeZoneLook } from './SafeZones';
import { Button, cn, IconButton, Select } from '@clipper/ui';
import { Copy, FileDown, FileUp, ImagePlus, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProfileAssetKind } from '../../../shared/ipc';
import { useContent } from '../state/content';
import { errorText, notify } from '../state/editor';
import {
  closeProfileManager,
  createProfile,
  deleteProfile,
  loadProfileFonts,
  saveProfile,
  setActiveProfile,
  useProfiles,
} from '../state/profiles';
import { useServices } from '../state/services';
import { useAllTemplates } from '../state/templates';
import { Modal, NumberField, SectionTitle } from './common';
import { FieldEditor } from './FieldEditor';
import { SlotForm } from './templates/SlotForm';

const INPUT = 'h-7 w-full rounded-md border border-border bg-surface-2 px-2 text-[13px] text-text outline-none focus:border-accent';
const SELECT = 'h-7 w-full rounded-md border border-border bg-surface-2 px-1.5 text-xs text-text outline-none focus:border-accent';

const ASPECTS: Array<{ value: Profile['aspect']; label: string }> = [
  { value: '9:16', label: '9:16 vertical' },
  { value: '4:5', label: '4:5 portrait' },
  { value: '1:1', label: '1:1 square' },
  { value: '16:9', label: '16:9 landscape' },
];

const CORNERS = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' },
];

const fileName = (rel: string): string => rel.replace(/^assets\//, '');

/**
 * Profiles (SPEC §6.11): everything that makes shorts look like yours — brand colours and fonts, logo,
 * intro and outro, music, default transition and effects, slot defaults — kept once and applied to every
 * new short. A profile exports to one `.clipprofile` file that gives a friend the same result.
 */
export function ProfileDialog() {
  const managing = useProfiles((s) => s.managing);
  if (managing === false) return null;
  return <Manager initial={managing} />;
}

function Manager({ initial }: { initial: string | null }) {
  const list = useProfiles((s) => s.list);
  const [selected, setSelected] = useState<string | null>(initial ?? list[0]?.id ?? null);
  const [draft, setDraft] = useState<Profile | null>(null);
  const [dirty, setDirty] = useState(false);
  const draftRef = useRef<{ draft: Profile | null; dirty: boolean }>({ draft: null, dirty: false });
  draftRef.current = { draft, dirty };

  // The draft follows the selection (what's on disk), unless there are unsaved edits to the same profile.
  useEffect(() => {
    const found = list.find((p) => p.id === selected) ?? null;
    if (!found) setDraft(null);
    else if (!draftRef.current.dirty || draftRef.current.draft?.id !== found.id) {
      setDraft(found);
      setDirty(false);
    }
  }, [list, selected]);

  const flush = async (): Promise<void> => {
    const { draft: d, dirty: isDirty } = draftRef.current;
    if (d && isDirty) {
      await saveProfile(d);
      setDirty(false);
    }
  };

  const select = async (id: string): Promise<void> => {
    try {
      await flush();
      setDirty(false);
      setSelected(id);
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const close = async (): Promise<void> => {
    try {
      await flush();
    } catch (err) {
      notify(errorText(err), 'error');
      return;
    }
    closeProfileManager();
  };

  const update = (patch: Partial<Profile>): void => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setDirty(true);
  };

  const run = async (fn: () => Promise<void>): Promise<void> => {
    try {
      await fn();
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const add = (): Promise<void> =>
    run(async () => {
      await flush();
      const p = await createProfile(`Profile ${list.length + 1}`);
      setSelected(p.id);
    });

  return (
    <Modal
      title="Profiles"
      size="xl"
      onClose={() => void close()}
      footer={
        <>
          <span className="mr-auto self-center text-xs text-subtle">{dirty ? 'Unsaved changes' : 'Saved'}</span>
          <Button variant="primary" onClick={() => void close()}>
            Done
          </Button>
        </>
      }
    >
      <div className="flex min-h-[28rem] gap-4">
        <aside className="w-48 shrink-0 space-y-2">
          <ul className="space-y-1" aria-label="Profiles">
            {list.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => void select(p.id)}
                  aria-current={selected === p.id}
                  className={cn(
                    'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs',
                    selected === p.id ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text',
                  )}
                >
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
                  <span className="truncate">{p.name}</span>
                </button>
              </li>
            ))}
            {list.length === 0 && <li className="px-1 text-xs text-subtle">No profiles yet.</li>}
          </ul>
          <div className="flex flex-col gap-1.5">
            <Button size="sm" variant="secondary" icon={<Plus size={13} />} onClick={() => void add()}>
              New profile
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={<FileUp size={13} />}
              onClick={() =>
                void run(async () => {
                  await flush();
                  const p = await window.clipper.profiles.importFile();
                  if (p) {
                    setSelected(p.id);
                    notify(`Imported “${p.name}”.`);
                  }
                })
              }
            >
              Import…
            </Button>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          {draft ? (
            <Editor
              key={draft.id}
              profile={draft}
              update={update}
              onDuplicate={() =>
                void run(async () => {
                  await flush();
                  const p = await window.clipper.profiles.duplicate(draft.id);
                  setSelected(p.id);
                })
              }
              onDelete={() =>
                void run(async () => {
                  if (!window.confirm(`Delete the profile “${draft.name}”? Shorts already made keep what it added.`)) return;
                  await deleteProfile(draft.id);
                  setDirty(false);
                  setSelected(null);
                })
              }
              onExport={() =>
                void run(async () => {
                  await flush();
                  const path = await window.clipper.profiles.exportFile(draft.id);
                  if (path) notify(`Saved ${path}`);
                })
              }
            />
          ) : (
            <p className="pt-10 text-center text-sm text-subtle">
              Make a profile once, then every new short starts with your logo, colours, music and intro.
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

function Editor({
  profile,
  update,
  onDuplicate,
  onDelete,
  onExport,
}: {
  profile: Profile;
  update: (patch: Partial<Profile>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onExport: () => void;
}) {
  const templates = useAllTemplates();
  const library = useContent((s) => s.library);
  const template = templates.find((t) => t.id === (profile.templateId ?? ''));
  const [defaultsFor, setDefaultsFor] = useState<string>(profile.templateId ?? templates[0]?.id ?? '');
  const defaultsTemplate = templates.find((t) => t.id === defaultsFor);
  const active = useActiveFlag(profile.id);

  const pick = async (kind: ProfileAssetKind): Promise<string | null> => {
    try {
      return await window.clipper.profiles.addAsset(profile.id, kind);
    } catch (err) {
      notify(errorText(err), 'error');
      return null;
    }
  };

  return (
    <div className="space-y-5 pr-1">
      <div className="flex items-center gap-2">
        <input
          aria-label="Profile name"
          className={cn(INPUT, 'flex-1 font-medium')}
          value={profile.name}
          maxLength={60}
          onChange={(e) => update({ name: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <label className="flex h-7 items-center rounded-md border border-border bg-surface-2 px-1.5" title="Profile colour">
          <input
            type="color"
            aria-label="Profile colour"
            className="h-4 w-6 cursor-pointer border-0 bg-transparent p-0"
            value={profile.color.slice(0, 7)}
            onChange={(e) => update({ color: e.target.value })}
          />
        </label>
        <Button size="sm" variant={active ? 'secondary' : 'primary'} disabled={active} onClick={() => void setActiveProfile(profile.id)}>
          {active ? 'In use' : 'Use this profile'}
        </Button>
        <IconButton label="Duplicate profile" onClick={onDuplicate}>
          <Copy size={15} />
        </IconButton>
        <IconButton label="Export as .clipprofile file" onClick={onExport}>
          <FileDown size={15} />
        </IconButton>
        <IconButton label="Delete profile" onClick={onDelete}>
          <Trash2 size={15} />
        </IconButton>
      </div>

      <section className="space-y-2.5">
        <SectionTitle>New shorts</SectionTitle>
        <Labelled label="Frame shape">
          <Select className={SELECT} value={profile.aspect} onChange={(e) => update({ aspect: e.target.value as Profile['aspect'] })}>
            {ASPECTS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </Select>
        </Labelled>
        <Labelled label="Start from template">
          <Select className={SELECT} value={profile.templateId ?? ''} onChange={(e) => update({ templateId: e.target.value || null })}>
            <option value="">An empty short</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Labelled>
        {profile.templateId && !template && (
          <p className="text-[11px] text-warning">That template isn&apos;t installed on this computer.</p>
        )}
        <Labelled label="Export preset">
          <Select
            className={SELECT}
            value={profile.exportPresetId ?? ''}
            onChange={(e) => update({ exportPresetId: e.target.value || null })}
          >
            <option value="">Ask each time</option>
            {PLATFORM_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </Select>
        </Labelled>
        <Labelled label="Safe zone">
          <Select className={SELECT} value={profile.safeZoneId ?? ''} onChange={(e) => update({ safeZoneId: e.target.value || null })}>
            <option value="">None</option>
            {library.safeZones.filter(hasSafeZoneLook).map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </Select>
        </Labelled>
      </section>

      <section className="space-y-2.5">
        <SectionTitle
          action={
            profile.brandColors.length < 4 && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Plus size={12} />}
                onClick={() => update({ brandColors: [...profile.brandColors, '#6e4fff'] })}
              >
                Colour
              </Button>
            )
          }
        >
          Brand colours
        </SectionTitle>
        {profile.brandColors.length === 0 && <p className="text-xs text-subtle">Templates use the first colour for their accents.</p>}
        <div className="flex flex-wrap gap-2">
          {profile.brandColors.map((c, i) => (
            <div key={i} className="flex items-center gap-1">
              <FieldEditor
                bare
                field={{ label: `Brand colour ${i + 1}`, type: 'color' }}
                value={c}
                onChange={(v, final) => final && update({ brandColors: profile.brandColors.map((x, j) => (j === i ? String(v) : x)) })}
              />
              <IconButton
                label={`Remove brand colour ${i + 1}`}
                size="sm"
                onClick={() => update({ brandColors: profile.brandColors.filter((_, j) => j !== i) })}
              >
                <Trash2 size={12} />
              </IconButton>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2.5">
        <SectionTitle
          action={
            profile.fonts.length < 8 && (
              <Button
                size="sm"
                variant="ghost"
                icon={<ImagePlus size={12} />}
                onClick={() =>
                  void pick('font').then((file) => {
                    if (!file) return;
                    const next = { ...profile, fonts: [...profile.fonts, { family: fileName(file).replace(/\.[^.]+$/, ''), file }] };
                    update({ fonts: next.fonts });
                    void loadProfileFonts(next);
                  })
                }
              >
                Add font…
              </Button>
            )
          }
        >
          Fonts
        </SectionTitle>
        {profile.fonts.length === 0 && <p className="text-xs text-subtle">Add .ttf, .otf or .woff2 files. They travel with the profile.</p>}
        {profile.fonts.map((f, i) => (
          <div key={f.file} className="flex items-center gap-2">
            <input
              aria-label={`Name of ${fileName(f.file)}`}
              className={INPUT}
              value={f.family}
              maxLength={60}
              onChange={(e) => update({ fonts: profile.fonts.map((x, j) => (j === i ? { ...x, family: e.target.value } : x)) })}
              onKeyDown={(e) => e.stopPropagation()}
            />
            <span className="w-32 shrink-0 truncate text-[11px] text-subtle" title={f.file}>
              {fileName(f.file)}
            </span>
            <IconButton label={`Remove ${f.family}`} size="sm" onClick={() => update({ fonts: profile.fonts.filter((_, j) => j !== i) })}>
              <Trash2 size={12} />
            </IconButton>
          </div>
        ))}
      </section>

      <section className="space-y-2.5">
        <SectionTitle>Logo, intro, outro and music</SectionTitle>
        <AssetRow
          label="Logo"
          file={profile.logo?.file ?? null}
          onPick={() =>
            void pick('image').then(
              (file) => file && update({ logo: { position: 'top-right', size: 0.18, opacity: 0.9, margin: 48, ...profile.logo, file } }),
            )
          }
          onClear={() => update({ logo: null })}
        />
        {profile.logo && (
          <div className="grid grid-cols-2 gap-2 pl-1">
            <Labelled label="Corner">
              <Select
                className={SELECT}
                value={profile.logo.position}
                onChange={(e) =>
                  update({ logo: { ...profile.logo!, position: e.target.value as NonNullable<Profile['logo']>['position'] } })
                }
              >
                {CORNERS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Labelled>
            <NumberField
              label="Size"
              suffix="%"
              min={4}
              max={60}
              step={1}
              digits={0}
              value={Math.round(profile.logo.size * 100)}
              onChange={(v) => update({ logo: { ...profile.logo!, size: v / 100 } })}
            />
            <NumberField
              label="Opacity"
              suffix="%"
              min={0}
              max={100}
              step={1}
              digits={0}
              value={Math.round(profile.logo.opacity * 100)}
              onChange={(v) => update({ logo: { ...profile.logo!, opacity: v / 100 } })}
            />
            <NumberField
              label="Margin"
              suffix="px"
              min={0}
              max={300}
              step={1}
              digits={0}
              value={profile.logo.margin}
              onChange={(v) => update({ logo: { ...profile.logo!, margin: v } })}
            />
          </div>
        )}
        <AssetRow
          label="Intro"
          file={profile.intro?.file ?? null}
          onPick={() => void pick('video').then((file) => file && update({ intro: { file } }))}
          onClear={() => update({ intro: null })}
        />
        <AssetRow
          label="Outro"
          file={profile.outro?.file ?? null}
          onPick={() => void pick('video').then((file) => file && update({ outro: { file } }))}
          onClear={() => update({ outro: null })}
        />
        <AssetRow
          label="Music"
          file={profile.music?.file ?? null}
          onPick={() => void pick('audio').then((file) => file && update({ music: { volumeDb: -18, duck: true, ...profile.music, file } }))}
          onClear={() => update({ music: null })}
        />
        {profile.music && (
          <div className="grid grid-cols-2 items-end gap-2 pl-1">
            <NumberField
              label="Volume"
              suffix="dB"
              min={-60}
              max={12}
              step={1}
              digits={0}
              value={profile.music.volumeDb}
              onChange={(v) => update({ music: { ...profile.music!, volumeDb: v } })}
            />
            <FieldEditor
              field={{ label: 'Lower under speech', type: 'toggle' }}
              value={profile.music.duck}
              onChange={(v) => update({ music: { ...profile.music!, duck: v === true } })}
            />
          </div>
        )}
      </section>

      <section className="space-y-2.5">
        <SectionTitle>Defaults</SectionTitle>
        <Labelled label="Transition between clips">
          <div className="flex items-center gap-2">
            <Select
              className={SELECT}
              value={profile.defaultTransition?.type ?? ''}
              onChange={(e) => {
                const def = listTransitions('video').find((t) => t.type === e.target.value);
                update({
                  defaultTransition: def ? { type: def.type, duration: profile.defaultTransition?.duration ?? def.defaultDuration } : null,
                });
              }}
            >
              <option value="">None</option>
              {listTransitions('video').map((t) => (
                <option key={t.type} value={t.type}>
                  {t.name}
                </option>
              ))}
            </Select>
            {profile.defaultTransition && (
              <NumberField
                label="Length"
                suffix="s"
                step={0.1}
                min={0.1}
                max={3}
                digits={1}
                value={profile.defaultTransition.duration / 1e6}
                onChange={(v) => update({ defaultTransition: { ...profile.defaultTransition!, duration: Math.round(v * 1e6) } })}
              />
            )}
          </div>
        </Labelled>
        <Labelled label="Effects on every clip">
          <div className="space-y-1.5">
            <Select
              className={SELECT}
              value=""
              onChange={(e) => {
                const preset = library.effectPresets.find((p) => p.id === e.target.value);
                if (preset)
                  update({
                    defaultEffects: [...profile.defaultEffects, ...preset.effects.map((x) => newEffect(x.type, x.params))].slice(0, 8),
                  });
              }}
            >
              <option value="">Add an effect preset…</option>
              {library.effectPresets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            {profile.defaultEffects.map((e, i) => (
              <div key={`${e.id}-${i}`} className="flex items-center justify-between rounded-md bg-surface-2 px-2 py-1 text-xs">
                <span>{e.type}</span>
                <IconButton
                  label={`Remove ${e.type}`}
                  size="sm"
                  onClick={() => update({ defaultEffects: profile.defaultEffects.filter((_, j) => j !== i) })}
                >
                  <Trash2 size={12} />
                </IconButton>
              </div>
            ))}
          </div>
        </Labelled>
        <Labelled label="Text presets">
          <div className="space-y-1.5">
            {profile.textPresets.length === 0 && (
              <p className="text-xs text-subtle">Select a text clip and use “Add to profile” in the Text tab.</p>
            )}
            {profile.textPresets.map((p, i) => (
              <div key={p.id} className="flex items-center justify-between rounded-md bg-surface-2 px-2 py-1 text-xs">
                <span className="truncate">{p.name}</span>
                <IconButton
                  label={`Remove ${p.name}`}
                  size="sm"
                  onClick={() => update({ textPresets: profile.textPresets.filter((_, j) => j !== i) })}
                >
                  <Trash2 size={12} />
                </IconButton>
              </div>
            ))}
          </div>
        </Labelled>
      </section>

      <section className="space-y-2.5">
        <SectionTitle>Template settings</SectionTitle>
        <p className="text-xs text-subtle">Texts and colours a template starts with. They are filled in for you each time you use it.</p>
        <GeneralDefaults profile={profile} update={update} />
        <Labelled label="For template">
          <Select className={SELECT} value={defaultsFor} onChange={(e) => setDefaultsFor(e.target.value)}>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Labelled>
        {defaultsTemplate && <TemplateDefaults key={defaultsTemplate.id} template={defaultsTemplate} profile={profile} update={update} />}
      </section>

      <section className="space-y-2.5">
        <SectionTitle>Captions and voice</SectionTitle>
        <p className="text-xs text-subtle">Kept in the profile for when automatic captions and AI voices arrive in a later version.</p>
        <Labelled label="Voice">
          <input
            className={INPUT}
            placeholder="Not set"
            value={profile.voice ?? ''}
            maxLength={60}
            onChange={(e) => update({ voice: e.target.value || null })}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </Labelled>
      </section>
    </div>
  );
}

function useActiveFlag(id: string): boolean {
  return useActiveProfileId() === id;
}

function useActiveProfileId(): string | null {
  return useServices((s) => s.settings.activeProfile);
}

function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-center gap-2">
      <span className="text-xs text-subtle">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function AssetRow({ label, file, onPick, onClear }: { label: string; file: string | null; onPick: () => void; onClear: () => void }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-center gap-2">
      <span className="text-xs text-subtle">{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        <span className={cn('min-w-0 flex-1 truncate text-xs', file ? 'text-text' : 'text-subtle')} title={file ?? undefined}>
          {file ? fileName(file) : 'None'}
        </span>
        <Button size="sm" variant="secondary" onClick={onPick}>
          {file ? 'Change…' : 'Choose…'}
        </Button>
        {file && (
          <IconButton label={`Remove ${label.toLowerCase()}`} size="sm" onClick={onClear}>
            <Trash2 size={12} />
          </IconButton>
        )}
      </div>
    </div>
  );
}

/** Values for any template slot of a given id ("name", "handle"): rows of slot id and text. */
function GeneralDefaults({ profile, update }: { profile: Profile; update: (patch: Partial<Profile>) => void }) {
  const entries = Object.entries(profile.slotDefaults).filter((e): e is [string, string] => typeof e[1] === 'string');
  const [id, setId] = useState('');
  const set = (key: string, value: SlotValue | null): void => {
    const next = { ...profile.slotDefaults };
    if (value === null) delete next[key];
    else next[key] = value;
    update({ slotDefaults: next });
  };
  return (
    <div className="space-y-1.5">
      {entries.map(([key, value]) => (
        <div key={key} className="flex items-center gap-2">
          <span className="w-28 shrink-0 truncate font-mono text-[11px] text-subtle" title="Slot id">
            {key}
          </span>
          <input className={INPUT} value={value} onChange={(e) => set(key, e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          <IconButton label={`Remove ${key}`} size="sm" onClick={() => set(key, null)}>
            <Trash2 size={12} />
          </IconButton>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <input
          aria-label="Slot id for a value used in every template"
          className={cn(INPUT, 'w-40 font-mono text-xs')}
          placeholder="slot id, e.g. handle"
          value={id}
          onChange={(e) => setId(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={!id}
          onClick={() => {
            set(id, '');
            setId('');
          }}
        >
          Add a value for every template
        </Button>
      </div>
    </div>
  );
}

/** Slot values for one template. Media aren't kept here: they change every time. */
function TemplateDefaults({
  template,
  profile,
  update,
}: {
  template: Template;
  profile: Profile;
  update: (patch: Partial<Profile>) => void;
}) {
  const slots = useMemo(() => template.slots.filter((s) => s.type !== 'media'), [template]);
  const stored = profile.templateDefaults[template.id] ?? {};
  const values = { ...slotDefaults(template), ...(profile.slotDefaults as Record<string, SlotValue>), ...stored };
  if (!slots.length) return <p className="text-xs text-subtle">This template has nothing to preset.</p>;
  return (
    <SlotForm
      template={template}
      slots={slots}
      values={values}
      onChange={(slotId, value, final) => {
        if (!final) return;
        const next = { ...stored };
        if (value === undefined) delete next[slotId];
        else next[slotId] = value;
        update({ templateDefaults: { ...profile.templateDefaults, [template.id]: next } });
      }}
    />
  );
}

import { InfoTip, Select } from '@clipper/ui';
import { isMediaValue, type MediaAsset, type Slot, type SlotValue, type SlotValues, type Template } from '@clipper/core';
import { FilePlus2, Upload, X } from 'lucide-react';
import { useState } from 'react';
import { errorText, importPaths, notify, useEditor } from '../../state/editor';
import { NumberField } from '../common';
import { Section } from '../controls';
import { FieldEditor, type FieldSpec } from '../FieldEditor';
import { MEDIA_DRAG_TYPE } from '../MediaPanel';

/**
 * The form a template is filled with: one control per slot, grouped under the slots' headings.
 * Media slots pick from the project (or add a file), the rest are the same editors cards use.
 */

export function acceptsMedia(accept: 'video' | 'image' | 'audio' | 'visual', m: MediaAsset): boolean {
  switch (accept) {
    case 'video':
      return m.kind === 'video';
    case 'image':
      return m.kind === 'image';
    case 'visual':
      return m.kind === 'video' || m.kind === 'image';
    case 'audio':
      return m.kind === 'audio' || (m.kind === 'video' && m.hasAudio);
  }
}

const NO_MEDIA: MediaAsset[] = [];
const ACCEPT_LABEL = { video: 'video', image: 'picture', audio: 'audio', visual: 'video or picture' } as const;

interface SlotFormProps {
  template: Template;
  slots: Slot[];
  values: SlotValues;
  onChange: (slotId: string, value: SlotValue | undefined, final: boolean) => void;
}

/** Numbers and times under a post that are rarely changed: folded away until asked for. */
const isDetail = (slot: Slot): boolean => /^(time|likes|replies|reposts|reactions|comments|upvotes|shares|views)$/.test(slot.id);

export function SlotForm({ template, slots, values, onChange }: SlotFormProps) {
  const groups = new Map<string, Slot[]>();
  for (const slot of slots) {
    const key = slot.group ?? (slot.type === 'media' ? 'Media' : template.slots.some((s) => s.group) ? 'Options' : '');
    groups.set(key, [...(groups.get(key) ?? []), slot]);
  }
  const control = (slot: Slot) => (
    <SlotControl key={slot.id} slot={slot} value={values[slot.id]} onChange={(v, final) => onChange(slot.id, v, final)} />
  );
  return (
    <div className="divide-y divide-border">
      {[...groups.entries()].map(([group, list]) => {
        const details = list.filter(isDetail);
        const main = list.filter((s) => !isDetail(s));
        const body = (
          <>
            {main.map(control)}
            {details.length > 0 && (
              <Section id={`preset-${group}-more`} title="Counts and time" defaultOpen={false} className="px-0 py-0">
                {details.map(control)}
              </Section>
            )}
          </>
        );
        return group ? (
          <Section key={group} id={`preset-${group}`} title={group} className="px-0 py-1">
            {body}
          </Section>
        ) : (
          <div key="options" className="space-y-2.5 py-1">
            {body}
          </div>
        );
      })}
    </div>
  );
}

function SlotControl({
  slot,
  value,
  onChange,
}: {
  slot: Slot;
  value: SlotValue | undefined;
  onChange: (v: SlotValue | undefined, final: boolean) => void;
}) {
  if (slot.type === 'media') return <MediaControl slot={slot} value={value} onChange={(v) => onChange(v, true)} />;
  const spec: FieldSpec = {
    label: slot.label,
    hint: slot.hint,
    type:
      slot.type === 'text'
        ? slot.multiline
          ? 'longtext'
          : 'text'
        : slot.type === 'lines'
          ? 'lines'
          : slot.type === 'number'
            ? 'number'
            : slot.type === 'select'
              ? 'select'
              : slot.type === 'color'
                ? 'color'
                : 'toggle',
    ...(slot.type === 'text' ? { maxLength: slot.maxLength } : {}),
    ...(slot.type === 'number' ? { min: slot.min, max: slot.max, step: slot.step, unit: slot.unit } : {}),
    ...(slot.type === 'select' ? { options: slot.options } : {}),
  };
  return (
    <div className="space-y-1">
      <FieldEditor field={spec} value={value} onChange={(v, final) => onChange(v, final)} />
      {slot.optional && slot.type === 'text' && !String(value ?? '').trim() && (
        <p className="text-[11px] text-subtle">Left empty, this is left out.</p>
      )}
    </div>
  );
}

function MediaControl({
  slot,
  value,
  onChange,
}: {
  slot: Extract<Slot, { type: 'media' }>;
  value: SlotValue | undefined;
  onChange: (v: SlotValue | undefined) => void;
}) {
  const media = useEditor((s) => s.doc?.project.media ?? NO_MEDIA);
  const options = media.filter((m) => acceptsMedia(slot.accept, m));
  const [busy, setBusy] = useState(false);
  const current = isMediaValue(value) ? value : null;
  const asset = current ? media.find((m) => m.id === current.mediaId) : undefined;

  const addFile = async (): Promise<void> => {
    setBusy(true);
    try {
      const picked = await window.clipper.media.pick();
      if (!picked.length) return;
      const added = (await importPaths(picked)).filter((m) => acceptsMedia(slot.accept, m));
      if (added[0]) onChange({ mediaId: added[0].id, sourceIn: 0 });
      else notify(`That file isn't a ${ACCEPT_LABEL[slot.accept]}.`, 'error');
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const take = async (assets: MediaAsset[]): Promise<void> => {
    const fit = assets.find((m) => acceptsMedia(slot.accept, m));
    if (fit) onChange({ mediaId: fit.id, sourceIn: 0 });
    else notify(`That isn't a ${ACCEPT_LABEL[slot.accept]}.`, 'error');
  };
  const onDrop = (e: React.DragEvent): void => {
    const id = e.dataTransfer.getData(MEDIA_DRAG_TYPE);
    const dropped = id ? media.find((m) => m.id === id) : undefined;
    if (dropped) {
      e.preventDefault();
      e.stopPropagation();
      void take([dropped]);
    } else if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      e.stopPropagation();
      const files = [...e.dataTransfer.files];
      void window.clipper.media
        .droppedPaths(files)
        .then((paths) => importPaths(paths))
        .then(take, (err: unknown) => notify(errorText(err), 'error'));
    }
  };

  return (
    <div
      className="space-y-1 rounded-md"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(MEDIA_DRAG_TYPE) || e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={onDrop}
    >
      <div className="flex items-center justify-between text-xs text-muted">
        <span>
          {slot.label}
          {slot.optional ? ' (optional)' : ''}
        </span>
        {current && slot.optional && (
          <button
            type="button"
            aria-label={`Remove ${slot.label}`}
            className="text-subtle hover:text-text"
            onClick={() => onChange(undefined)}
          >
            <X size={13} />
          </button>
        )}
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={() => void addFile()}
        aria-label={`Add a file for ${slot.label}`}
        className="flex w-full items-center gap-2.5 rounded-xl border border-dashed border-border-strong bg-surface-2 px-3 py-2.5 text-left hover:border-accent hover:bg-accent-soft disabled:opacity-50"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface text-muted">
          {asset ? <FilePlus2 size={15} /> : <Upload size={15} />}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-xs font-semibold text-text">
            {asset ? asset.name : `Choose a ${ACCEPT_LABEL[slot.accept]}`}
          </span>
          <span className="block truncate text-[11px] text-subtle">
            {asset ? 'Click or drop a file to change it' : 'Click, or drop a file here'}
          </span>
        </span>
      </button>
      {options.length > 0 && (
        <Select
          aria-label={slot.label}
          className="h-8 w-full min-w-0 rounded-lg border border-border bg-surface-2 px-2 text-xs outline-none focus:border-accent"
          value={current?.mediaId ?? ''}
          onChange={(e) => onChange(e.target.value ? { mediaId: e.target.value, sourceIn: 0 } : undefined)}
        >
          <option value="">{slot.optional ? 'None' : 'Or pick one from My library…'}</option>
          {options.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      )}
      {current && asset && asset.kind !== 'image' && asset.durationMicros > 0 && (
        <NumberField
          label="Start at"
          suffix="s"
          step={0.1}
          min={0}
          max={Math.max(0, asset.durationMicros / 1e6 - 1)}
          digits={1}
          value={current.sourceIn / 1e6}
          onChange={(v) => onChange({ mediaId: current.mediaId, sourceIn: Math.round(Math.max(0, v) * 1e6) })}
        />
      )}
      {slot.hint && (
        <div className="flex justify-end">
          <InfoTip label={slot.label.toLowerCase()} points={[slot.hint]} />
        </div>
      )}
    </div>
  );
}

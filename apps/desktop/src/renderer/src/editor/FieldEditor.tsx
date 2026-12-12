import { cn, InfoTip, Select } from '@clipper/ui';
import { useEffect, useRef, useState } from 'react';
import { NumberField } from './common';
import { ColorField, SliderRow, SwitchRow } from './controls';

/**
 * One editable field, shared by the card editor in the Inspector, the template fill form and the
 * profile editor. Typing and scrubbing report `final = false` while they go on and `true` when they
 * end, so callers can fold them into one undo step; `onStart` fires once before the first live change.
 */

export interface FieldSpec {
  label: string;
  type: 'text' | 'longtext' | 'lines' | 'number' | 'select' | 'color' | 'toggle';
  options?: ReadonlyArray<{ value: string; label: string }>;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
  unit?: string;
  maxLength?: number;
  placeholder?: string;
}

interface FieldEditorProps {
  field: FieldSpec;
  value: unknown;
  onChange: (value: string | number | boolean | string[], final: boolean) => void;
  onStart?: () => void;
  /** Hides the label (the caller shows one). */
  bare?: boolean;
}

const INPUT =
  'w-full rounded-lg border border-transparent bg-surface-3 px-2.5 text-[13px] outline-none focus:border-accent focus:bg-surface';
/** A number with a range this wide or narrower gets a slider; a wider one (a count) is typed. */
const SLIDER_RANGE = 1000;
const hasSlider = (field: FieldSpec): boolean =>
  field.type === 'number' && field.min !== undefined && field.max !== undefined && field.max - field.min <= SLIDER_RANGE;

/** A field's hint as the "i" beside its name. */
const tipOf = (field: FieldSpec): { label: string; points: string[] } | undefined =>
  field.hint ? { label: field.label.toLowerCase(), points: [field.hint] } : undefined;

export function FieldEditor({ field, value, onChange, onStart, bare }: FieldEditorProps) {
  return (
    <div className="space-y-1">
      {!bare && !['toggle', 'number', 'color'].includes(field.type) && (
        <div className="flex items-center gap-0.5 text-xs text-muted">
          {field.label}
          {field.hint && <InfoTip label={field.label.toLowerCase()} points={[field.hint]} side="top" className="size-4" />}
        </div>
      )}
      <Control field={field} value={value} onChange={onChange} onStart={onStart} />
      {field.hint && (bare || (field.type === 'number' && !hasSlider(field))) && (
        <div className="flex justify-end">
          <InfoTip label={field.label.toLowerCase()} points={[field.hint]} />
        </div>
      )}
    </div>
  );
}

function Control({ field, value, onChange, onStart }: FieldEditorProps) {
  switch (field.type) {
    case 'text':
    case 'longtext':
    case 'lines':
      return <TextControl field={field} value={value} onChange={onChange} onStart={onStart} />;
    case 'number': {
      const number = typeof value === 'number' ? value : 0;
      // Shows the number as it was typed: a fraction is never rounded away.
      const digits = field.step && field.step < 1 ? 2 : !Number.isInteger(number) ? 3 : 0;
      if (hasSlider(field))
        return (
          <SliderRow
            label={field.label}
            value={number}
            min={field.min!}
            max={field.max!}
            step={field.step}
            digits={digits}
            suffix={field.unit}
            tip={tipOf(field)}
            onStart={onStart}
            onChange={(v, final) => onChange(v, final)}
          />
        );
      return (
        <NumberField
          label={field.label}
          value={number}
          min={field.min}
          max={field.max}
          step={field.step}
          suffix={field.unit}
          digits={digits}
          onScrubStart={onStart}
          onChange={(v, final) => onChange(v, final)}
        />
      );
    }
    case 'select': {
      const options = field.options ?? [];
      return (
        <Select
          aria-label={field.label}
          className={cn(INPUT, 'h-8 text-xs')}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value, true)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      );
    }
    case 'toggle':
      return <SwitchRow label={field.label} checked={value === true} tip={tipOf(field)} onChange={(v) => onChange(v, true)} />;
    case 'color':
      return (
        <ColorField
          label={field.label}
          value={typeof value === 'string' ? value : '#ffffff'}
          tip={tipOf(field)}
          onStart={onStart}
          onChange={(v, final) => onChange(v, final)}
        />
      );
  }
}

function TextControl({ field, value, onChange, onStart }: FieldEditorProps) {
  const asText = Array.isArray(value) ? (value as string[]).join('\n') : String(value ?? '');
  const [draft, setDraft] = useState(asText);
  const editing = useRef(false);
  const dirty = useRef(false);
  useEffect(() => {
    if (!editing.current) setDraft(asText);
  }, [asText]);
  const send = (text: string, final: boolean): void => onChange(field.type === 'lines' ? text.split('\n') : text, final);
  const finish = (): void => {
    if (!editing.current) return;
    editing.current = false;
    if (dirty.current) send(draft, true);
    dirty.current = false;
  };
  const common = {
    value: draft,
    'aria-label': field.label,
    placeholder: field.placeholder,
    maxLength: field.maxLength,
    onFocus: () => {
      editing.current = true;
    },
    onBlur: finish,
    onChange: (e: { target: { value: string } }) => {
      const v = e.target.value;
      setDraft(v);
      if (!dirty.current) {
        dirty.current = true;
        onStart?.();
      }
      send(v, false);
    },
  };
  if (field.type === 'text') {
    return (
      <input
        {...common}
        className={cn(INPUT, 'h-8')}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
      />
    );
  }
  return (
    <textarea
      {...common}
      rows={
        field.type === 'lines' ? Math.min(8, Math.max(3, draft.split('\n').length)) : Math.min(5, Math.max(2, draft.split('\n').length))
      }
      className={cn(INPUT, 'resize-none py-1.5')}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
      }}
    />
  );
}

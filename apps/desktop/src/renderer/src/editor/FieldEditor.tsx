import { cn, Toggle } from '@clipper/ui';
import { useEffect, useRef, useState } from 'react';
import { NumberField } from './common';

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

const INPUT = 'w-full rounded-md border border-border bg-surface-2 px-2 text-[13px] outline-none focus:border-accent';

export function FieldEditor({ field, value, onChange, onStart, bare }: FieldEditorProps) {
  return (
    <div className="space-y-1">
      {!bare && field.type !== 'toggle' && field.type !== 'number' && <div className="text-[11px] text-subtle">{field.label}</div>}
      <Control field={field} value={value} onChange={onChange} onStart={onStart} />
      {field.hint && <p className="text-[11px] text-subtle">{field.hint}</p>}
    </div>
  );
}

function Control({ field, value, onChange, onStart }: FieldEditorProps) {
  switch (field.type) {
    case 'text':
    case 'longtext':
    case 'lines':
      return <TextControl field={field} value={value} onChange={onChange} onStart={onStart} />;
    case 'number':
      return (
        <NumberField
          label={field.label}
          value={typeof value === 'number' ? value : 0}
          min={field.min}
          max={field.max}
          step={field.step}
          suffix={field.unit}
          // Shows the number as it was typed: a fraction is never rounded away.
          digits={field.step && field.step < 1 ? 2 : typeof value === 'number' && !Number.isInteger(value) ? 3 : 0}
          onScrubStart={onStart}
          onChange={(v, final) => onChange(v, final)}
        />
      );
    case 'select':
      return (
        <select
          aria-label={field.label}
          className={cn(INPUT, 'h-7 text-xs')}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value, true)}
        >
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case 'toggle':
      return (
        <Toggle label={field.label} checked={value === true} onChange={(v) => onChange(v, true)}>
          {field.label}
        </Toggle>
      );
    case 'color':
      return <ColorControl field={field} value={value} onChange={onChange} onStart={onStart} />;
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
        className={cn(INPUT, 'h-7')}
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

function ColorControl({ field, value, onChange, onStart }: FieldEditorProps) {
  const color = typeof value === 'string' && /^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7) : '#ffffff';
  const started = useRef(false);
  return (
    <label className="flex h-7 items-center gap-2 rounded-md border border-border bg-surface-2 px-2 text-xs">
      <input
        type="color"
        aria-label={field.label}
        value={color}
        className="h-4 w-6 cursor-pointer border-0 bg-transparent p-0"
        onChange={(e) => {
          if (!started.current) {
            started.current = true;
            onStart?.();
          }
          onChange(e.target.value, false);
        }}
        onBlur={(e) => {
          if (started.current) onChange(e.target.value, true);
          started.current = false;
        }}
      />
      <span className="font-mono text-muted">{color}</span>
    </label>
  );
}

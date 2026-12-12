import { cn, InfoTip, Slider, Toggle, Select } from '@clipper/ui';
import { NumberField, type NumberFieldProps } from './common';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { formatGradient, parseGradient } from '@clipper/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * The building blocks of the Properties panel, so every setting looks and works the same: a section that folds away, a
 * slider with a value you can type into and put back, a colour and a dropdown. Rows are roomy, and a choice between a
 * few things is a dropdown rather than a row of buttons.
 */

const sectionKey = (id: string): string => `clipper.section.${id}`;

/**
 * A titled group of settings that folds away. One with nothing in it yet (`empty`) is only its heading and its "+".
 * Instructions go in `info`, behind a small "i", not on the panel. `defaultOpen` can follow what the clip has (a crop section opens when the
 * clip is cropped); once the user folds or unfolds it, their choice is kept.
 */
export function Section({
  id,
  title,
  action,
  info,
  infoLabel,
  empty = false,
  defaultOpen = true,
  className,
  children,
  ...rest
}: {
  id: string;
  title: ReactNode;
  action?: ReactNode;
  /** Instructions, as short points, shown from the "i" by the title. */
  info?: ReadonlyArray<ReactNode>;
  /** What the "i" is about, when the title isn't plain text. */
  infoLabel?: string;
  empty?: boolean;
  defaultOpen?: boolean;
  className?: string;
  children?: ReactNode;
} & Omit<React.HTMLAttributes<HTMLElement>, 'id' | 'title'>) {
  const [stored, setStored] = useState(() => localStorage.getItem(sectionKey(id)));
  const open = stored === null ? defaultOpen : stored === '1';
  const toggle = (): void => {
    const next = open ? '0' : '1';
    localStorage.setItem(sectionKey(id), next);
    setStored(next);
  };
  return (
    <section {...rest} data-section={id} className={cn('px-4 py-2.5', className)}>
      <header className="flex h-9 items-center gap-1">
        <button type="button" aria-expanded={open} onClick={toggle} className="flex h-full min-w-0 items-center text-left">
          <span className="truncate text-[13px] font-semibold text-text">{title}</span>
        </button>
        {info && <InfoTip label={infoLabel ?? (typeof title === 'string' ? title.toLowerCase() : id)} points={info} />}
        <span className="flex-1" />
        {action}
        {!empty && (
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            onClick={toggle}
            className="grid size-6 shrink-0 place-items-center rounded-md text-subtle hover:bg-surface-3 hover:text-text"
          >
            <ChevronDown size={14} className={cn('transition-transform duration-200', !open && '-rotate-90')} />
          </button>
        )}
      </header>
      {open && !empty && (
        <div className="fold">
          {/* The right 28px is the gutter for the diamonds (see KeySlot): every field in the panel stops at the same edge. */}
          <div className="space-y-3 pt-1.5 pr-7 pb-2">{children}</div>
        </div>
      )}
    </section>
  );
}

/** What a row's "i" says: shown beside the row's name, so the fields themselves stay in one even column. */
export interface RowTip {
  label: string;
  points: ReadonlyArray<ReactNode>;
}

/** The width of the column of names down the left of the panel; every row uses it so the fields line up. */
const NAME_COLUMN = 'w-[92px]';

/**
 * The place for the ◇ keyframe button at the right end of a row. It hangs in the gutter the section keeps free on its right,
 * so a row with a diamond and a row without one (and a full-width text box) all stop at the same edge. In a pair of fields
 * (`pair-grid`) the left field's slot stays in its own column instead.
 */
export function KeySlot({ children }: { children?: ReactNode }) {
  return <span className="key-slot -mr-7 flex size-5 shrink-0 items-center justify-center">{children}</span>;
}

/** A number field in a row that has no keyframes: it keeps the diamond's column so it lines up with those that do. */
export function SlotNumber({ className, ...props }: NumberFieldProps) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <NumberField className="min-w-0 flex-1" {...props} />
      <KeySlot />
    </div>
  );
}

/** A small heading for a group of rows inside a section. */
export function GroupLabel({ children }: { children: ReactNode }) {
  return <div className="pt-2 text-[11px] font-semibold text-subtle">{children}</div>;
}

/**
 * What a slider needs to feel smooth. While it is dragged the thumb follows the pointer at once (from here, not from the
 * project), and the change is handed on at most once per frame: the pointer reports much more often than the screen draws,
 * and each change redraws the preview. Letting go hands on the last value as the final change (one undo step).
 */
export function useSliderDrag(value: number, onChange: (value: number, final: boolean) => void, onStart?: () => void) {
  const dragging = useRef(false);
  const last = useRef(value);
  const pending = useRef<number | null>(null);
  const frame = useRef(0);
  const [live, setLive] = useState<number | null>(null);
  const send = useRef(onChange);
  send.current = onChange;
  useEffect(
    () => () => {
      if (frame.current) cancelAnimationFrame(frame.current);
    },
    [],
  );
  return {
    /** The value to draw: where the pointer has the thumb, or the setting itself when nothing is dragged. */
    shown: live ?? value,
    /** Put on the element that holds the slider. */
    handlers: {
      onPointerDownCapture: (): void => {
        dragging.current = true;
        last.current = value;
        onStart?.();
      },
      onPointerUpCapture: (): void => {
        if (!dragging.current) return;
        dragging.current = false;
        if (frame.current) cancelAnimationFrame(frame.current);
        frame.current = 0;
        pending.current = null;
        setLive(null);
        send.current(last.current, true);
      },
    },
    /** The slider's own change. */
    change: (v: number): void => {
      last.current = v;
      // Keys have no pointer to let go: each press is a change of its own.
      if (!dragging.current) {
        send.current(v, true);
        return;
      }
      setLive(v);
      pending.current = v;
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        const p = pending.current;
        pending.current = null;
        if (p !== null) send.current(p, false);
      });
    },
  };
}

/** The number beside a slider: type a value and press Enter. */
function ValueBox({
  label,
  value,
  digits,
  suffix,
  changed,
  onCommit,
}: {
  label: string;
  value: number;
  digits: number;
  suffix?: string;
  changed: boolean;
  onCommit: (v: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const cancelled = useRef(false);
  const shown = Number(value.toFixed(digits));
  const commit = (): void => {
    const typed = text;
    setText(null);
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const v = typed === null ? NaN : Number.parseFloat(typed);
    if (Number.isFinite(v) && v !== shown) onCommit(v);
  };
  return (
    <span
      className={cn(
        'flex h-8 w-[62px] shrink-0 items-center rounded-md border border-transparent bg-surface-3 px-1.5 focus-within:border-accent focus-within:bg-surface',
        changed ? 'text-text' : 'text-muted',
      )}
    >
      <input
        aria-label={`${label} value`}
        inputMode="decimal"
        className="tabular w-full min-w-0 bg-transparent text-right text-[11px] outline-none"
        value={text ?? String(shown)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          else if (e.key === 'Escape') {
            cancelled.current = true;
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {suffix && <span className="ml-0.5 shrink-0 text-[10px] text-subtle">{suffix}</span>}
    </span>
  );
}

/**
 * One adjustable number: its name, a slider, the value (which can be typed) and, when it has been changed, a way back to
 * the default (the button, or a double-click on the slider). Dragging is one undo step.
 */
export function SliderRow({
  label,
  name = label,
  value,
  min,
  max,
  step = 1,
  digits,
  suffix,
  def,
  track,
  onStart,
  onChange,
  after,
  tip,
}: {
  label: string;
  /** What the row's "i" says, beside its name. */
  tip?: RowTip;
  /** What the slider is called, when the label shown is shorter. */
  name?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  digits?: number;
  suffix?: string;
  /** The default: a changed value offers to go back to it. */
  def?: number;
  /** A background for the slider's track (a colour ramp). */
  track?: string;
  onStart?: () => void;
  onChange: (value: number, final: boolean) => void;
  /** Something at the end of the row, such as a keyframe diamond. */
  after?: ReactNode;
}) {
  const drag = useSliderDrag(value, onChange, onStart);
  const places = digits ?? (step >= 1 ? 0 : step >= 0.1 ? 1 : 2);
  const changed = def !== undefined && Math.abs(value - def) > 1e-9;
  const reset = (): void => {
    if (changed) onChange(def!, true);
  };
  return (
    <div className="flex h-8 items-center gap-2" data-slider-row={name}>
      <div className={cn('flex shrink-0 items-center gap-0.5', NAME_COLUMN)}>
        <span
          className={cn('line-clamp-2 min-w-0 flex-1 text-xs leading-tight break-words', changed ? 'font-medium text-text' : 'text-muted')}
          title={name}
        >
          {label}
        </span>
        {tip && <InfoTip label={tip.label} points={tip.points} side="top" className="size-4" />}
        {changed && (
          <button
            type="button"
            aria-label={`Reset ${name}`}
            title={`Reset ${name}`}
            onClick={reset}
            className="shrink-0 text-subtle hover:text-accent-text"
          >
            <RotateCcw size={11} />
          </button>
        )}
      </div>
      <div className="min-w-0 flex-1" onDoubleClick={reset} {...drag.handlers}>
        <Slider label={name} value={drag.shown} min={min} max={max} step={step} track={track} onChange={drag.change} />
      </div>
      <ValueBox
        label={name}
        value={drag.shown}
        digits={places}
        suffix={suffix}
        changed={changed}
        onCommit={(v) => onChange(Math.min(max, Math.max(min, v)), true)}
      />
      <KeySlot>{after}</KeySlot>
    </div>
  );
}

/**
 * A named row. The panel is two even columns: a pair of number fields takes one each, and here the name takes the left
 * and the control the right, so a dropdown is as wide as a number field in the row above or below it, and every control
 * ends at the same edge (with the diamond's column after it).
 */
export function Row({ label, tip, children }: { label: string; tip?: RowTip; children: ReactNode }) {
  return (
    <div className="pair-grid min-h-8 items-center">
      <span className="flex min-w-0 items-center gap-0.5">
        <span className="min-w-0 text-xs leading-tight break-words text-muted" title={label}>
          {label}
        </span>
        {tip && <InfoTip label={tip.label} points={tip.points} side="top" className="size-4" />}
      </span>
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1">{children}</div>
        <KeySlot />
      </div>
    </div>
  );
}

/** A dropdown row. */
export function SelectRow({
  label,
  value,
  onChange,
  children,
  style,
  tip,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  style?: React.CSSProperties;
  tip?: RowTip;
}) {
  return (
    <Row label={label} tip={tip}>
      <Select aria-label={label} value={value} style={style} onChange={(e) => onChange(e.target.value)} className="w-full">
        {children}
      </Select>
    </Row>
  );
}

/** An on/off setting: the name on the left, the switch on the right. */
export function SwitchRow({
  label,
  checked,
  onChange,
  tip,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  tip?: RowTip;
}) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-2">
      <span className="flex min-w-0 flex-1 items-center gap-0.5 text-xs text-muted">
        <span className="min-w-0 break-words">{label}</span>
        {tip && <InfoTip label={tip.label} points={tip.points} side="top" className="size-4" />}
      </span>
      <Toggle label={label} checked={checked} onChange={onChange} />
      <KeySlot />
    </div>
  );
}

const SWATCHES = ['#ffffff', '#151515', '#ff4d4f', '#ff9f1a', '#ffd400', '#2fbf71', '#2f8cff', '#8b5cf6', '#ff4fa3'];

const GRADIENT_PRESETS: Array<[string, string]> = [
  ['#ff9a3c', '#ff4fa3'],
  ['#4ecde6', '#2f8cff'],
  ['#8b5cf6', '#ff4fa3'],
  ['#2fbf71', '#ffd400'],
  ['#151515', '#5f6368'],
];

/** A hex colour for the picker, whatever the stored text. */
const hexOf = (value: string): string => (/^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7).toLowerCase() : '#ffffff');

/** One swatch of the palette. */
function Swatch({ colour, on, label, onPick }: { colour: string; on: boolean; label: string; onPick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      onClick={onPick}
      className={cn('size-6 rounded-md border border-border-strong', on && 'ring-2 ring-accent ring-offset-1 ring-offset-surface')}
      style={{ background: colour }}
    />
  );
}

/** The palette and the picker for any other colour: it sets whatever `onPick` is told to. */
function Palette({
  label,
  colour,
  onPick,
  onStart,
}: {
  label: string;
  colour: string;
  onPick: (value: string, final: boolean) => void;
  onStart?: () => void;
}) {
  const picking = useRef(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {SWATCHES.map((c) => (
        <Swatch key={c} colour={c} on={colour === c} label={`${label} ${c}`} onPick={() => onPick(c, true)} />
      ))}
      <label
        title="Any other colour"
        className={cn(
          'relative size-6 cursor-pointer overflow-hidden rounded-md border border-border-strong',
          !SWATCHES.includes(colour) && 'ring-2 ring-accent ring-offset-1 ring-offset-surface',
        )}
        style={{ background: 'conic-gradient(#ff4d4f, #ffd400, #2fbf71, #2f8cff, #8b5cf6, #ff4d4f)' }}
      >
        <input
          type="color"
          aria-label={label}
          value={colour}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
          onChange={(e) => {
            if (!picking.current) {
              picking.current = true;
              onStart?.();
            }
            onPick(e.target.value, false);
          }}
          onBlur={(e) => {
            if (picking.current) onPick(e.target.value, true);
            picking.current = false;
          }}
        />
      </label>
    </div>
  );
}

/**
 * A colour: one row showing it, which opens the common ones and the picker for any other. Where a gradient makes sense
 * (`gradient`), the opened part has two choices, Solid and Gradient; a gradient is two colours and an angle.
 */
export function ColorField({
  label,
  value,
  onStart,
  onChange,
  gradient = false,
  tip,
}: {
  label: string;
  tip?: RowTip;
  value: string;
  onStart?: () => void;
  onChange: (value: string, final: boolean) => void;
  gradient?: boolean;
}) {
  const grad = parseGradient(value);
  const color = hexOf(grad ? grad.from : value);
  const [open, setOpen] = useState(false);
  const [stop, setStop] = useState<'from' | 'to'>('from');
  const g = grad ?? { from: color, to: '#ff4fa3', angle: 135 };
  const setGradient = (patch: Partial<typeof g>, final: boolean): void => onChange(formatGradient({ ...g, ...patch }), final);
  return (
    <div data-colour-field={label}>
      <Row label={label} tip={tip}>
        <button
          type="button"
          aria-label={`Choose ${label.toLowerCase()}`}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md bg-surface-3 pr-2 pl-1.5 text-left"
        >
          <span className="size-5 shrink-0 rounded-[5px] border border-border-strong" style={{ background: grad ? value : color }} />
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-text uppercase">{grad ? 'Gradient' : color}</span>
          <ChevronDown size={14} className={cn('shrink-0 text-subtle transition-transform duration-200', open && 'rotate-180')} />
        </button>
      </Row>
      {open && (
        <div className="fold">
          <div>
            <div className="space-y-2.5 pt-2">
              {gradient && (
                <div className="flex gap-0.5 rounded-lg bg-surface-3 p-0.5" role="tablist" aria-label={`${label} type`}>
                  {(['Solid', 'Gradient'] as const).map((kind) => {
                    const on = (kind === 'Gradient') === !!grad;
                    return (
                      <button
                        key={kind}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        onClick={() => {
                          if (on) return;
                          if (kind === 'Gradient') onChange(formatGradient({ from: color, to: GRADIENT_PRESETS[0]![1], angle: 135 }), true);
                          else onChange(color, true);
                        }}
                        className={cn(
                          'h-6 flex-1 rounded-md text-[11px] font-medium',
                          on ? 'bg-tab-active text-tab-active-fg' : 'text-muted hover:text-text',
                        )}
                      >
                        {kind}
                      </button>
                    );
                  })}
                </div>
              )}
              {grad ? (
                <>
                  <div className="h-7 rounded-md border border-border-strong" style={{ background: value }} data-gradient-preview />
                  <div className="flex gap-2">
                    {(['from', 'to'] as const).map((which) => (
                      <button
                        key={which}
                        type="button"
                        aria-pressed={stop === which}
                        aria-label={`${label} ${which === 'from' ? 'first' : 'second'} colour`}
                        onClick={() => setStop(which)}
                        className={cn(
                          'flex h-7 flex-1 items-center gap-1.5 rounded-md bg-surface-3 px-1.5 text-[11px] text-muted',
                          stop === which && 'ring-2 ring-accent',
                        )}
                      >
                        <span className="size-4 rounded border border-border-strong" style={{ background: g[which] }} />
                        {which === 'from' ? 'Start' : 'End'}
                      </button>
                    ))}
                  </div>
                  <Palette
                    label={label}
                    colour={hexOf(g[stop])}
                    onStart={onStart}
                    onPick={(c, final) => setGradient({ [stop]: c }, final)}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    {GRADIENT_PRESETS.map(([from, to]) => (
                      <button
                        key={from + to}
                        type="button"
                        aria-label={`${label} preset ${from} to ${to}`}
                        onClick={() => setGradient({ from, to }, true)}
                        className="size-6 rounded-md border border-border-strong"
                        style={{ background: formatGradient({ from, to, angle: 135 }) }}
                      />
                    ))}
                  </div>
                  <SliderRow
                    label="Angle"
                    value={g.angle}
                    min={0}
                    max={360}
                    step={5}
                    suffix="°"
                    def={135}
                    onStart={onStart}
                    onChange={(v, final) => setGradient({ angle: v }, final)}
                  />
                </>
              ) : (
                <Palette label={label} colour={color} onStart={onStart} onPick={onChange} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

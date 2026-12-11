import { cn, InfoTip, Slider, Toggle } from '@clipper/ui';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';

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
          <div className="space-y-3 pt-1.5 pb-2">{children}</div>
        </div>
      )}
    </section>
  );
}

/** A small heading for a group of rows inside a section. */
export function GroupLabel({ children }: { children: ReactNode }) {
  return <div className="pt-2 text-[11px] font-semibold text-subtle">{children}</div>;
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
}: {
  label: string;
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
  const dragging = useRef(false);
  const last = useRef(value);
  const places = digits ?? (step >= 1 ? 0 : step >= 0.1 ? 1 : 2);
  const changed = def !== undefined && Math.abs(value - def) > 1e-9;
  const reset = (): void => {
    if (changed) onChange(def!, true);
  };
  return (
    <div className="flex h-8 items-center gap-2.5" data-slider-row={name}>
      <div className="flex w-[76px] shrink-0 items-center gap-1">
        <span className={cn('line-clamp-2 min-w-0 text-xs leading-tight', changed ? 'font-medium text-text' : 'text-muted')} title={name}>
          {label}
        </span>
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
      <div
        className="min-w-0 flex-1"
        onDoubleClick={reset}
        onPointerDownCapture={() => {
          dragging.current = true;
          last.current = value;
          onStart?.();
        }}
        onPointerUpCapture={() => {
          if (!dragging.current) return;
          dragging.current = false;
          onChange(last.current, true);
        }}
      >
        <Slider
          label={name}
          value={value}
          min={min}
          max={max}
          step={step}
          track={track}
          onChange={(v) => {
            last.current = v;
            // Keys have no pointer to let go: each press is a change of its own.
            onChange(v, !dragging.current);
          }}
        />
      </div>
      <ValueBox
        label={name}
        value={value}
        digits={places}
        suffix={suffix}
        changed={changed}
        onCommit={(v) => onChange(Math.min(max, Math.max(min, v)), true)}
      />
      {after}
    </div>
  );
}

/** A named row with its control on the right. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center gap-2.5">
      <span className="w-[76px] shrink-0 truncate text-xs text-muted" title={label}>
        {label}
      </span>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1">{children}</div>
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
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <Row label={label}>
      <select
        aria-label={label}
        value={value}
        style={style}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-full min-w-0 rounded-md border border-transparent bg-surface-3 px-2.5 text-xs text-text outline-none focus:border-accent"
      >
        {children}
      </select>
    </Row>
  );
}

/** An on/off setting: the name on the left, the switch on the right. */
export function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-2.5">
      <span className="text-xs text-muted">{label}</span>
      <Toggle label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

const SWATCHES = ['#ffffff', '#151515', '#ff4d4f', '#ff9f1a', '#ffd400', '#2fbf71', '#2f8cff', '#8b5cf6', '#ff4fa3'];

/** A colour: one row showing it, which opens the common ones and the picker for any other. */
export function ColorField({
  label,
  value,
  onStart,
  onChange,
}: {
  label: string;
  value: string;
  onStart?: () => void;
  onChange: (value: string, final: boolean) => void;
}) {
  const color = /^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7).toLowerCase() : '#ffffff';
  const [open, setOpen] = useState(false);
  const picking = useRef(false);
  return (
    <div data-colour-field={label}>
      <Row label={label}>
        <button
          type="button"
          aria-label={`Choose ${label.toLowerCase()}`}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md bg-surface-3 pr-2 pl-1.5 text-left"
        >
          <span className="size-5 shrink-0 rounded-[5px] border border-border-strong" style={{ background: color }} />
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-text uppercase">{color}</span>
          <ChevronDown size={14} className={cn('shrink-0 text-subtle transition-transform duration-200', open && 'rotate-180')} />
        </button>
      </Row>
      {open && (
        <div className="fold">
          <div>
            <div className="flex flex-wrap items-center gap-2 pt-2 pl-[86px]">
              {SWATCHES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-label={`${label} ${s}`}
                  aria-pressed={color === s}
                  onClick={() => onChange(s, true)}
                  className={cn(
                    'size-6 rounded-md border border-border-strong',
                    color === s && 'ring-2 ring-accent ring-offset-1 ring-offset-surface',
                  )}
                  style={{ background: s }}
                />
              ))}
              <label
                title="Any other colour"
                className={cn(
                  'relative size-6 cursor-pointer overflow-hidden rounded-md border border-border-strong',
                  !SWATCHES.includes(color) && 'ring-2 ring-accent ring-offset-1 ring-offset-surface',
                )}
                style={{ background: 'conic-gradient(#ff4d4f, #ffd400, #2fbf71, #2f8cff, #8b5cf6, #ff4d4f)' }}
              >
                <input
                  type="color"
                  aria-label={label}
                  value={color}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                  onChange={(e) => {
                    if (!picking.current) {
                      picking.current = true;
                      onStart?.();
                    }
                    onChange(e.target.value, false);
                  }}
                  onBlur={(e) => {
                    if (picking.current) onChange(e.target.value, true);
                    picking.current = false;
                  }}
                />
              </label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

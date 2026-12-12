import { cn, useTx } from '@clipper/ui';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

/** Tracks an element's content size. */
export function useElementSize<T extends HTMLElement>(ref: RefObject<T | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  const tx = useTx();
  return (
    <div className="mb-2 flex items-center justify-between">
      <h3 className="text-xs font-semibold text-text">{tx(children)}</h3>
      {action}
    </div>
  );
}

export interface NumberFieldProps {
  label: string;
  value: number;
  onChange: (value: number, final: boolean) => void;
  /** Called once when a drag-scrub starts (to group it into one undo step). */
  onScrubStart?: () => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  digits?: number;
  className?: string;
}

/**
 * Numeric input. Drag the label left/right to scrub (Shift = 10×, Alt = 0.1×), type to set,
 * Arrow keys to nudge.
 */
export function NumberField({ label, value, onChange, onScrubStart, step = 1, min, max, suffix, digits = 1, className }: NumberFieldProps) {
  const [text, setText] = useState<string | null>(null);
  const clamp = (v: number): number => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const shown = text ?? format(value, digits);
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null);

  const commitText = (): void => {
    if (text === null) return;
    const v = Number.parseFloat(text);
    setText(null);
    if (Number.isFinite(v) && v !== value) onChange(clamp(v), true);
  };

  return (
    <label
      className={cn(
        'flex h-8 min-w-0 items-center gap-1 rounded-md border border-transparent bg-surface-3 pr-1.5 text-xs focus-within:border-accent focus-within:bg-surface',
        className,
      )}
    >
      <span
        className="flex h-full shrink-0 cursor-ew-resize items-center pl-1.5 text-subtle select-none"
        onPointerDown={(e) => {
          e.preventDefault();
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, start: value, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          if (!d.moved && Math.abs(dx) < 2) return;
          if (!d.moved) onScrubStart?.();
          d.moved = true;
          const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
          onChange(clamp(d.start + Math.round(dx / 2) * step * mult), false);
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (d?.moved) onChange(value, true);
        }}
      >
        {label}
      </span>
      <input
        className="tabular w-full min-w-0 bg-transparent text-right text-text outline-none"
        value={shown}
        inputMode="decimal"
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          else if (e.key === 'Escape') {
            setText(null);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const mult = e.shiftKey ? 10 : 1;
            onChange(clamp(value + (e.key === 'ArrowUp' ? step : -step) * mult), true);
            setText(null);
          }
        }}
      />
      {suffix && <span className="shrink-0 text-subtle">{suffix}</span>}
    </label>
  );
}

function format(v: number, digits: number): string {
  const s = v.toFixed(digits);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
  label,
}: {
  label?: string;
  value: T;
  options: Array<{ value: T; label: ReactNode; title?: string; disabled?: boolean }>;
  onChange: (value: T) => void;
  className?: string;
}) {
  const tx = useTx();
  return (
    <div className={cn('flex rounded-lg bg-surface-3 p-0.5', className)} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            'flex h-7 flex-1 items-center justify-center gap-1 rounded-md px-2 text-[11px] font-semibold whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-40',
            value === o.value ? 'bg-tab-active text-tab-active-fg shadow-sm' : 'text-muted hover:text-text',
          )}
        >
          {tx(o.label)}
        </button>
      ))}
    </div>
  );
}

const MODAL_WIDTH = { md: 'max-w-md', lg: 'max-w-xl', xl: 'max-w-3xl', '2xl': 'max-w-6xl' } as const;

export function Modal({
  title,
  children,
  footer,
  onClose,
  size = 'md',
}: {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose?: () => void;
  size?: keyof typeof MODAL_WIDTH;
}) {
  const tx = useTx();
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-black/50 p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`flex max-h-full w-full ${MODAL_WIDTH[size]} animate-rise flex-col rounded-xl border border-border bg-surface shadow-panel`}
      >
        <h2 className="px-4 pt-4 text-lg font-semibold tracking-[-0.01em]">{tx(title)}</h2>
        <div className="min-h-0 overflow-y-auto px-4 py-3 text-[13px] text-muted">{children}</div>
        <div className="flex justify-end gap-2 border-t border-border px-4 py-3">{footer}</div>
      </div>
    </div>
  );
}

/** m:ss or h:mm:ss for durations. */
export function formatDuration(micros: number): string {
  const total = Math.max(0, Math.round(micros / 1e6));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** True when keyboard focus is in a text field (shortcuts should not fire). */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.closest('input, textarea, select, [contenteditable="true"]');
}

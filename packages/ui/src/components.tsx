import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import * as RadixSlider from '@radix-ui/react-slider';
import * as RadixTabs from '@radix-ui/react-tabs';
import * as RadixTooltip from '@radix-ui/react-tooltip';
import { forwardRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';

// ---------------------------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
}

const variantClass: Record<ButtonVariant, string> = {
  // Ink on paper: the one filled pill. Everything else is a quieter pill beside it.
  primary: 'bg-primary text-on-primary hover:opacity-85',
  secondary: 'bg-surface text-text border border-border-strong hover:bg-surface-3',
  ghost: 'bg-transparent text-muted hover:bg-surface-3 hover:text-text',
  danger: 'bg-danger text-white hover:opacity-90',
};

const sizeClass: Record<ButtonSize, string> = {
  sm: 'h-7 px-3 text-xs gap-1.5',
  md: 'h-8 px-4 text-[13px] gap-2',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, className, children, type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-semibold whitespace-nowrap transition active:scale-[0.97]',
        'disabled:pointer-events-none disabled:opacity-45',
        variantClass[variant],
        sizeClass[size],
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  active?: boolean;
  size?: 'sm' | 'md';
}

/** Round icon-only button. `label` is required: it becomes the accessible name and tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, active, size = 'md', className, children, type = 'button', ...props },
  ref,
) {
  return (
    <Tooltip content={label}>
      <button
        ref={ref}
        type={type}
        aria-label={label}
        aria-pressed={active}
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-full text-muted transition-[color,background-color,transform] active:scale-90',
          'hover:bg-surface-3 hover:text-text disabled:pointer-events-none disabled:opacity-45',
          size === 'sm' ? 'size-7' : 'size-8',
          active && 'bg-primary text-on-primary hover:bg-primary hover:text-on-primary',
          className,
        )}
        {...props}
      >
        {children}
      </button>
    </Tooltip>
  );
});

// ---------------------------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------------------------

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <RadixTooltip.Provider delayDuration={400} skipDelayDuration={150}>
      {children}
    </RadixTooltip.Provider>
  );
}

export function Tooltip({
  content,
  children,
  side = 'bottom',
}: {
  content: ReactNode;
  children: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  return (
    <RadixTooltip.Root>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          sideOffset={6}
          className="z-50 max-w-72 animate-pop rounded-lg bg-primary px-2.5 py-1 text-xs text-on-primary shadow-panel"
        >
          {content}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}

// ---------------------------------------------------------------------------------------------
// InfoTip
// ---------------------------------------------------------------------------------------------

/**
 * Instructions kept out of the way: a small "i" that shows them as short points on hover or keyboard focus. `label` says
 * what they are about.
 */
export function InfoTip({
  label,
  points,
  side = 'left',
  className,
}: {
  label: string;
  points: ReadonlyArray<ReactNode>;
  side?: 'top' | 'bottom' | 'left' | 'right';
  className?: string;
}) {
  return (
    <RadixTooltip.Root delayDuration={0}>
      <RadixTooltip.Trigger asChild>
        <button
          type="button"
          aria-label={`About ${label}`}
          data-info={label}
          // A click keeps it open instead of closing it.
          onClick={(e) => e.preventDefault()}
          onPointerDown={(e) => e.preventDefault()}
          className={cn('grid size-5 shrink-0 place-items-center rounded-full text-subtle hover:text-text', className)}
        >
          <span
            aria-hidden
            className="grid size-3.5 place-items-center rounded-full border border-current text-[9px] leading-none font-bold"
          >
            i
          </span>
        </button>
      </RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="z-50 w-64 animate-pop rounded-xl border border-border bg-surface p-3 text-xs leading-snug text-text shadow-panel"
        >
          <ul className="list-disc space-y-1 pl-4 marker:text-subtle">
            {points.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}

// ---------------------------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------------------------

export interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode;
  actions?: ReactNode;
}

export function Panel({ title, actions, className, children, ...props }: PanelProps) {
  return (
    <section className={cn('flex min-h-0 min-w-0 flex-col bg-surface', className)} {...props}>
      {(title || actions) && (
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
          <h2 className="truncate text-sm font-semibold tracking-[-0.01em] text-text">{title}</h2>
          <div className="flex items-center gap-1">{actions}</div>
        </header>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------------------------

export const Tabs = RadixTabs.Root;
export const TabsContent = RadixTabs.Content;

export function TabsList({ className, ...props }: RadixTabs.TabsListProps) {
  return <RadixTabs.List className={cn('flex items-center gap-1', className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: RadixTabs.TabsTriggerProps) {
  return (
    <RadixTabs.Trigger
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-muted transition-colors',
        'hover:text-text data-[state=active]:bg-primary data-[state=active]:text-on-primary',
        className,
      )}
      {...props}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Slider
// ---------------------------------------------------------------------------------------------

export interface SliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  label: string;
  className?: string;
  /** A background for the track (a colour ramp); the filled part is then not drawn. */
  track?: string;
}

export function Slider({ value, min = 0, max = 100, step = 1, onChange, label, className, track }: SliderProps) {
  return (
    <RadixSlider.Root
      className={cn('relative flex h-5 w-full touch-none items-center select-none', className)}
      value={[value]}
      min={min}
      max={max}
      step={step}
      onValueChange={(v) => onChange(v[0] ?? value)}
      aria-label={label}
    >
      <RadixSlider.Track
        className={cn('relative grow overflow-hidden rounded-full bg-surface-3', track ? 'h-1.5' : 'h-1')}
        style={track ? { background: track } : undefined}
      >
        {!track && <RadixSlider.Range className="absolute h-full bg-accent" />}
      </RadixSlider.Track>
      <RadixSlider.Thumb
        className="block size-3.5 rounded-full border-2 border-accent bg-surface shadow transition-transform hover:scale-110"
        aria-label={label}
      />
    </RadixSlider.Root>
  );
}

/** On/off switch. `label` names it for screen readers; pass children to show a visible label beside it. */
export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  className,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <label className={cn('inline-flex items-center gap-2 text-xs text-text select-none', disabled && 'opacity-50', className)}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-accent',
          checked ? 'bg-accent' : 'bg-border-strong',
        )}
      >
        <span
          className={cn(
            'block size-3 rounded-full shadow transition-transform',
            checked ? 'translate-x-3.5 bg-accent-fg' : 'translate-x-0.5 bg-white',
          )}
        />
      </button>
      {children}
    </label>
  );
}

// ---------------------------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------------------------

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
const badgeTone: Record<BadgeTone, string> = {
  neutral: 'bg-surface-3 text-muted',
  accent: 'bg-accent-soft text-accent-text',
  success: 'bg-success/15 text-success',
  warning: 'bg-warning/15 text-warning',
  danger: 'bg-danger/15 text-danger',
};

export function Badge({ tone = 'neutral', className, ...props }: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return (
    <span
      className={cn('inline-flex h-5 items-center rounded px-1.5 text-[11px] font-medium whitespace-nowrap', badgeTone[tone], className)}
      {...props}
    />
  );
}

export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-surface-2 px-1 font-mono text-[11px] text-muted',
        className,
      )}
      {...props}
    />
  );
}

/** `value` 0..1, or negative for "working, no measurable progress". */
export function ProgressBar({ value, className, label }: { value: number; className?: string; label?: string }) {
  const indeterminate = value < 0;
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={indeterminate ? undefined : pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('h-1 w-full overflow-hidden rounded-full bg-surface-3', className)}
    >
      {indeterminate ? (
        <div className="h-full w-full animate-pulse rounded-full bg-accent/60" />
      ) : (
        <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
      )}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      {icon && <div className="text-subtle">{icon}</div>}
      <p className="text-[13px] font-medium text-text">{title}</p>
      {children && <div className="max-w-64 text-xs text-muted">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Menu (dropdown)
// ---------------------------------------------------------------------------------------------

export const Menu = RadixMenu.Root;
export const MenuTrigger = RadixMenu.Trigger;

export function MenuContent({ className, align = 'start', sideOffset = 4, ...props }: RadixMenu.DropdownMenuContentProps) {
  return (
    <RadixMenu.Portal>
      <RadixMenu.Content
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'z-50 min-w-48 animate-pop rounded-xl border border-border bg-surface p-1.5 text-xs text-text shadow-panel',
          className,
        )}
        {...props}
      />
    </RadixMenu.Portal>
  );
}

export function MenuItem({ className, shortcut, children, ...props }: RadixMenu.DropdownMenuItemProps & { shortcut?: string }) {
  return (
    <RadixMenu.Item
      className={cn(
        'flex h-7 cursor-default items-center gap-2 rounded-lg px-2 outline-none select-none',
        'data-[disabled]:opacity-40 data-[highlighted]:bg-surface-3',
        className,
      )}
      {...props}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && <span className="text-[11px] text-subtle">{shortcut}</span>}
    </RadixMenu.Item>
  );
}

export function MenuSeparator({ className, ...props }: RadixMenu.DropdownMenuSeparatorProps) {
  return <RadixMenu.Separator className={cn('my-1 h-px bg-border', className)} {...props} />;
}

export function MenuLabel({ className, ...props }: RadixMenu.DropdownMenuLabelProps) {
  return <RadixMenu.Label className={cn('px-2 pt-1.5 pb-1 text-[11px] text-subtle', className)} {...props} />;
}

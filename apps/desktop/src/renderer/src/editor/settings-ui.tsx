import { Select, useTx } from '@clipper/ui';
import type { ReactNode } from 'react';

/** A titled box of rows, the building block of Settings and System info. */
export function Group({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  const tx = useTx();
  return (
    <section className="mb-6 last:mb-0">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="flex-1 text-[11px] font-semibold tracking-wide text-subtle uppercase">{tx(title)}</h3>
        {action}
      </div>
      <div className="divide-y divide-border rounded-lg border border-border bg-surface-2/40">{children}</div>
    </section>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  const tx = useTx();
  return (
    <div className="flex items-center gap-4 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-xs text-text">{tx(label)}</div>
        {hint && <div className="mt-0.5 text-[11px] leading-snug text-subtle">{tx(hint)}</div>}
      </div>
      <div className="flex min-w-0 shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

export function Pick<T extends string | number>({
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

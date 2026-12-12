import { cn } from '@clipper/ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useT } from '../state/i18n';

export interface ContextMenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** A line above this entry. */
  separator?: boolean;
  /** Shown in red: it removes something. */
  danger?: boolean;
  /** The keyboard shortcut for it, shown on the right. */
  shortcut?: string;
}

interface ContextMenuState {
  open: { x: number; y: number; items: ContextMenuItem[] } | null;
}

const useContextMenu = create<ContextMenuState>(() => ({ open: null }));

/** Shows a menu at the pointer (right-click). */
export function openContextMenu(x: number, y: number, items: ContextMenuItem[]): void {
  useContextMenu.setState({ open: items.length ? { x, y, items } : null });
}

export function closeContextMenu(): void {
  useContextMenu.setState({ open: null });
}

/** The one right-click menu of the editor. Closes on any click elsewhere, Escape, scrolling or losing focus. */
export function ContextMenuHost() {
  const t = useT();
  const open = useContextMenu((s) => s.open);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  useLayoutEffect(() => {
    if (!open || !box.current) return;
    const r = box.current.getBoundingClientRect();
    setPos({
      x: Math.max(4, Math.min(open.x, window.innerWidth - r.width - 4)),
      y: Math.max(4, Math.min(open.y, window.innerHeight - r.height - 4)),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent): void => {
      if (!box.current?.contains(e.target as Node)) closeContextMenu();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeContextMenu();
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', closeContextMenu);
    window.addEventListener('wheel', closeContextMenu, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', closeContextMenu);
      window.removeEventListener('wheel', closeContextMenu);
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      ref={box}
      role="menu"
      className="fixed z-[60] min-w-44 animate-pop rounded-xl border border-border bg-surface p-1.5 shadow-panel"
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {open.items.map((item) => (
        <div key={item.label}>
          {item.separator && <div className="my-1 h-px bg-border" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              closeContextMenu();
              item.onSelect();
            }}
            className={cn(
              'flex h-7 w-full items-center gap-6 rounded px-2 text-left text-xs',
              item.disabled ? 'text-subtle' : item.danger ? 'text-danger hover:bg-surface-3' : 'text-text hover:bg-surface-3',
            )}
          >
            <span className="min-w-0 flex-1 truncate">{t(item.label)}</span>
            {item.shortcut && <span className="tabular shrink-0 text-[11px] text-subtle">{item.shortcut}</span>}
          </button>
        </div>
      ))}
    </div>
  );
}

import type { Short } from '@clipper/core';
import { cn } from '@clipper/ui';
import { Pencil } from 'lucide-react';
import { useRef, useState } from 'react';
import { updateShort, useEditor } from '../state/editor';
import { showCanvasOptions } from '../state/templates';

/**
 * The short's name over its canvas (as a frame is labelled in design tools): a click opens the canvas settings in
 * Properties, a double-click or the pencil renames it here.
 */
export function ShortNameTag({ short, left, top, maxWidth }: { short: Short; left: number; top: number; maxWidth: number }) {
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);
  // Nothing selected: the canvas is what Properties shows.
  const selected = useEditor((s) => s.selection.length === 0 && !s.selectedMarkerId);
  const finish = (value: string): void => {
    setEditing(false);
    const name = value.trim();
    if (!cancelled.current && name && name !== short.name) updateShort(short.id, 'Rename short', (s) => ({ ...s, name }));
    cancelled.current = false;
  };
  return (
    <div className="absolute z-10 flex h-6 items-center gap-0.5" style={{ left, top, maxWidth }} data-short-name>
      {editing ? (
        <input
          autoFocus
          defaultValue={short.name}
          aria-label="Rename this short"
          className="h-6 w-48 rounded-md border border-accent bg-surface px-1.5 text-xs font-semibold text-text outline-none"
          onFocus={(e) => e.target.select()}
          onBlur={(e) => finish(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            else if (e.key === 'Escape') {
              cancelled.current = true;
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
      ) : (
        <>
          <button
            type="button"
            title="Click for the canvas settings, double-click to rename"
            onClick={showCanvasOptions}
            onDoubleClick={() => setEditing(true)}
            className={cn(
              'min-w-0 truncate rounded-md px-1.5 py-0.5 text-xs font-semibold',
              selected ? 'bg-accent-soft text-accent-text' : 'text-muted hover:bg-surface-3 hover:text-text',
            )}
          >
            {short.name}
          </button>
          <button
            type="button"
            aria-label="Rename this short"
            title="Rename"
            onClick={() => setEditing(true)}
            className="grid size-6 shrink-0 place-items-center rounded-md text-subtle hover:bg-surface-3 hover:text-text"
          >
            <Pencil size={12} />
          </button>
        </>
      )}
    </div>
  );
}

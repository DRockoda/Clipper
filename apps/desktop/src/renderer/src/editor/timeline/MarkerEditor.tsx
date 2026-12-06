import { MARKER_COLORS, removeMarkers, type Marker } from '@clipper/core';
import { Button, cn } from '@clipper/ui';
import { Trash2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { commitShort, editMarker, selectMarker } from '../../state/editor';

/** Small popover under a ruler marker: name, colour, delete. Closes on Escape, Enter or a click outside. */
export function MarkerEditor({ marker, left, onClose }: { marker: Marker; left: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.select();
    const onDown = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [onClose]);

  const rename = (): void => {
    const name = input.current?.value.trim() ?? '';
    if (name !== marker.name) editMarker(marker.id, 'Rename marker', { name });
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Edit marker"
      className="absolute top-full z-40 mt-1 w-52 rounded-md border border-border bg-surface p-2 shadow-lg"
      style={{ left: Math.max(0, left - 8) }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onClose();
      }}
    >
      <input
        ref={input}
        defaultValue={marker.name}
        placeholder="Marker name"
        aria-label="Marker name"
        className="h-7 w-full rounded-md border border-border bg-surface-2 px-2 text-xs outline-none focus:border-accent"
        onBlur={rename}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            rename();
            onClose();
          }
        }}
      />
      <div className="mt-2 flex items-center gap-1">
        {MARKER_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Colour ${c}`}
            className={cn('size-5 rounded-full border-2', marker.color === c ? 'border-white' : 'border-transparent')}
            style={{ background: c }}
            onClick={() => editMarker(marker.id, 'Marker colour', { color: c })}
          />
        ))}
        <div className="flex-1" />
        <Button
          size="sm"
          variant="ghost"
          icon={<Trash2 size={12} />}
          aria-label="Delete marker"
          onClick={() => {
            commitShort('Delete marker', (s) => removeMarkers(s, [marker.id]));
            selectMarker(null);
            onClose();
          }}
        />
      </div>
    </div>
  );
}

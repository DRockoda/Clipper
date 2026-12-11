import { cn } from '@clipper/ui';
import { useEffect, useRef } from 'react';
import { useColourLooks } from '../FilterTiles';
import { TILE } from '../previews/engine';
import { stillFootage } from '../previews/footage';
import { filterPainter } from '../previews/painters';

/** The filter's looks as small pictures: one click swaps the look of a filter that is already on the clip. */
export function LookPicker({ value, onChange }: { value: string; onChange: (look: string) => void }) {
  const looks = useColourLooks();
  return (
    <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Look">
      {looks.map((look) => (
        <button
          key={look.value}
          type="button"
          role="radio"
          aria-checked={value === look.value}
          aria-label={`Look: ${look.label}`}
          onClick={() => onChange(look.value)}
          className="min-w-0 text-left"
        >
          <LookPicture look={look.value} on={value === look.value} />
          <span className={cn('mt-0.5 block truncate text-[10px]', value === look.value ? 'font-semibold text-text' : 'text-muted')}>
            {look.label}
          </span>
        </button>
      ))}
    </div>
  );
}

function LookPicture({ look, on }: { look: string; on: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    let off = false;
    void stillFootage().then((footage) => {
      if (!off) filterPainter(look)(ctx, footage, null);
    });
    return () => {
      off = true;
    };
  }, [look]);
  return (
    <canvas
      ref={canvas}
      width={TILE.width}
      height={TILE.height}
      className={cn('aspect-video w-full rounded-md bg-surface-3 object-cover', on ? 'ring-2 ring-accent' : 'ring-1 ring-border')}
    />
  );
}

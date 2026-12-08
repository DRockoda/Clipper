import { cardDef, type Template } from '@clipper/core';
import { rasterizeCard } from '@clipper/render';
import { useEffect, useMemo, useRef } from 'react';
import { AnimatedTextCard } from '../TextPreview';
import { previewShort } from './preview';
import { TemplateThumb } from './TemplateThumb';

/** Raster pixels per pixel of a 1080-wide frame: the picture is drawn sharper than the tile and scaled down by the browser. */
const SCALE = 0.34;

/**
 * A card or story on the same slate backdrop as the text styles beside it, instead of a picture of the whole short: the
 * card is drawn alone, where it would sit on the frame, and a card that changes with time plays while the pointer is on it.
 * A template without a card falls back to its usual thumbnail.
 */
export function CardThumb({ template, hovering }: { template: Template; hovering: boolean }) {
  const found = useMemo(() => {
    const items = previewShort(template, {}, false).tracks.flatMap((t) => t.items);
    const item = items.find((it) => it.type === 'text' && it.card);
    if (item?.type === 'text' && item.card) {
      return { card: item.card, duration: Math.max(1, item.duration / 1e6), at: template.thumbnailAt / 1e6, plain: null };
    }
    // A template that is only words (a hook, a caption): shown like the text styles beside it.
    const words = items.find((it) => it.type === 'text' && !it.card);
    if (words?.type !== 'text') return null;
    return { card: null, duration: 1, at: 0, plain: { content: words.content, style: words.style, animation: words.animation } };
  }, [template]);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!found?.card) return;
    const card = found.card;
    const draw = (time: number): void => {
      const c = canvas.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return;
      const raster = rasterizeCard({ card, pxScale: SCALE, time, duration: found.duration });
      if (c.width !== raster.width || c.height !== raster.height) {
        c.width = raster.width;
        c.height = raster.height;
        // The tile is a 1080-wide frame: the card keeps its true size on it.
        c.style.width = `${(raster.width / (1080 * SCALE)) * 100}%`;
      }
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(raster.canvas, 0, 0);
    };
    draw(found.at);
    if (!hovering || !cardDef(card.kind)?.dynamic) return;
    const start = performance.now();
    const timer = setInterval(() => draw(((performance.now() - start) / 1000) % found.duration), 90);
    return () => {
      clearInterval(timer);
      draw(found.at);
    };
  }, [found, hovering]);

  if (!found) return <TemplateThumb template={template} hovering={hovering} plain />;
  if (found.plain) return <AnimatedTextCard text={found.plain} className="rounded-none" />;
  return (
    <div
      className="relative aspect-[3/4] w-full overflow-hidden rounded-md bg-gradient-to-br from-slate-700 via-slate-800 to-slate-950"
      data-card-thumb
    >
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_30%_25%,rgba(120,140,200,0.35),transparent_60%)]" />
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/40 to-transparent" />
      <canvas ref={canvas} className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
    </div>
  );
}

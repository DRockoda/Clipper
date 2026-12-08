import type { Template } from '@clipper/core';
import { Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { buildScene, drawScene, loopScene, releaseScene, templateStill, type PreviewScene } from './preview';

/**
 * A template's picture in the gallery: a still of its best moment that plays (a few seconds, looped)
 * while the pointer is on it. Both are drawn by the real renderer with stand-in media. `plain` leaves optional media
 * (a picture behind the look) out, so the look is seen the way it first goes on a short.
 */
export function TemplateThumb({ template, hovering, plain = false }: { template: Template; hovering: boolean; plain?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    let off = false;
    setUrl(null);
    templateStill(template, plain).then(
      (u) => !off && setUrl(u),
      (err: unknown) => console.warn(`thumbnail of ${template.id} failed`, err),
    );
    return () => {
      off = true;
    };
  }, [template, plain]);

  useEffect(() => {
    if (!hovering) {
      setPlaying(false);
      return;
    }
    let cancelled = false;
    let stop = (): void => undefined;
    let scene: PreviewScene | null = null;
    // A short pause, so sweeping the pointer across the gallery doesn't start everything.
    const timer = setTimeout(() => {
      void buildScene(template, undefined, !plain).then((built) => {
        scene = built;
        const ctx = canvas.current?.getContext('2d');
        if (cancelled || !ctx) return releaseScene(built);
        stop = loopScene(built, (time) => drawScene(built, time, ctx));
        setPlaying(true);
      });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stop();
      if (scene) releaseScene(scene);
      setPlaying(false);
    };
  }, [hovering, template, plain]);

  const { width, height } = template.short.canvas;
  return (
    <div className="relative w-full overflow-hidden rounded-md bg-surface-3" style={{ aspectRatio: `${width} / ${height}` }}>
      {url ? (
        <img src={url} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
      ) : (
        <div className="absolute inset-0 animate-pulse bg-surface-3" />
      )}
      <canvas ref={canvas} className="absolute inset-0 size-full object-cover" style={{ opacity: playing ? 1 : 0 }} />
      {!playing && (
        <span className="pointer-events-none absolute right-1 bottom-1 grid size-5 place-items-center rounded-full bg-black/55 text-white">
          <Play size={10} fill="currentColor" />
        </span>
      )}
    </div>
  );
}

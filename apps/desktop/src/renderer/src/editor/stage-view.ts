import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

/**
 * Zooming and moving around the preview: the wheel zooms about the pointer, a drag with the middle button moves the
 * picture, and `reset` puts it back to fit. The picture is really drawn at the zoomed size (not scaled by the browser),
 * so the handles on it keep their size and positions stay exact.
 */

export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 8;
/** One notch of a mouse wheel (deltaY 100) changes the size by about 16 %. */
const WHEEL_SPEED = 0.0015;

export interface StageView {
  zoom: number;
  /** How far the picture's middle is from the stage's middle, in screen pixels. */
  x: number;
  y: number;
}

const FIT: StageView = { zoom: 1, x: 0, y: 0 };

export function useStageView(
  stageRef: RefObject<HTMLElement | null>,
  /** The picture's size when it fits the stage. */
  fit: { width: number; height: number },
  /** The view goes back to fit when this changes (another short or clip). */
  resetKey: string | null,
  /** How far under the stage's middle the fitted picture sits. */
  shift = 0,
) {
  const [view, setView] = useState<StageView>(FIT);
  const fitRef = useRef(fit);
  fitRef.current = fit;

  useEffect(() => setView(FIT), [resetKey]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (e: WheelEvent): void => {
      // Always taken over: the app itself must not scroll or zoom (a trackpad pinch arrives with Ctrl).
      e.preventDefault();
      const size = fitRef.current;
      if (!size.width || !size.height) return;
      const box = stage.getBoundingClientRect();
      const px = e.clientX - box.left - box.width / 2;
      const py = e.clientY - box.top - box.height / 2 - shift;
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      setView((v) => {
        let zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * Math.exp(-delta * WHEEL_SPEED)));
        // Stops at exactly "fit" on the way past it.
        if (Math.abs(zoom - 1) < 0.04) zoom = 1;
        const k = zoom / v.zoom;
        // The point under the pointer stays under it.
        return { zoom, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
      });
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [stageRef, shift]);

  /** Middle button drag; goes on the stage's capture phase, ahead of the handles on the picture. */
  const startPan = useCallback((e: ReactPointerEvent<HTMLElement>): void => {
    if (e.button !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    const stage = e.currentTarget;
    stage.setPointerCapture(e.pointerId);
    let last = { x: e.clientX, y: e.clientY };
    const move = (ev: PointerEvent): void => {
      const dx = ev.clientX - last.x;
      const dy = ev.clientY - last.y;
      last = { x: ev.clientX, y: ev.clientY };
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    };
    const up = (): void => {
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', up);
      stage.removeEventListener('pointercancel', up);
    };
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
  }, []);

  const reset = useCallback(() => setView(FIT), []);
  const moved = view.zoom !== 1 || view.x !== 0 || view.y !== 0;
  return { view, moved, startPan, reset };
}

import { MediaPool } from '@clipper/playback';
import * as core from '@clipper/core';
import { encodeWav, mixAudio, renderStill } from '../engine/short-exporter';
import { exportResolver } from '../engine/source-short';
import * as content from '../state/content';
import * as editor from '../state/editor';
import * as exports from '../state/exports';
import * as layoutEdit from '../state/layout-edit';
import * as masks from '../state/masks';
import * as music from '../state/music';
import * as playback from '../state/playback';
import * as presetTheme from '../state/preset-theme';
import * as profiles from '../state/profiles';
import * as templates from '../state/templates';
import { useApp } from '../store';
import { renderGoldenFrames } from './golden';

/**
 * Handles for the development capture run (main's dev-capture.ts): it reads editor state and
 * drives steps that need exact values (In/Out points, playhead). Exposed only when main says the
 * app was started for a capture run, never in the installed app.
 */
export function exposeTestHooks(): void {
  const findShort = (id: string) => {
    const short = editor.useEditor.getState().doc?.project.shorts.find((s) => s.id === id);
    if (!short) throw new Error(`No short ${id}`);
    return short;
  };
  (window as unknown as { __clipperTest: unknown }).__clipperTest = {
    core,
    content,
    editor,
    exports,
    layoutEdit,
    masks,
    music,
    playback,
    presetTheme,
    profiles,
    templates,
    app: useApp,
    state: () => editor.useEditor.getState(),
    /** Peak level (0..1) of the offline mix in 2 ms windows over its first `ms` milliseconds. */
    async mixStartPeaks(shortId: string, ms = 40): Promise<number[]> {
      const short = findShort(shortId);
      const pool = new MediaPool();
      try {
        const mix = await mixAudio(short, exportResolver(editor.useEditor.getState().media), pool, core.shortDuration(short) / 1e6);
        if (!mix) return [];
        const data = mix.getChannelData(0);
        const per = Math.round(mix.sampleRate * 0.002);
        const out: number[] = [];
        for (let w = 0; w < ms / 2; w++) {
          let m = 0;
          for (let i = w * per; i < (w + 1) * per && i < data.length; i++) m = Math.max(m, Math.abs(data[i]!));
          out.push(Math.round(m * 100) / 100);
        }
        return out;
      } finally {
        pool.dispose();
      }
    },
    /** One frame rendered the way exports render it, as a base64 PNG (to look at). */
    async stillPng(shortId: string, timeMicros: number, width = 540, height = 960): Promise<string> {
      const png = await renderStill(findShort(shortId), exportResolver(editor.useEditor.getState().media), { width, height }, timeMicros);
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(new Blob([png]));
      });
    },
    /** Mean RGB (0..255) of one 180×320 frame rendered the way exports render it; `plain` strips every effect first. */
    async stillMean(shortId: string, timeMicros: number, plain = false): Promise<number[]> {
      let short = findShort(shortId);
      if (plain)
        short = {
          ...short,
          tracks: short.tracks.map((t) => ({ ...t, items: t.items.map((i) => ('effects' in i ? { ...i, effects: [] } : i)) })),
        };
      const png = await renderStill(short, exportResolver(editor.useEditor.getState().media), { width: 180, height: 320 }, timeMicros);
      const bmp = await createImageBitmap(new Blob([png]));
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const g = canvas.getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
      const sum = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) sum[c]! += d[i + c]!;
      return sum.map((v) => Math.round((v / (d.length / 4)) * 10) / 10);
    },
    /** Magenta pixels (the test logo) in one 180×320 frame rendered the way exports render it: count and bounding box (0..1). */
    async stillMagenta(shortId: string, timeMicros: number): Promise<{ count: number; box: number[] | null }> {
      const short = findShort(shortId);
      const png = await renderStill(short, exportResolver(editor.useEditor.getState().media), { width: 180, height: 320 }, timeMicros);
      const bmp = await createImageBitmap(new Blob([png]));
      const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
      let count = 0;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -1;
      let y1 = -1;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i]! > 180 && d[i + 2]! > 180 && d[i + 1]! < 110) {
          const p = i / 4;
          const x = p % bmp.width;
          const y = Math.floor(p / bmp.width);
          count++;
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
      }
      return { count, box: count ? [x0 / bmp.width, y0 / bmp.height, (x1 + 1) / bmp.width, (y1 + 1) / bmp.height] : null };
    },
    /**
     * How colourful each cell of a cols × rows grid is in one 180×320 frame rendered the way exports
     * render it (mean of max(r,g,b) − min(r,g,b)). A desaturating effect limited to a mask reads low
     * inside it and high elsewhere: it shows where the mask is, whatever the footage.
     */
    async stillChromaGrid(shortId: string, timeMicros: number, cols = 6, rows = 8): Promise<number[]> {
      const short = findShort(shortId);
      const png = await renderStill(short, exportResolver(editor.useEditor.getState().media), { width: 180, height: 320 }, timeMicros);
      const bmp = await createImageBitmap(new Blob([png]));
      const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
      const out: number[] = [];
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const x0 = Math.floor((c * bmp.width) / cols);
          const x1 = Math.floor(((c + 1) * bmp.width) / cols);
          const y0 = Math.floor((r * bmp.height) / rows);
          const y1 = Math.floor(((r + 1) * bmp.height) / rows);
          let sum = 0;
          let n = 0;
          for (let y = y0; y < y1; y++)
            for (let x = x0; x < x1; x++) {
              const i = (y * bmp.width + x) * 4;
              sum += Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!);
              n++;
            }
          out.push(Math.round((sum / Math.max(1, n)) * 10) / 10);
        }
      return out;
    },
    /** A solid magenta PNG (base64), for a test logo. */
    async magentaLogoPng(size = 128): Promise<string> {
      const c = new OffscreenCanvas(size, size);
      const g = c.getContext('2d')!;
      g.fillStyle = '#ff00ff';
      g.fillRect(0, 0, size, size);
      const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    },
    encodeWav,
    renderGoldenFrames,
  };
}

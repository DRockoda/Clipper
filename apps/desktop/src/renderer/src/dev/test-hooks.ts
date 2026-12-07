import { MediaPool } from '@clipper/playback';
import * as core from '@clipper/core';
import { encodeWav, mixAudio, renderStill } from '../engine/short-exporter';
import { exportResolver } from '../engine/source-short';
import * as content from '../state/content';
import * as editor from '../state/editor';
import * as exports from '../state/exports';
import * as layoutEdit from '../state/layout-edit';
import * as playback from '../state/playback';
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
    playback,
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
    encodeWav,
    renderGoldenFrames,
  };
}

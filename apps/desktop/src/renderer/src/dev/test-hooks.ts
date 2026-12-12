import { buildAudioFx, MediaPool } from '@clipper/playback';
import { voice } from '../editor/previews/sound';
import * as core from '@clipper/core';
import { encodeWav, mixAudio, renderStill } from '../engine/short-exporter';
import { exportResolver } from '../engine/source-short';
import * as content from '../state/content';
import * as accessibility from '../state/accessibility';
import * as editor from '../state/editor';
import * as guides from '../state/guides';
import * as i18n from '../state/i18n';
import * as rowHeights from '../editor/timeline/row-heights';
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
    accessibility,
    i18n,
    guides,
    rowHeights,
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
    /**
     * How much each sound effect, sound filter and sound transition changes the real export mix: the difference from the plain
     * mix, as a share of the plain mix's level.
     */
    async soundChanges(shortId: string): Promise<Record<string, number>> {
      const short = findShort(shortId);
      const pool = new MediaPool();
      const seconds = core.shortDuration(short) / 1e6;
      const resolve = exportResolver(editor.useEditor.getState().media);
      const render = async (s: typeof short): Promise<Float32Array> =>
        (await mixAudio(s, resolve, pool, seconds))?.getChannelData(0) ?? new Float32Array(1);
      const rms = (a: Float32Array, b?: Float32Array): number => {
        let sum = 0;
        for (let i = 0; i < a.length; i++) sum += (a[i]! - (b?.[i] ?? 0)) ** 2;
        return Math.sqrt(sum / a.length);
      };
      const withSound = (effects: ReturnType<typeof core.newEffect>[]): typeof short => ({
        ...short,
        tracks: short.tracks.map((t) => ({ ...t, items: t.items.map((i) => (i.type === 'audio' ? { ...i, effects } : i)) })),
      });
      try {
        const dry = await render(withSound([]));
        const level = rms(dry) || 1;
        const out: Record<string, number> = {};
        const change = async (name: string, s: typeof short, from: Float32Array): Promise<void> => {
          const mix = await render(s);
          out[name] = mix.some((v) => !Number.isFinite(v)) ? -1 : Math.round((rms(mix, from) / level) * 100) / 100;
        };
        // Clean-up runs in FFmpeg, not in this mix, and widening does nothing to a mono clip. A flat equaliser is given a setting.
        for (const d of core
          .listEffects()
          .filter((x) => x.kind === 'audio' && !x.cleanup && x.type !== 'audio-filter' && x.type !== 'stereo-width'))
          await change(d.type, withSound([core.newEffect(d.type, d.type === 'equaliser' ? { low: 9, high: -9 } : {})]), dry);
        for (const [preset] of core.AUDIO_FILTERS) await change(preset, withSound([core.newEffect('audio-filter', { preset })]), dry);
        // Two pieces of the sound meeting at the middle, then each transition on that cut against the plain cut.
        const base = withSound([]);
        const index = base.tracks.findIndex((t) => t.kind === 'audio' && t.items.length);
        const item = base.tracks[index]!.items[0]!;
        if (item.type !== 'audio') return out;
        const half = Math.floor(item.duration / 2);
        const cutShort = {
          ...base,
          tracks: base.tracks.map((t, i) =>
            i === index
              ? {
                  ...t,
                  transitions: [],
                  items: [
                    { ...item, duration: half, linkGroupId: undefined },
                    {
                      ...item,
                      id: 'second-half',
                      start: half,
                      duration: item.duration - half,
                      sourceIn: item.sourceIn + half + 2_300_000,
                      linkGroupId: undefined,
                    },
                  ],
                }
              : t,
          ),
        };
        const plain = await render(cutShort);
        const cut = core.nearestCut(cutShort, index, half, 2_000_000)!;
        for (const d of core.listTransitions('audio'))
          await change(d.type, core.addTransition(cutShort, cut, d.type, 1_000_000, { params: {} }).short, plain);
        return out;
      } finally {
        pool.dispose();
      }
    },
    /** How loud each sound effect and filter leaves a speaking voice: its level over the plain voice's, and its peak. */
    async soundLoudness(): Promise<Record<string, [number, number]>> {
      const render = async (effects: Parameters<typeof buildAudioFx>[1]): Promise<[number, number]> => {
        const ctx = new OfflineAudioContext(2, 44_100 * 3, 44_100);
        const fx = buildAudioFx(ctx, effects);
        fx?.output.connect(ctx.destination);
        const source = ctx.createBufferSource();
        source.buffer = voice(ctx, 2.4, 150);
        source.connect(fx?.input ?? ctx.destination);
        source.start();
        const out = await ctx.startRendering();
        let sum = 0;
        let peak = 0;
        for (let c = 0; c < 2; c++)
          for (const v of out.getChannelData(c)) {
            sum += v * v;
            peak = Math.max(peak, Math.abs(v));
          }
        return [Math.sqrt(sum), peak];
      };
      const [dry] = await render([]);
      const all = [
        ...core
          .listEffects()
          .filter((d) => d.kind === 'audio' && d.type !== 'audio-filter')
          .map((d) => [d.type, core.newEffect(d.type)] as const),
        ...core.AUDIO_FILTERS.map(([preset]) => [preset as string, core.newEffect('audio-filter', { preset })] as const),
      ];
      const out: Record<string, [number, number]> = {};
      for (const [name, effect] of all) {
        const [level, peak] = await render([effect]);
        out[name] = [Math.round((level / dry) * 100) / 100, Math.round(peak * 100) / 100];
      }
      return out;
    },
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

import { MediaPool } from '@clipper/playback';
import * as core from '@clipper/core';
import { encodeWav, mixAudio } from '../engine/short-exporter';
import { exportResolver } from '../engine/source-short';
import * as editor from '../state/editor';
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
    editor,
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
    encodeWav,
    renderGoldenFrames,
  };
}

import { runProcess } from '@clipper/media';
import { app, nativeImage, type BrowserWindow } from 'electron';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { beepOnsets, flashTimes, frameMeans, meanAbsDiff, pairSync, type SyncReport } from './av-sync';
import { devDialogs } from './dev-dialogs';
import { log } from './logging';
import type { MediaRegistry } from './media-registry';
import { ffmpegPath, ffprobePath } from './paths';

/**
 * Development-only end-to-end run. With CLIPPER_CAPTURE=<dir> an unpackaged build walks the main
 * flow through the real UI (welcome → new project → import → source In/Out → create short → play
 * → export), takes screenshots in both themes and writes capture-report.json, then quits.
 *
 * - CLIPPER_CAPTURE_MEDIA=a.mp4,b.mp4: media to import (the first video becomes a short).
 * - CLIPPER_CAPTURE_SYNC=podcast_1h_sync.mp4: the 1-hour sync fixture. Three 30–60 s shorts are
 *   cut from its start, middle and end, the preview's A/V sync is measured while playing near
 *   the end, and each export's flashes and beeps are checked against each other.
 *
 * Never active in the installed app.
 */
export function captureRequest(): { dir: string; media: string[]; sync: string | null } | null {
  const dir = process.env['CLIPPER_CAPTURE'];
  if (!dir || app.isPackaged) return null;
  const media = (process.env['CLIPPER_CAPTURE_MEDIA'] ?? '')
    .split(',')
    .filter(Boolean)
    .map((p) => resolve(p));
  const sync = process.env['CLIPPER_CAPTURE_SYNC'];
  return { dir: resolve(dir), media, sync: sync ? resolve(sync) : null };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const T = 'window.__clipperTest';

interface ExportCheck {
  short: string;
  file: string;
  durationSec: number | null;
  streams: string[];
  elapsedText: string;
  sync?: SyncReport;
}

export async function runCapture(
  win: BrowserWindow,
  _registry: MediaRegistry,
  request: { dir: string; media: string[]; sync: string | null },
): Promise<void> {
  const wc = win.webContents;
  const report: Record<string, unknown> = { startedAt: new Date().toISOString() };
  const exec = <R = unknown>(code: string): Promise<R> => wc.executeJavaScript(code, true) as Promise<R>;
  const shot = async (name: string): Promise<void> => {
    const image = await wc.capturePage();
    await writeFile(join(request.dir, `${name}.png`), image.toPNG());
    log.info(`capture: ${name}.png`);
  };
  const waitFor = async (what: string, code: string, timeoutMs: number): Promise<void> => {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (await exec<boolean>(`(() => { try { return !!(${code}); } catch { return false; } })()`)) return;
      await sleep(250);
    }
    throw new Error(`Timed out waiting for ${what}`);
  };
  /** Clicks the first button (optionally inside `scope`) whose text or label contains `text`. */
  const clickButton = async (text: string, scope = 'document'): Promise<void> => {
    const found = await exec<boolean>(`(() => {
      const root = ${scope === 'document' ? 'document' : `document.querySelector(${JSON.stringify(scope)})`};
      const b = root && [...root.querySelectorAll('button')].find((el) => !el.disabled && ((el.textContent ?? '').includes(${JSON.stringify(text)}) || (el.getAttribute('aria-label') ?? '').includes(${JSON.stringify(text)})));
      if (b) b.click();
      return !!b;
    })()`);
    if (!found) throw new Error(`No enabled button "${text}" in ${scope}`);
  };
  const mediaReady = (count: number): string =>
    `(() => { const s = ${T}.state(); const m = Object.values(s.media); return s.pending.length === 0 && m.length >= ${count} && m.every((x) => x.status !== 'importing'); })()`;

  const importViaButton = async (paths: string[], expectTotal: number): Promise<void> => {
    devDialogs.nextPick = paths;
    await clickButton('Import media');
    await waitFor('media import', mediaReady(expectTotal), 180_000);
  };

  /** Exports the active short through the dialog; returns what the dialog reported. */
  const exportActive = async (label: string): Promise<{ file: string; elapsedText: string }> => {
    devDialogs.exportDir = request.dir;
    await clickButton('Export', 'header');
    await waitFor('export dialog', `document.querySelector('[role=dialog]')`, 5000);
    if (label) await shot(label);
    await clickButton('Export', '[role=dialog] .justify-end');
    await waitFor('export result', `/Exported in|Export failed/.test(document.querySelector('[role=dialog]')?.textContent ?? '')`, 600_000);
    const text = await exec<string>(`document.querySelector('[role=dialog]')?.textContent ?? ''`);
    if (text.includes('Export failed')) throw new Error(`Export failed: ${text}`);
    const file = await exec<string>(`document.querySelector('[role=dialog] p[title]')?.getAttribute('title') ?? ''`);
    const elapsedText = /Exported in [\d.]+ s/.exec(text)?.[0] ?? '';
    return { file, elapsedText };
  };
  const closeDialog = (): Promise<void> => clickButton('Close', '[role=dialog]');

  try {
    await mkdir(request.dir, { recursive: true });
    if (wc.isLoading()) await new Promise<void>((r) => wc.once('did-finish-load', () => r()));
    await sleep(800);
    // Start from the dark theme.
    await exec(`localStorage.setItem('clipper.theme', 'dark')`);
    wc.reload();
    await new Promise<void>((r) => wc.once('did-finish-load', () => r()));
    await waitFor('test hooks', `${T}`, 10_000);
    await sleep(600);
    await shot('01-welcome-dark');

    await clickButton('New project');
    await waitFor('editor', `${T}.state().doc`, 5000);
    await sleep(800);
    await shot('02-editor-empty-dark');

    const exports: ExportCheck[] = [];

    if (request.media.length) {
      await importViaButton(request.media, request.media.length);
      await sleep(1500);
      await shot('03-media-dark');
      const media = await exec<Array<{ id: string; status: string; name: string; hasVideo: boolean }>>(
        `${T}.state().doc.project.media.map((a) => ({ id: a.id, status: ${T}.state().media[a.id]?.status ?? 'missing', name: a.name, hasVideo: a.hasVideo }))`,
      );
      report['media'] = media;
      const video = media.find((m) => m.hasVideo && m.status === 'ready');
      if (video) {
        await exec(`${T}.editor.selectMedia(${JSON.stringify(video.id)})`);
        await sleep(1500);
        await shot('04-source-dark');
        // In at 1 s, Out at 7 s, then "Create short".
        await exec(`${T}.playback.seek(1e6); ${T}.editor.setSourceRange(${JSON.stringify(video.id)}, { in: 1e6, out: 7e6 })`);
        await sleep(500);
        await clickButton('Create short');
        await waitFor('timeline', `${T}.state().mode === 'timeline'`, 5000);
        await sleep(1500);
        await shot('05-timeline-dark');
        await exec(`${T}.playback.togglePlay()`);
        await sleep(2500);
        await shot('06-playing-dark');
        await exec(`${T}.playback.pause()`);

        // Golden frame: the paused preview at 2.5 s against the exported frame at 2.5 s.
        await exec(`${T}.editor.select([]); ${T}.playback.seek(2.5e6)`);
        await sleep(1500);
        const rect = await exec<{ x: number; y: number; width: number; height: number }>(
          `(() => { const r = document.querySelector('canvas[data-preview]').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; })()`,
        );
        const preview = await wc.capturePage(rect);
        await writeFile(join(request.dir, 'golden-preview.png'), preview.toPNG());

        const out = await exportActive('07-export-dialog-dark');
        await shot('08-exported-dark');
        await closeDialog();
        const check = await probeExport(out.file);
        exports.push({ short: 'first', ...out, ...check });
        report['golden'] = await goldenCompare(out.file, join(request.dir, 'golden-preview.png'), 2.5, request.dir);

        // The clip's sound is continuous at its in-point, so the mix and the export must both have
        // sound from their first milliseconds.
        const shortId = await exec<string>(`${T}.state().activeShortId`);
        report['audioStart'] = {
          mix: await exec<number[]>(`${T}.mixStartPeaks(${JSON.stringify(shortId)})`),
          export: await startPeaks(out.file),
        };

        // A jump cut: 1–4 s then 20–23 s of the same file, cut at 3 s. The sound is continuous on both
        // sides, so the export may only dip for the short edge fades at the cut, not drop out.
        const v = JSON.stringify(video.id);
        await exec(`${T}.editor.selectMedia(${v}); ${T}.editor.setSourceRange(${v}, { in: 1e6, out: 4e6 })`);
        await sleep(300);
        await exec(`${T}.editor.createShortFromSource(${v})`);
        await sleep(300);
        await exec(`${T}.editor.selectMedia(${v}); ${T}.editor.setSourceRange(${v}, { in: 20e6, out: 23e6 })`);
        await sleep(300);
        await exec(`${T}.editor.addSourceToShort(${v}, 3e6); ${T}.editor.setMode('timeline')`);
        await sleep(1200);
        await shot('08b-jump-cut-dark');
        const cut = await exportActive('');
        await closeDialog();
        exports.push({ short: 'cut', ...cut, ...(await probeExport(cut.file)) });
        report['cutGapMs'] = await silentRunAround(cut.file, 3);
      }
    }

    if (request.sync) {
      const before = await exec<number>(`Object.keys(${T}.state().media).length`);
      await importViaButton([request.sync], before + 1);
      const id = await exec<string>(
        `${T}.state().doc.project.media.find((a) => a.name === ${JSON.stringify(baseName(request.sync))})?.id ?? ''`,
      );
      if (!id) throw new Error('Sync fixture did not import');
      const ranges: Array<[string, number, number]> = [
        ['start', 10, 45],
        ['middle', 1800, 1840],
        ['end', 3540, 3595],
      ];
      const shortIds: string[] = [];
      for (const [, from, to] of ranges) {
        await exec(
          `${T}.editor.selectMedia(${JSON.stringify(id)}); ${T}.editor.setSourceRange(${JSON.stringify(id)}, { in: ${from * 1e6}, out: ${to * 1e6} })`,
        );
        await sleep(300);
        await exec(`${T}.editor.createShortFromSource(${JSON.stringify(id)})`);
        await sleep(300);
        shortIds.push(await exec<string>(`${T}.state().activeShortId`));
      }
      await sleep(1000);
      await shot('09-three-shorts-dark');

      // Preview A/V sync: play 6 s at the start and near the end of the hour.
      const previewSync: Record<string, unknown> = {};
      for (const [i, which] of [
        [0, 'start'],
        [2, 'end'],
      ] as const) {
        await exec(`${T}.editor.setActiveShort(${JSON.stringify(shortIds[i])}); ${T}.editor.setMode('timeline')`);
        await sleep(800);
        await exec(`${T}.playback.seek(0)`);
        await sleep(1200);
        await exec(`${T}.playback.getPlayer().resetSyncStats(); ${T}.playback.togglePlay()`);
        await sleep(6000);
        previewSync[which] = await exec(`${T}.playback.getPlayer().syncStats()`);
        await exec(`${T}.playback.pause()`);
      }
      report['previewSync'] = previewSync;

      for (const [i, [which, from, to]] of ranges.entries()) {
        await exec(`${T}.editor.setActiveShort(${JSON.stringify(shortIds[i])})`);
        await sleep(300);
        const out = await exportActive(i === 0 ? '10-export-long-dark' : '');
        await closeDialog();
        const check = await probeExport(out.file);
        exports.push({ short: `sync-${which} (${from}-${to} s)`, ...out, ...check, sync: await measureSync(out.file, 30) });
      }
    }
    report['exports'] = exports;

    await clickButton('Lab');
    await sleep(800);
    await shot('11-lab-dark');
    // Theme button cycles dark → light.
    await exec(`document.querySelector('[aria-label^="Dark theme"]')?.click()`);
    await sleep(500);
    await clickButton('Editor');
    await sleep(1200);
    await shot('12-editor-light');
    await exec(`${T}.editor.setMode('source')`);
    await sleep(800);
    await shot('13-source-light');
    // Leave the theme as it was.
    await exec(`localStorage.setItem('clipper.theme', 'dark')`);
    report['ok'] = true;
  } catch (err) {
    log.error('capture failed', err);
    report['ok'] = false;
    report['error'] = err instanceof Error ? err.message : String(err);
    await shot('99-failure').catch(() => undefined);
    process.exitCode = 1;
  } finally {
    report['finishedAt'] = new Date().toISOString();
    await writeFile(join(request.dir, 'capture-report.json'), JSON.stringify(report, null, 2)).catch(() => undefined);
    devDialogs.nextPick = null;
    devDialogs.exportDir = null;
    app.quit();
  }
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

async function probeExport(file: string): Promise<{ durationSec: number | null; streams: string[] }> {
  const res = await runProcess(
    ffprobePath(),
    ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height', '-of', 'json', file],
    {
      captureStdout: true,
    },
  );
  const json = JSON.parse(res.stdout.toString('utf8')) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>;
  };
  return {
    durationSec: json.format?.duration ? Number(json.format.duration) : null,
    streams: (json.streams ?? []).map((s) => `${s.codec_type}:${s.codec_name}${s.width ? ` ${s.width}x${s.height}` : ''}`),
  };
}

/** Peak level (0..1) in 2 ms windows over the first 40 ms of a file's audio. */
async function startPeaks(file: string): Promise<number[]> {
  const res = await runProcess(
    ffmpegPath(),
    ['-v', 'error', '-i', file, '-t', '0.04', '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'],
    {
      captureStdout: true,
    },
  );
  const pcm = new Int16Array(res.stdout.buffer, res.stdout.byteOffset, Math.floor(res.stdout.byteLength / 2));
  const out: number[] = [];
  for (let w = 0; w < 20; w++) {
    let m = 0;
    for (let i = w * 96; i < (w + 1) * 96 && i < pcm.length; i++) m = Math.max(m, Math.abs(pcm[i]!));
    out.push(Math.round((m / 32767) * 100) / 100);
  }
  return out;
}

/** Longest run (ms) of 1 ms windows below 20% of the usual level within ±50 ms of `atSec`. */
async function silentRunAround(file: string, atSec: number): Promise<number> {
  const res = await runProcess(
    ffmpegPath(),
    ['-v', 'error', '-i', file, '-ss', String(atSec - 0.05), '-t', '0.1', '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'],
    { captureStdout: true },
  );
  const pcm = new Int16Array(res.stdout.buffer, res.stdout.byteOffset, Math.floor(res.stdout.byteLength / 2));
  const peaks: number[] = [];
  for (let start = 0; start + 48 <= pcm.length; start += 48) {
    let m = 0;
    for (let i = start; i < start + 48; i++) m = Math.max(m, Math.abs(pcm[i]!));
    peaks.push(m);
  }
  const level = [...peaks].sort((a, b) => a - b)[Math.floor(peaks.length / 2)] ?? 0;
  let longest = 0;
  let run = 0;
  for (const p of peaks) {
    run = p < level * 0.2 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

/** Flashes vs beeps in an export of the sync fixture. */
async function measureSync(file: string, fps: number): Promise<SyncReport> {
  const video = await runProcess(ffmpegPath(), ['-v', 'error', '-i', file, '-vf', 'scale=8:8,format=gray', '-f', 'rawvideo', '-'], {
    captureStdout: true,
  });
  const audio = await runProcess(ffmpegPath(), ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], {
    captureStdout: true,
  });
  const pcm = new Int16Array(audio.stdout.buffer, audio.stdout.byteOffset, Math.floor(audio.stdout.byteLength / 2));
  return pairSync(flashTimes(frameMeans(new Uint8Array(video.stdout), 64), fps), beepOnsets(pcm, 48000));
}

/** Mean absolute difference between the preview screenshot and the exported frame, both scaled down. */
async function goldenCompare(file: string, previewPng: string, atSec: number, dir: string): Promise<{ meanAbsDiff: number; size: string }> {
  const framePng = join(dir, 'golden-export.png');
  await runProcess(ffmpegPath(), ['-v', 'error', '-y', '-ss', String(atSec), '-i', file, '-frames:v', '1', framePng]);
  const exported = nativeImage.createFromPath(framePng);
  const preview = nativeImage.createFromPath(previewPng);
  const { width, height } = exported.getSize();
  const w = 64;
  const h = Math.max(1, Math.round((w * height) / width));
  const a = exported.resize({ width: w, height: h, quality: 'best' }).toBitmap();
  const b = preview.resize({ width: w, height: h, quality: 'best' }).toBitmap();
  return { meanAbsDiff: Math.round(meanAbsDiff(new Uint8Array(a), new Uint8Array(b)) * 100) / 100, size: `${w}x${h}` };
}

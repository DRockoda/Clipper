import { measureLoudness, runProcess } from '@clipper/media';
import { app, nativeImage, type BrowserWindow } from 'electron';
import type { ExportJob } from '../shared/ipc';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { beepOnsets, flashTimes, frameMeans, meanAbsDiff, pairSync, type SyncReport } from './av-sync';
import { devDialogs } from './dev-dialogs';
import { log } from './logging';
import type { MediaRegistry } from './media-registry';
import { cacheDir, ffmpegPath, ffprobePath, localDataDir } from './paths';

/**
 * Development-only end-to-end run. With CLIPPER_CAPTURE=<dir> an unpackaged build walks the main
 * flow through the real UI (welcome → new project → import → source In/Out → create short → play
 * → export), takes screenshots in both themes and writes capture-report.json, then quits.
 *
 * - CLIPPER_CAPTURE_MEDIA=a.mp4,b.mp4: media to import (the first video becomes a short).
 * - CLIPPER_CAPTURE_SYNC=podcast_1h_sync.mp4: the 1-hour sync fixture. Three 30–60 s shorts are
 *   cut from its start, middle and end, the preview's A/V sync is measured while playing near
 *   the end, and each export's flashes and beeps are checked against each other.
 * - CLIPPER_GOLDEN_DIR=tests/golden: reference images for the golden frames (every effect,
 *   transition and text style). Missing references are created; CLIPPER_GOLDEN_UPDATE=1 rewrites
 *   them all. CLIPPER_CAPTURE_ONLY=golden stops after the golden frames.
 * - CLIPPER_CAPTURE_LINK=<url>: link import through the UI (network): rights notice and tools
 *   setup, look-up, a 20-second section at 720p, then the download lands in the project.
 *   CLIPPER_CAPTURE_ONLY=link runs only that.
 *
 * Never active in the installed app.
 */
export interface CaptureRequest {
  dir: string;
  media: string[];
  sync: string | null;
  goldenDir: string | null;
  updateGolden: boolean;
  goldenOnly: boolean;
  link: string | null;
  linkOnly: boolean;
  templatesOnly: boolean;
  masksOnly: boolean;
  musicOnly: boolean;
  framesOnly: boolean;
  importOnly: boolean;
  uiOnly: boolean;
}

export function captureRequest(): CaptureRequest | null {
  const dir = process.env['CLIPPER_CAPTURE'];
  if (!dir || app.isPackaged) return null;
  const media = (process.env['CLIPPER_CAPTURE_MEDIA'] ?? '')
    .split(',')
    .filter(Boolean)
    .map((p) => resolve(p));
  const sync = process.env['CLIPPER_CAPTURE_SYNC'];
  const golden = process.env['CLIPPER_GOLDEN_DIR'];
  const only = process.env['CLIPPER_CAPTURE_ONLY'];
  const linkOnly = only === 'link';
  return {
    dir: resolve(dir),
    media: linkOnly ? [] : media,
    sync: sync && !linkOnly ? resolve(sync) : null,
    goldenDir: golden ? resolve(golden) : null,
    updateGolden: process.env['CLIPPER_GOLDEN_UPDATE'] === '1',
    goldenOnly: only === 'golden',
    link: process.env['CLIPPER_CAPTURE_LINK'] || null,
    linkOnly,
    templatesOnly: only === 'templates',
    masksOnly: only === 'masks',
    musicOnly: only === 'music',
    framesOnly: only === 'frames',
    importOnly: only === 'import',
    uiOnly: only === 'ui',
  };
}

/** Mean RGB (0..255) of an image file at 180×320, the size the renderer-side check uses. */
function imageMean(path: string): number[] {
  const bmp = nativeImage.createFromPath(path).resize({ width: 180, height: 320, quality: 'good' }).toBitmap();
  const sum = [0, 0, 0];
  for (let i = 0; i < bmp.length; i += 4) {
    sum[0]! += bmp[i + 2]!;
    sum[1]! += bmp[i + 1]!;
    sum[2]! += bmp[i]!;
  }
  return sum.map((v) => Math.round((v / (bmp.length / 4)) * 10) / 10);
}

/** Same-size frames differing by more than this (mean, 0..255) fail. */
const MAX_GOLDEN_FRAME_DIFF = 1.5;

/** Renders the golden frames, compares them with the references and reports. */
async function goldenFrames(exec: <R>(code: string) => Promise<R>, request: CaptureRequest): Promise<Record<string, unknown>> {
  const frames = await exec<Array<{ name: string; png: string }>>(`${T}.renderGoldenFrames(144, 256)`);
  const outDir = join(request.dir, 'golden');
  await mkdir(outDir, { recursive: true });
  const created: string[] = [];
  const failed: Array<{ name: string; diff: number }> = [];
  let maxDiff = 0;
  for (const f of frames) {
    const png = Buffer.from(f.png, 'base64');
    await writeFile(join(outDir, `${f.name}.png`), png);
    if (!request.goldenDir) continue;
    const ref = join(request.goldenDir, `${f.name}.png`);
    if (request.updateGolden || !existsSync(ref)) {
      await mkdir(request.goldenDir, { recursive: true });
      await writeFile(ref, png);
      created.push(f.name);
      continue;
    }
    const a = nativeImage.createFromBuffer(png);
    const b = nativeImage.createFromBuffer(await readFile(ref));
    const sa = a.getSize();
    const sb = b.getSize();
    const diff = sa.width === sb.width && sa.height === sb.height ? meanAbsDiff(a.toBitmap(), b.toBitmap()) : 255;
    maxDiff = Math.max(maxDiff, diff);
    if (diff > MAX_GOLDEN_FRAME_DIFF) failed.push({ name: f.name, diff: Math.round(diff * 100) / 100 });
  }
  // Bigger copies for looking at by eye.
  const review = await exec<Array<{ name: string; png: string }>>(`${T}.renderGoldenFrames(360, 640)`);
  await mkdir(join(request.dir, 'golden-review'), { recursive: true });
  for (const f of review) await writeFile(join(request.dir, 'golden-review', `${f.name}.png`), Buffer.from(f.png, 'base64'));
  return { total: frames.length, created, failed, maxDiff: Math.round(maxDiff * 100) / 100, limit: MAX_GOLDEN_FRAME_DIFF };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const T = 'window.__clipperTest';

interface ExportCheck {
  short: string;
  file: string;
  durationSec: number | null;
  streams: string[];
  elapsedText: string;
  /** Integrated loudness of the exported sound, LUFS (null when silent). */
  loudness: number | null;
  sync?: SyncReport;
}

export async function runCapture(win: BrowserWindow, _registry: MediaRegistry, request: CaptureRequest): Promise<void> {
  const wc = win.webContents;
  const report: Record<string, unknown> = { startedAt: new Date().toISOString() };
  const exec = <R = unknown>(code: string): Promise<R> =>
    (wc.executeJavaScript(code, true) as Promise<R>).catch((error: unknown) => {
      // The renderer's own message is lost on the way here: say which script it was.
      throw new Error(`${String(error)} in: ${code.slice(0, 400)}`);
    });
  const shot = async (name: string): Promise<void> => {
    // Let React and the compositor finish painting what the last step changed.
    await exec(
      `Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise((r) => setTimeout(r, 600))])`,
    );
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
  const pickOption = async (label: string, value: string): Promise<void> => {
    const open = await exec<boolean>(`(() => {
      const el = document.querySelector('[data-select][aria-label=${JSON.stringify(label)}]');
      if (!el) return false;
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }));
      return true;
    })()`);
    if (!open) throw new Error(`No dropdown "${label}"`);
    await sleep(150);
    const found = await exec<boolean>(`(() => {
      const item = [...document.querySelectorAll('[role=menuitemradio]')].find((x) => x.getAttribute('data-value') === ${JSON.stringify(value)});
      if (!item) return false;
      item.click();
      return true;
    })()`);
    if (!found) throw new Error(`No option ${value} in dropdown "${label}"`);
    await sleep(150);
  };
  const mediaReady = (count: number): string =>
    `(() => { const s = ${T}.state(); const m = Object.values(s.media); return s.pending.length === 0 && m.length >= ${count} && m.every((x) => x.status !== 'importing'); })()`;

  const importViaButton = async (paths: string[], expectTotal: number): Promise<void> => {
    devDialogs.nextPick = paths;
    // The side panel remembers its tab between runs; the plus lives on My library.
    await exec(
      `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'My library' && b.getAttribute('aria-selected') !== 'true')?.click()`,
    );
    await sleep(200);
    await clickButton('Add media');
    await waitFor('add media popup', `document.querySelector('[role=dialog][aria-label="Add media"] [data-upload]')`, 5000);
    await exec(`document.querySelector('[role=dialog][aria-label="Add media"] [data-upload]').click()`);
    await waitFor('media import', mediaReady(expectTotal), 180_000);
  };

  const jobIds = (): Promise<string[]> => exec<string[]>(`window.clipper.exports.list().then((j) => j.map((x) => x.id))`);
  /** Waits until `count` jobs queued after `before` have all finished; throws on the first failure. */
  const waitForExports = async (before: string[], count: number, timeoutMs = 600_000): Promise<ExportJob[]> => {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const fresh = (await exec<ExportJob[]>(`window.clipper.exports.list()`)).filter((j) => !before.includes(j.id));
      const failed = fresh.find((j) => j.state === 'error' || j.state === 'cancelled');
      if (failed) throw new Error(`Export of ${failed.shortName} (${failed.format}) ${failed.state}: ${failed.error ?? ''}`);
      if (fresh.length >= count && fresh.every((j) => j.state === 'done')) return fresh;
      if (Date.now() > until) throw new Error('Timed out waiting for exports');
      await sleep(400);
    }
  };

  /** Exports the active short through the dialog and the queue. */
  const exportActive = async (label: string): Promise<{ file: string; elapsedText: string }> => {
    const before = await jobIds();
    await exec(`${T}.app.getState().openDialog('export')`);
    await waitFor('export dialog', `document.querySelector('[role=dialog][aria-label="Export"]')`, 5000);
    await sleep(300);
    if (label) await shot(label);
    await clickButton('Export', '[role=dialog] .justify-end');
    const [job] = await waitForExports(before, 1);
    return { file: job!.path, elapsedText: `Exported in ${((job!.elapsedMs ?? 0) / 1000).toFixed(1)} s` };
  };
  const closeDialog = async (): Promise<void> => {
    if (await exec<boolean>(`!!document.querySelector('[role=dialog]')`)) await clickButton('Close', '[role=dialog]');
  };

  /** A key press as the user would make it (on the focused element, bubbling to window). */
  const press = (init: { key: string; code: string; ctrlKey?: boolean; shiftKey?: boolean }): Promise<unknown> =>
    exec(
      `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { ...${JSON.stringify(init)}, bubbles: true, cancelable: true }))`,
    );

  /** Settings (opened with Ctrl+,), each section, diagnostics, then the ? shortcut sheet. */
  const settingsScreens = async (): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    const settingsOpen = `document.querySelector('[role=dialog][aria-label="Settings"]')`;
    await press({ key: ',', code: 'Comma', ctrlKey: true });
    await waitFor('settings dialog', settingsOpen, 5000);
    await sleep(300);
    await shot('14a-settings-general-light');
    out['sections'] = await exec<string[]>(
      `[...document.querySelectorAll('[aria-label="Settings sections"] button')].map((b) => b.textContent)`,
    );
    await clickButton('Performance', '[aria-label="Settings sections"]');
    await waitFor(
      'cache size',
      `!document.querySelector('[data-settings-section=performance]')?.textContent?.includes('Measuring')`,
      10_000,
    );
    await shot('14b-settings-performance-light');
    out['cacheText'] = await exec<string>(
      `document.querySelector('[data-settings-section=performance]')?.textContent?.match(/[\\d.]+ (KB|MB|GB) used/)?.[0] ?? null`,
    );
    out['memorySlider'] = await exec<boolean>(
      `!!document.querySelector('[data-settings-section=performance] [data-memory-value]') && !!document.querySelector('[data-settings-section=performance] [role=slider]')`,
    );
    await clickButton('Updates', '[aria-label="Settings sections"]');
    await sleep(300);
    await shot('14c-settings-updates-light');
    out['updatesText'] = await exec<string>(`document.querySelector('[data-settings-section=updates]')?.textContent ?? ''`);
    out['updatesButtons'] = await exec<number>(`document.querySelectorAll('[data-settings-section=updates] [data-check-updates]').length`);
    // One button looks at the app, the link tools and the presets together (nothing is installed in a test run, so all is current).
    await exec(`document.querySelector('[data-check-updates]')?.click()`);
    await waitFor(
      'the update check',
      `document.querySelector('[data-up-to-date]') || document.querySelector('[data-update-all]') || document.querySelector('[data-update-tools]')`,
      20000,
    ).catch(() => undefined);
    out['updatesChecked'] = await exec<string>(`document.querySelector('[data-settings-section=updates]')?.textContent ?? ''`);
    await shot('14c-settings-updates-checked-light');
    await clickButton('About', '[aria-label="Settings sections"]');
    await sleep(500);
    await shot('14d-settings-about-light');
    out['aboutText'] = await exec<string>(`document.querySelector('[data-settings-section=about]')?.textContent ?? ''`);
    const diagnostics = await exec<string>(`window.clipper.app.diagnostics()`);
    const home = app.getPath('home');
    const user = home.split(/[\\/]/).pop() ?? '';
    out['diagnostics'] = {
      lines: diagnostics.split('\n').length,
      first: diagnostics.split('\n')[0],
      // The user's folder or name must not leak (a short name like "a" would match anything, so skip those).
      leaksHome:
        diagnostics.toLowerCase().includes(home.toLowerCase()) ||
        (user.length > 3 && diagnostics.toLowerCase().includes(user.toLowerCase())),
    };
    await clickButton('Done', '[role=dialog]');
    await sleep(200);
    await press({ key: '?', code: 'Slash', shiftKey: true });
    await waitFor('shortcut sheet', `document.querySelector('[role=dialog][aria-label="Keyboard shortcuts"]')`, 5000);
    await sleep(300);
    await shot('15-shortcuts-light');
    out['shortcutGroups'] = await exec<number>(`document.querySelectorAll('[role=dialog][aria-label="Keyboard shortcuts"] h3').length`);
    await press({ key: 'Escape', code: 'Escape' });
    await sleep(200);
    out['closed'] = await exec<boolean>(`!document.querySelector('[role=dialog]')`);
    return out;
  };

  /** Batch export through the dialog: every short at once, with the Shorts preset. */
  const batchExport = async (): Promise<Record<string, unknown>> => {
    const before = await jobIds();
    await exec(`${T}.app.getState().openDialog('export')`);
    await waitFor('export dialog', `document.querySelector('[role=dialog][aria-label="Export"]')`, 5000);
    await clickButton('All', '[role=dialog]');
    await clickButton('Shorts', '[role=dialog] [aria-label="Platform preset"]');
    await sleep(400);
    await shot('09a-batch-export-dialog-dark');
    const count = await exec<number>(`document.querySelectorAll('[role=dialog] input[type=checkbox]:checked').length`);
    await clickButton('Export', '[role=dialog] .justify-end');
    await sleep(1500);
    await shot('09b-export-queue-dark');
    const jobs = await waitForExports(before, count);
    const files = [];
    for (const j of jobs) files.push({ short: j.shortName, file: j.path, ...(await probeExport(j.path)) });
    return { count, files };
  };

  /** Every other format through the queue, from one short: H.265 with a cover, MOV, VP9, AV1, GIF, sound only, and H.264 capped at 1 MB. */
  const formatMatrix = async (shortId: string): Promise<Record<string, unknown>> => {
    const cases: Array<Record<string, unknown>> = [
      { format: 'mp4-h265', cover: 'middle' },
      { format: 'mov-h264' },
      { format: 'webm-vp9' },
      { format: 'webm-av1', resolution: '720' },
      { format: 'gif' },
      { format: 'mp3' },
      { format: 'wav' },
      { format: 'm4a' },
      { format: 'mp4-h264', targetSizeMb: 1 },
    ];
    const before = await jobIds();
    const t0 = Date.now();
    for (const c of cases)
      await exec(
        `${T}.exports.exportShorts([${JSON.stringify(shortId)}], { ...${T}.core.DEFAULT_EXPORT_OPTIONS, ...${JSON.stringify(c)} })`,
      );
    // Later dialog exports start from the defaults again.
    await exec(`localStorage.removeItem('clipper.exportOptions')`);
    const jobs = await waitForExports(before, cases.length, 900_000);
    const results = [];
    for (const j of jobs) {
      results.push({
        format: j.format,
        target: j.format === 'mp4-h264' ? 1 : null,
        file: j.path,
        sizeBytes: j.sizeBytes,
        encoder: j.encoder,
        elapsedMs: j.elapsedMs,
        note: j.note,
        cover: j.coverPath ? nativeImage.createFromPath(j.coverPath).getSize() : null,
        ...(await probeExport(j.path)),
      });
    }
    return { totalMs: Date.now() - t0, results };
  };

  /**
   * Content packs: the built-in pack is loaded; a pack look looks the same in the preview window and
   * in the hidden export window (its cover image); the TikTok safe zones show; and, with a test
   * manifest, a pack downloads while a tampered and an off-site one are refused.
   */
  const contentPacks = async (): Promise<Record<string, unknown>> => {
    const C = `${T}.content.useContent.getState()`;
    const shortId = await exec<string>(`${T}.editor.activeShort().id`);
    const loaded = await exec<Record<string, unknown>>(
      `(() => { const s = ${C}; return { packs: s.info.map((p) => p.id + '@' + p.version + ':' + p.source), looks: s.library.looks.map((l) => l.id), textPresets: s.library.textPresets.map((p) => p.id), starters: s.library.effectPresets.map((p) => p.id), zones: s.library.safeZones.map((z) => z.id), filterOptions: ${T}.core.effectDef('filter').params[0].options.map((o) => o.value), problems: s.library.problems }; })()`,
    );
    const clipId = await exec<string>(`${T}.editor.activeShort().tracks.find((t) => t.kind === 'video').items[0].id`);
    await exec(
      `${T}.editor.applyEffectPresetTo(${C}.library.effectPresets.find((p) => p.id === 'starter-golden'), 0, ${JSON.stringify(clipId)})`,
    );
    // The old "All platforms" choice (plain shaded boxes) is gone: choosing it still shows a real app screen, never boxes.
    await exec(`${T}.playback.setSafeZoneId('all-vertical'); ${T}.playback.setSafeZones(true); ${T}.playback.seek(1.2e6)`);
    await sleep(500);
    const oldChoice = await exec<{ mock: boolean; boxes: number; options: string[] }>(
      `(() => { const z = document.querySelector('[data-safe-zone]'); return { mock: !!z?.getAttribute('data-safe-zone-mock'), boxes: z?.querySelectorAll('[class*="bg-black/40"]').length ?? 0, options: [] }; })()`,
    );
    // The safe-zone button opens a menu of apps; the old "All platforms" choice is not among them.
    await exec(
      `document.querySelector('[data-safe-zone-menu]')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))`,
    );
    await sleep(250);
    oldChoice.options = await exec<string[]>(
      `[...document.querySelectorAll('[data-safe-zone-app]')].map((o) => o.getAttribute('data-safe-zone-app'))`,
    );
    await shot('08e-safe-zone-menu');
    await exec(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(200);
    await exec(`${T}.playback.setSafeZoneId('tiktok')`);
    await exec(
      `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Properties' && b.getAttribute('aria-selected') !== 'true')?.click()`,
    );
    await sleep(900);
    await shot('08f-content-pack-dark');
    const zoneShown = await exec<string | null>(`document.querySelector('[data-safe-zone]')?.getAttribute('data-safe-zone') ?? null`);
    // Each platform's overlay is a stand-in of its screen (icons and sample words), not just shaded boxes.
    const safeMock: Record<string, { mock: boolean; icons: number; words: string }> = {};
    for (const zid of ['tiktok', 'reels', 'shorts']) {
      await exec(`${T}.playback.setSafeZoneId('${zid}')`);
      await sleep(400);
      safeMock[zid] = await exec(
        `(() => { const z = document.querySelector('[data-safe-zone]'); return { mock: z?.getAttribute('data-safe-zone-mock') === '${zid}', icons: z?.querySelectorAll('svg').length ?? 0, words: z?.textContent ?? '' }; })()`,
      );
      await shot(`08g-safe-zone-${zid}-dark`);
    }
    await exec(`${T}.playback.setSafeZones(false)`);
    const still = await exec<number[]>(`${T}.stillMean(${JSON.stringify(shortId)}, 1.2e6)`);
    const plain = await exec<number[]>(`${T}.stillMean(${JSON.stringify(shortId)}, 1.2e6, true)`);
    const before = await jobIds();
    await exec(
      `${T}.exports.exportShorts([${JSON.stringify(shortId)}], { ...${T}.core.DEFAULT_EXPORT_OPTIONS, resolution: '720', cover: 'playhead', normalizeLoudness: false })`,
    );
    await exec(`localStorage.removeItem('clipper.exportOptions')`);
    const [job] = await waitForExports(before, 1);
    const cover = job?.coverPath ? imageMean(job.coverPath) : null;
    await exec(`${T}.editor.undo()`);
    let download: unknown = null;
    if (process.env['CLIPPER_CONTENT_MANIFEST'])
      download = await exec(
        `${T}.content.checkContentNow().then((s) => { const lib = ${C}.library; return { state: s.state, message: s.message, packs: s.info.map((p) => p.id + '@' + p.version + ':' + p.source), look: lib.looks.some((l) => l.id === 'e2e-look'), text: lib.textPresets.some((p) => p.id === 'e2e-title'), filter: ${T}.core.effectDef('filter').params[0].options.some((o) => o.value === 'e2e-look') }; })`,
      );
    return { ...loaded, oldChoice, zoneShown, safeMock, still, plain, cover, download };
  };

  /** Drags the centre of an element by (dx, dy) with real mouse events. */
  const dragElement = async (selector: string, dx: number, dy: number, keys: Array<'shift' | 'alt' | 'control'> = []): Promise<void> => {
    const r = await exec<{ x: number; y: number; width: number; height: number }>(
      `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
    );
    const x = Math.round(r.x + r.width / 2);
    const y = Math.round(r.y + r.height / 2);
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1, modifiers: keys });
    for (let i = 1; i <= 6; i++) {
      wc.sendInputEvent({
        type: 'mouseMove',
        x: x + Math.round((dx * i) / 6),
        y: y + Math.round((dy * i) / 6),
        modifiers: ['leftbuttondown', ...keys],
      });
      await sleep(40);
    }
    wc.sendInputEvent({ type: 'mouseUp', x: x + dx, y: y + dy, button: 'left', clickCount: 1, modifiers: keys });
    await sleep(250);
  };

  /**
   * The v0.4 exit check: a two-person podcast (red speaker left, blue speaker right in one frame)
   * becomes a vertical short that stacks them, then switches to the blue speaker alone half way
   * through. Done through Properties and the preview's handles, then exported; the exported
   * frames must show red over blue before the switch and blue only after it.
   */
  const podcastLayout = async (mediaId: string): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    const id = JSON.stringify(mediaId);
    const layoutOf = (clip: string): Promise<Record<string, unknown> | null> =>
      exec(
        `(() => { const s = ${T}.editor.activeShort(); const it = s.tracks.flatMap((t) => t.items).find((i) => i.id === ${JSON.stringify(clip)}); return it?.layout ?? null; })()`,
      );
    const clipIds = (): Promise<string[]> =>
      exec<string[]>(`${T}.editor.activeShort().tracks.find((t) => t.kind === 'video').items.map((i) => i.id)`);
    const inspector = (): Promise<unknown> =>
      exec(
        `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Properties' && b.getAttribute('aria-selected') !== 'true')?.click()`,
      );
    // A layout is picked in the library: the Layouts tab, its Layouts half, one tile.
    const pickMode = async (tile: string): Promise<void> => {
      await exec(
        `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Layouts' && b.getAttribute('aria-selected') !== 'true')?.click()`,
      );
      await sleep(300);
      await exec(`${T}.layoutEdit.showLibraryHalf('layouts')`);
      await sleep(300);
      await exec(`document.querySelector('[data-layout-tile=${JSON.stringify(tile)}]').click()`);
    };
    const editing = (): Promise<string | null> => exec<string | null>(`${T}.layoutEdit.useLayoutEdit.getState().sourceItemId`);

    await exec(`${T}.editor.selectMedia(${id}); ${T}.editor.setSourceRange(${id}, { in: 0, out: 10e6 })`);
    await sleep(300);
    await exec(`${T}.editor.createShortFromSource(${id})`);
    await waitFor('timeline', `${T}.state().mode === 'timeline'`, 5000);
    await sleep(1200);
    const [first] = await clipIds();
    const firstId = JSON.stringify(first);
    await exec(`${T}.editor.select([${firstId}], { linked: false }); ${T}.playback.seek(1e6)`);
    await inspector();
    await sleep(800);
    await shot('16a-layout-inspector-dark');

    // Stack the two speakers: the preview switches to the source frame to draw them.
    await pickMode('stack');
    await sleep(900);
    const stacked = await layoutOf(first!);
    out['mode'] = stacked?.['mode'] ?? null;
    out['regions'] = Array.isArray(stacked?.['regions']) ? stacked['regions'].length : 0;
    out['editingSource'] = (await editing()) === first;
    out['sourceRects'] = await exec<number>(`document.querySelectorAll('[data-src-rect]').length`);
    await shot('16b-layout-source-dark');

    // Drag the top speaker's rectangle with the mouse: its source rectangle must move.
    const before = (stacked?.['regions'] as Array<{ src: { x: number; y: number } }>)[0]!.src;
    await dragElement('[data-src-rect="r1"]', 0, 14);
    const dragged = ((await layoutOf(first!))?.['regions'] as Array<{ src: { x: number; y: number } }>)[0]!.src;
    out['srcDragMoved'] = Math.abs(dragged.y - before.y) > 0.01;

    // Back to the canvas; drag the divider to give the top speaker more room.
    // (A click elsewhere no longer ends drawing: only "Done drawing" does.)
    await exec(
      `document.querySelector('[data-source-rects]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))`,
    );
    await sleep(400);
    out['clickAwayKeptDrawing'] = (await editing()) !== null;
    await clickButton('Done drawing');
    await sleep(600);
    out['doneClosedSource'] = (await editing()) === null;
    out['windows'] = await exec<number>(`document.querySelectorAll('[data-window]').length`);
    const splitBefore = ((await layoutOf(first!))?.['params'] as { split: number }).split;
    await dragElement('[data-layout-divider]', 0, 24);
    out['splitMoved'] = ((await layoutOf(first!))?.['params'] as { split: number }).split > splitBefore + 0.02;
    await shot('16c-layout-canvas-dark');
    // The split back to an even one for the pixel check below.
    await exec(
      `${T}.editor.commitShort('Split', (s) => ${T}.core.updateItem(s, ${firstId}, (it) => ${T}.core.setLayoutParams(it, { split: 0.5 }, s.canvas, { width: 1920, height: 1080 })))`,
    );

    // Half way through: split the clip and make the second part one speaker.
    await exec(`${T}.playback.seek(5e6)`);
    await sleep(300);
    await exec(`document.querySelector('[aria-label="Split at playhead (Ctrl+K)"]').click()`);
    await sleep(500);
    const ids = await clipIds();
    out['parts'] = ids.length;
    const second = ids[1]!;
    out['selectedSecond'] = await exec<boolean>(`${T}.state().selection.includes(${JSON.stringify(second)})`);
    // One speaker for the second part (an older layout, no tile for it): set on the clip directly.
    await exec(
      `${T}.editor.commitShort('One speaker', (s) => ${T}.core.updateItem(s, ${JSON.stringify(second)}, (it) => ${T}.core.setLayoutMode(it, 'single', s.canvas, { width: 1920, height: 1080 })))`,
    );
    // The preview shows the whole picture to place the frame on, as it does after picking a layout.
    await exec(`${T}.layoutEdit.editSourceRects(${JSON.stringify(second)}, 'r1')`);
    await sleep(600);
    // Put the rectangle over the blue speaker (right half of the frame).
    await exec(
      `${T}.editor.commitShort('Pick speaker', (s) => ${T}.core.updateItem(s, ${JSON.stringify(second)}, (it) => { let n = it; for (const [k, v] of Object.entries({ x: 0.6, y: 0, width: 0.316, height: 1 })) n = ${T}.core.setPropertyValue(n, ${T}.core.regionPath('r1', 'src', k), 0, v); return n; }))`,
    );
    await shot('16d-layout-single-source-dark');
    await exec(
      `document.querySelector('[data-source-rects]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))`,
    );
    await exec(`${T}.playback.seek(7e6)`);
    await sleep(900);
    await shot('16e-layout-single-dark');
    await exec(`${T}.playback.seek(2e6)`);
    await sleep(900);
    await shot('16f-layout-stacked-dark');
    out['modes'] = [(await layoutOf(first!))?.['mode'], (await layoutOf(second))?.['mode']];

    // Export and read the pixels back: red over blue before the switch, blue alone after it.
    const exported = await exportActive('');
    await closeDialog();
    out['file'] = exported.file;
    out['pixelsBefore'] = await exportPixels(exported.file, 2);
    out['pixelsAfter'] = await exportPixels(exported.file, 7.5);
    return out;
  };

  /** Types into a React-controlled input (and commits it, for fields that save on blur). */
  const typeInto = (selector: string, value: string): Promise<unknown> =>
    exec(`(() => {
      const i = document.querySelector(${JSON.stringify(selector)});
      if (!i) throw new Error('No input ' + ${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(value)});
      i.dispatchEvent(new Event('input', { bubbles: true }));
      i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    })()`);

  /** Paste a link, look it up, pick 720p and 1:00–1:20, download: the file lands in the project with its link data. */
  const linkImport = async (url: string): Promise<Record<string, unknown>> => {
    const dialog = '[role=dialog][aria-label="Add media"]';
    await exec(
      `document.querySelector('[role=tablist][aria-label=Library] [role=tab]:not([aria-selected=true])') && [...document.querySelectorAll('[role=tablist][aria-label=Library] [role=tab]')][0].getAttribute('aria-selected') !== 'true' && document.querySelector('[role=tablist][aria-label=Library] [role=tab]').click()`,
    ); // My library
    await sleep(300);
    await clickButton('Add media');
    await waitFor('link dialog', `document.querySelector('${dialog}')`, 5000);
    const accepted = await exec<boolean>(`window.clipper.settings.get().then((s) => s.linkRightsAccepted)`);
    const ready = await exec<boolean>(`window.clipper.tools.status().then((s) => s.ready)`);
    if (!accepted || !ready) {
      await sleep(400);
      await shot('20-link-setup-dark');
      await clickButton(accepted ? 'Set up' : 'Agree and set up', dialog);
    }
    await waitFor(
      'link tools',
      `[...document.querySelectorAll('${dialog} button')].some((b) => b.textContent.includes('Look up'))`,
      600_000,
    );
    await typeInto(`${dialog} input[aria-label="Link"]`, url);
    await sleep(200);
    const t0 = Date.now();
    await clickButton('Look up', dialog);
    await waitFor(
      'link lookup',
      `document.querySelector('${dialog} [role=radiogroup]') || document.querySelector('${dialog} .text-danger')`,
      120_000,
    );
    const lookupMs = Date.now() - t0;
    const lookupError = await exec<string | null>(`document.querySelector('${dialog} .text-danger')?.textContent ?? null`);
    if (lookupError) throw new Error(`Link lookup failed: ${lookupError}`);
    await clickButton('720p', `${dialog} [role=radiogroup]`);
    const sectionOn = await exec<boolean>(`document.querySelector('${dialog} [role=switch]')?.getAttribute('aria-checked') === 'true'`);
    if (!sectionOn) await clickButton('Only download a part', dialog);
    await sleep(200);
    await typeInto(`${dialog} input[aria-label^="Section start"]`, '1:00');
    await sleep(100);
    await typeInto(`${dialog} input[aria-label^="Section end"]`, '1:20');
    await sleep(400);
    await shot('21-link-lookup-dark');
    const downloadLabel = await exec<string>(`[...document.querySelectorAll('${dialog} .justify-end button')].pop()?.textContent ?? ''`);
    await clickButton('Download', `${dialog} .justify-end`);
    await waitFor('link dialog closed', `!document.querySelector('${dialog}')`, 10_000);
    await sleep(1500);
    await shot('22-link-downloading-dark');
    const t1 = Date.now();
    const until = Date.now() + 300_000;
    for (;;) {
      const jobs = await exec<Array<{ state: string; error: string | null }>>(`window.clipper.links.list()`);
      const failed = jobs.find((j) => j.state === 'error');
      if (failed) throw new Error(`Link download failed: ${failed.error}`);
      const imported = await exec<boolean>(
        `(() => { const s = ${T}.state(); const m = s.doc.project.media.find((a) => a.origin.type === 'url'); return !!m && s.media[m.id]?.status === 'ready'; })()`,
      );
      if (imported && (await exec<boolean>(mediaReady(1)))) break;
      if (Date.now() > until) throw new Error('Timed out waiting for the link download');
      await sleep(500);
    }
    const downloadMs = Date.now() - t1;
    const asset = await exec<{
      id: string;
      name: string;
      durationMicros: number;
      width: number;
      height: number;
      origin: Record<string, unknown>;
    }>(
      `(() => { const a = ${T}.state().doc.project.media.find((m) => m.origin.type === 'url'); return { id: a.id, name: a.name, durationMicros: a.durationMicros, width: a.width, height: a.height, origin: a.origin }; })()`,
    );
    await exec(`${T}.editor.selectMedia(${JSON.stringify(asset.id)})`);
    await waitFor('source view', `${T}.state().mode === 'source'`, 5000);
    await sleep(2500);
    await shot('23-link-imported-dark');
    // Before exporting: the export queue's rows have the same button.
    const leftInList = await exec<number>(`document.querySelectorAll('li [aria-label="Remove from list (keeps the file)"]').length`);

    // The v0.3 exit check: two shorts cut from the downloaded section, then exported together.
    const id = JSON.stringify(asset.id);
    for (const [from, to] of [
      [1, 7],
      [10, 16],
    ] as const) {
      await exec(`${T}.editor.selectMedia(${id})`);
      await waitFor('source view', `${T}.state().mode === 'source'`, 5000);
      await exec(`${T}.editor.setSourceRange(${id}, { in: ${from * 1e6}, out: ${to * 1e6} })`);
      // The undo button's label also contains "Create short" once a short exists, so match the text exactly.
      await exec(`[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Create short')?.click()`);
      await sleep(500);
    }
    const fromLink = await exec<number>(
      `${T}.state().doc.project.shorts.filter((s) => s.tracks.some((t) => t.items.some((i) => i.mediaId === ${id}))).length`,
    );
    const before = await jobIds();
    await exec(`${T}.app.getState().openDialog('export')`);
    await waitFor('export dialog', `document.querySelector('[role=dialog][aria-label="Export"]')`, 5000);
    await clickButton('All', '[role=dialog]');
    await sleep(300);
    const count = await exec<number>(`document.querySelectorAll('[role=dialog] input[type=checkbox]:checked').length`);
    await clickButton('Export', '[role=dialog] .justify-end');
    const batch = [];
    for (const j of await waitForExports(before, count)) batch.push({ short: j.shortName, ...(await probeExport(j.path)) });
    await shot('24-link-batch-exported-dark');

    const o = asset.origin;
    return {
      url,
      lookupMs,
      downloadMs,
      downloadLabel,
      name: asset.name,
      durationSec: asset.durationMicros / 1e6,
      width: asset.width,
      height: asset.height,
      site: o['site'],
      section: o['section'] ?? null,
      chapters: Array.isArray(o['chapters']) ? o['chapters'].length : 0,
      heatmap: Array.isArray(o['heatmap']) ? o['heatmap'].length : 0,
      path: o['path'] ?? null,
      leftInList,
      fromLink,
      batch,
    };
  };

  /**
   * The v0.6 exit check, through the real app: the template gallery draws its thumbnails; a profile
   * (logo, music, brand colour, default texts) is set up once; three new shorts are made from three
   * new videos by only choosing the media; every short has the profile's logo and music and they all
   * share the same structure; the profile exported to a .clipprofile file imports back identical;
   * Replace media keeps a clip's effects; a remapped shortcut works.
   */
  const templatesFlow = async (): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    const find = (needle: string): string => `${T}.state().doc.project.media.find((a) => a.name.includes(${JSON.stringify(needle)}))`;
    const tab = (name: string): Promise<unknown> =>
      exec(
        `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === ${JSON.stringify(name)} && b.getAttribute('aria-selected') !== 'true')?.click()`,
      );

    // 1. Gallery: every template has a picture that isn't blank.
    await tab('Layouts');
    // The tab opens on the window layouts, which come first; there is no light / dark switch in the library.
    await sleep(400);
    out['libraryHalves'] = await exec(
      `(() => ({ layoutsOpen: !!document.querySelector('[data-layouts-gallery]'), first: [...document.querySelectorAll('button')].filter((b) => ['Layouts', 'Presets'].includes(b.textContent) && b.getAttribute('role') !== 'tab').map((b) => b.textContent) }))()`,
    );
    // Every layout tile shows photos, a different one in each window.
    await waitFor('layout photos', `[...document.querySelectorAll('[data-layout-photos] img')].every((i) => i.complete)`, 15_000);
    out['layoutPhotos'] = await exec(
      `(() => { const imgs = [...document.querySelectorAll('[data-layout-photos] img')]; return { tiles: document.querySelectorAll('[data-layout-photos]').length, windows: imgs.length, loaded: imgs.filter((i) => i.naturalWidth > 0).length, different: new Set(imgs.map((i) => i.src)).size }; })()`,
    );
    const scrollTo = (selector: string, index: number): Promise<unknown> =>
      exec(`document.querySelectorAll(${JSON.stringify(selector)})[${index}]?.scrollIntoView({ block: 'start' })`);
    for (const [n, index] of [0, 4, 8].entries()) {
      await scrollTo('[data-layout-tile]', index);
      await sleep(250);
      await shot(`25g-layout-tiles-${n + 1}`);
    }
    await exec(`${T}.layoutEdit.showLibraryHalf('presets')`);
    await waitFor('template cards', `document.querySelectorAll('button[aria-label^="Canvas "]').length >= 12`, 15_000);
    await waitFor(
      'template thumbnails',
      `(() => { const cards = document.querySelectorAll('button[aria-label^="Canvas "]'); const imgs = [...document.querySelectorAll('button[aria-label^="Canvas "] img')]; return imgs.length >= 12 && imgs.length === cards.length && imgs.every((i) => i.complete && i.naturalWidth > 0); })()`,
      120_000,
    );
    await sleep(500);
    await shot('17a-templates-gallery-dark');
    await exec(
      `(() => { const box = document.createElement('div'); box.id = 'e2e-stills'; box.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#222;display:grid;grid-template-columns:repeat(6,1fr);grid-auto-rows:50%;gap:6px;padding:6px'; for (const i of document.querySelectorAll('button[aria-label^="Canvas "] img')) { const c = i.cloneNode(); c.className = ''; c.style.cssText = 'width:100%;height:100%;min-height:0;object-fit:contain'; box.append(c); } document.body.append(box); })()`,
    );
    await sleep(400);
    await shot('17f-preset-stills');
    await exec(`document.getElementById('e2e-stills')?.remove()`);
    for (const [n, index] of [4, 8, 12].entries()) {
      await exec(`document.querySelectorAll('button[aria-label^="Canvas "]')[${index}]?.scrollIntoView({ block: 'start' })`);
      await sleep(250);
      await shot(`17a-templates-gallery-${n + 2}`);
    }
    await exec(`document.querySelector('button[aria-label^="Canvas "]')?.scrollIntoView({ block: 'end' })`);
    out['gallery'] = await exec(`(() => {
      const cards = [...document.querySelectorAll('button[aria-label^="Canvas "]')];
      const blank = [];
      for (const card of cards) {
        const img = card.querySelector('img');
        const c = new OffscreenCanvas(24, 24);
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data;
        let sum = 0, sq = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3; sum += v; sq += v * v; n++; }
        const mean = sum / n;
        if (Math.sqrt(sq / n - mean * mean) < 3) blank.push(card.getAttribute('aria-label'));
      }
      return { cards: cards.length, categories: [...document.querySelectorAll('button[aria-pressed]')].map((b) => b.textContent).filter((t) => t && t.length < 24).slice(0, 8), blank };
    })()`);
    // Hover starts the animated preview.
    await exec(
      `document.querySelector('button[aria-label^="Canvas "]').parentElement.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`,
    );
    await waitFor(
      'animated thumbnail',
      `document.querySelector('button[aria-label^="Canvas "]').querySelector('canvas').style.opacity === '1'`,
      15_000,
    );
    await sleep(400);
    await shot('17b-template-hover-dark');
    await exec(
      `document.querySelector('button[aria-label^="Canvas "]').parentElement.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))`,
    );
    // Every tile is the light version of its look, drawn.
    out['galleryLight'] = await exec(`(() => {
      const cards = [...document.querySelectorAll('button[aria-label^="Canvas "]')];
      const names = cards.map((c) => c.getAttribute('aria-label'));
      const bright = cards.filter((card) => {
        const c = new OffscreenCanvas(16, 16);
        const g = c.getContext('2d');
        g.drawImage(card.querySelector('img'), 0, 0, 16, 16);
        const d = g.getImageData(0, 0, 16, 16).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 3;
        return sum / (d.length / 4) > 110;
      }).length;
      return { cards: cards.length, light: names.filter((n) => n.includes('(Light)')).length, bright };
    })()`);
    // No search box and no buttons on the tiles: a click is all it takes. "None" comes first.
    out['gallerySearch'] = await exec<number>(`document.querySelectorAll('input[aria-label="Search templates"]').length`);
    out['galleryButtons'] = await exec<number>(
      `document.querySelectorAll('button[aria-label^="Use template"], button[aria-label^="New short"]').length`,
    );
    out['noneFirst'] = await exec<boolean>(
      `(() => { const n = document.querySelector('[data-canvas-none]'); const c = document.querySelector('button[aria-label^="Canvas "]'); return !!n && !!c && !!(n.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING); })()`,
    );
    await exec(`document.querySelector('button[aria-label^="Add Dev / Hacker Terminal (Light) to favourites"]')?.click()`);
    await sleep(500);
    out['favourites'] = await exec<string[]>(`window.clipper.settings.get().then((s) => s.favouriteTemplates)`);

    // 2. The profile, set up once.
    const logoPng = await exec<string>(`${T}.magentaLogoPng(128)`);
    const logoFile = join(request.dir, 'test-logo.png');
    await writeFile(logoFile, Buffer.from(logoPng, 'base64'));
    const tone = await exec<{ path: string } | null>(`(() => { const a = ${find('tone')}; return a ? { path: a.origin.path } : null; })()`);
    if (!tone) throw new Error('tone.mp3 is not in the project');
    await exec(`${T}.profiles.createProfile('Brand')`);
    const profileId = await exec<string>(`${T}.profiles.activeProfile().id`);
    devDialogs.profileAsset = logoFile;
    const logoRel = await exec<string>(`window.clipper.profiles.addAsset(${JSON.stringify(profileId)}, 'image')`);
    devDialogs.profileAsset = tone.path;
    const musicRel = await exec<string>(`window.clipper.profiles.addAsset(${JSON.stringify(profileId)}, 'audio')`);
    await exec(`(async () => {
      const p = ${T}.profiles.activeProfile();
      await ${T}.profiles.saveProfile({ ...p, color: '#ff00ff', brandColors: ['#ff3366'], aspect: '9:16', templateId: 'blur-fill',
        slotDefaults: { title: 'Made with The Clipper' },
        logo: { file: ${JSON.stringify(logoRel)}, position: 'top-right', size: 0.2, opacity: 1, margin: 48 },
        music: { file: ${JSON.stringify(musicRel)}, volumeDb: -20, duck: true },
        defaultTransition: { type: 'cross-dissolve', duration: 400000 } });
    })()`);
    await waitFor('profile saved', `${T}.profiles.activeProfile()?.logo`, 5000);
    await tab('Shorts');
    await sleep(500);
    await shot('17c-shorts-with-profile-dark');
    await exec(`${T}.profiles.openProfileManager(${JSON.stringify(profileId)})`);
    await waitFor('profile dialog', `document.querySelector('[role=dialog][aria-label="Profiles"]')`, 5000);
    await sleep(500);
    await shot('17d-profile-dialog-dark');
    await exec(`${T}.profiles.closeProfileManager()`);
    await sleep(300);

    // 3. Three new shorts from three new videos, only the media chosen.
    const videos = ['bench_a', 'rotated_phone', 'podcast_two_speakers'];
    const made: string[] = [];
    await exec(`${T}.templates.openTemplateDialog({ mode: 'new', templateId: 'blur-fill' })`);
    await waitFor('fill dialog', `document.querySelector('[role=dialog]')`, 5000);
    await sleep(800);
    await shot('17e-template-fill-dark');
    out['fillTitleDefault'] = await exec<string>(`document.querySelector('[role=dialog] input[aria-label="Headline"]')?.value ?? ''`);
    await exec(`${T}.templates.openTemplateDialog(null)`);
    for (const name of videos) {
      const id = await exec<string>(
        `(async () => {
          const t = ${T}.templates.findTemplate('blur-fill');
          const media = ${find(name)};
          const values = { ...${T}.templates.startingValues(t), main: { mediaId: media.id, sourceIn: 0 } };
          await ${T}.templates.createShortFromTemplate(t, values);
          return ${T}.state().activeShortId;
        })()`,
      );
      made.push(id);
    }
    await sleep(800);
    await shot('17f-three-shorts-dark');
    const shapes = await exec<Array<Record<string, unknown>>>(`(() => {
      const ids = ${JSON.stringify(made)};
      const norm = (s) => JSON.stringify(s.tracks.map((t) => ({ kind: t.kind, name: t.name, items: t.items.filter((i) => i.slotId !== 'profile-music').map((i) => { const { id, mediaId, start, duration, sourceIn, linkGroupId, fadeIn, fadeOut, ...rest } = i; return rest; }) })));
      return ids.map((id) => {
        const s = ${T}.state().doc.project.shorts.find((x) => x.id === id);
        const items = s.tracks.flatMap((t) => t.items);
        const names = Object.fromEntries(${T}.state().doc.project.media.map((m) => [m.id, m.name]));
        return {
          template: s.templateRef?.id, profile: s.profileRef,
          media: [...new Set(items.filter((i) => i.slotId === 'main').map((i) => names[i.mediaId]))],
          logo: items.filter((i) => i.slotId === 'profile-logo').length,
          music: items.filter((i) => i.slotId === 'profile-music').length,
          title: items.find((i) => i.type === 'text')?.content,
          seconds: ${T}.core.shortDuration(s) / 1e6,
          shape: norm(s),
        };
      });
    })()`);
    out['shorts'] = shapes.map((s) => ({ ...s, shape: undefined }));
    out['sameShape'] = shapes.every((s) => s['shape'] === shapes[0]!['shape']);
    // The exported frame shows the logo in the top-right corner.
    out['logoPixels'] = await exec(`${T}.stillMagenta(${JSON.stringify(made[2])}, 1e6)`);
    const before = await jobIds();
    await exec(
      `${T}.exports.exportShorts([${JSON.stringify(made[2])}], { ...${T}.core.DEFAULT_EXPORT_OPTIONS, resolution: '720', normalizeLoudness: false })`,
    );
    const [job] = await waitForExports(before, 1);
    out['export'] = await probeExport(job!.path);

    // 5. The profile file round-trips.
    const file = join(request.dir, 'brand.clipprofile');
    devDialogs.profileExport = file;
    out['exportedTo'] = baseName((await exec<string | null>(`window.clipper.profiles.exportFile(${JSON.stringify(profileId)})`)) ?? '');
    devDialogs.profileImport = file;
    out['roundTrip'] = await exec(`(async () => {
      const a = ${T}.profiles.activeProfile();
      const b = await window.clipper.profiles.importFile();
      const hash = async (id, rel) => { const buf = await window.clipper.profiles.readAsset(id, rel); const d = await crypto.subtle.digest('SHA-256', buf); return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join(''); };
      const strip = (p) => JSON.stringify({ ...p, id: 'x', name: 'x' });
      return {
        sameProfile: strip(a) === strip(b),
        newId: a.id !== b.id,
        sameLogo: (await hash(a.id, a.logo.file)) === (await hash(b.id, b.logo.file)),
        sameMusic: (await hash(a.id, a.music.file)) === (await hash(b.id, b.music.file)),
      };
    })()`);

    // 6. A remapped shortcut: Razor moves from C to X.
    out['shortcut'] = await exec(`(async () => {
      const send = (key, code) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }));
      await window.clipper.settings.update({ shortcuts: { razor: 'X' } });
      await new Promise((r) => setTimeout(r, 200));
      ${T}.state(); const set = (tool) => ${T}.editor.useEditor.setState({ tool });
      set('select'); send('c', 'KeyC'); const afterOld = ${T}.state().tool;
      send('x', 'KeyX'); const afterNew = ${T}.state().tool;
      await window.clipper.settings.update({ shortcuts: {} });
      set('select');
      return { afterOld, afterNew };
    })()`);

    // Leave the profile off so later steps start clean.
    await exec(`${T}.profiles.setActiveProfile(null)`);
    return out;
  };

  /** Drags over an element with real mouse events, from (fx0, fy0) to (fx1, fy1) as fractions of its box. */
  const dragOn = async (selector: string, fx0: number, fy0: number, fx1: number, fy1: number): Promise<void> => {
    const r = await exec<{ x: number; y: number; width: number; height: number }>(
      `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
    );
    const at = (fx: number, fy: number): { x: number; y: number } => ({
      x: Math.round(r.x + r.width * fx),
      y: Math.round(r.y + r.height * fy),
    });
    const a = at(fx0, fy0);
    const b = at(fx1, fy1);
    wc.sendInputEvent({ type: 'mouseMove', x: a.x, y: a.y });
    wc.sendInputEvent({ type: 'mouseDown', x: a.x, y: a.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i++) {
      wc.sendInputEvent({
        type: 'mouseMove',
        x: a.x + Math.round(((b.x - a.x) * i) / 8),
        y: a.y + Math.round(((b.y - a.y) * i) / 8),
        modifiers: ['leftbuttondown'],
      });
      await sleep(40);
    }
    wc.sendInputEvent({ type: 'mouseUp', x: b.x, y: b.y, button: 'left', clickCount: 1 });
    await sleep(300);
  };

  /**
   * The import check: files that take a while to convert show a percentage that only goes up; a file that is waiting
   * for its turn can be cancelled, so can the one being converted (its half-made cache folder is deleted and the next
   * file carries on), and "Cancel all" stops everything left. Cancelled files are never added to the project.
   */
  /**
   * The editor's look and its right-click menus: the text styles play their animations on a small screen, the safe zones
   * are drawn as each app's screen, and every place with a right-click menu offers the entries it should.
   */
  const uiFlow = async (videoId: string): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    const tab = async (label: string): Promise<void> => {
      await exec(
        `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === ${JSON.stringify(label)} && b.getAttribute('aria-selected') !== 'true')?.click()`,
      );
      await sleep(500);
    };
    /** Right-clicks the element found by `find` (an expression that returns it) and returns the menu's entries. */
    const rightClick = async (find: string, shotName?: string): Promise<string[]> => {
      await exec(
        `(() => { const el = ${find}; if (!el) throw new Error('nothing to right-click'); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + Math.min(r.width / 2, 60), clientY: r.top + Math.min(r.height / 2, 14), button: 2 })); })()`,
      );
      await waitFor('a menu', `document.querySelector('[role=menu]')`, 3000);
      await sleep(200);
      if (shotName) await shot(shotName);
      return exec<string[]>(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].map((b) => b.textContent.trim())`);
    };
    const pickItem = async (label: string): Promise<void> => {
      await exec(
        `(() => { const b = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find((x) => x.textContent.includes(${JSON.stringify(label)})); if (!b) throw new Error('no menu entry ' + ${JSON.stringify(label)}); b.click(); })()`,
      );
      await sleep(300);
    };
    const closeMenu = async (): Promise<void> => {
      await exec(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await sleep(150);
    };
    const trackCount = (): Promise<number> => exec<number>(`${T}.editor.activeShort().tracks.length`);
    const textItems = (): Promise<number> =>
      exec<number>(`${T}.editor.activeShort().tracks.flatMap((t) => t.items).filter((i) => i.type === 'text').length`);

    await exec(
      `${T}.editor.selectMedia(${JSON.stringify(videoId)}); ${T}.editor.setSourceRange(${JSON.stringify(videoId)}, { in: 1e6, out: 7e6 })`,
    );
    await sleep(300);
    await exec(`${T}.editor.createShortFromSource(${JSON.stringify(videoId)})`);
    await waitFor('timeline', `${T}.state().mode === 'timeline'`, 5000);
    await sleep(1200);

    // 1. Text styles play their animation on a small screen.
    await tab('Text');
    await waitFor('text cards', `document.querySelectorAll('[data-text-preview]').length >= 15`, 15_000);
    const snap = (): Promise<string[]> =>
      exec<string[]>(
        `[...document.querySelectorAll('[data-text-block]')].map((b) => b.style.transform + '|' + b.style.opacity + '|' + [...b.querySelectorAll('span')].slice(0, 6).map((s) => s.style.transform + s.style.opacity).join(','))`,
      );
    // Only the cards on screen play: bring the hook titles (animated ones) into view first.
    await exec(
      `[...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim().toLowerCase() === 'hook titles')?.scrollIntoView({ block: 'start' })`,
    );
    await sleep(400);
    // The cards share one loop with a pause at the end: look over a whole turn of it, so the pause is not what is seen.
    const frames: string[][] = [];
    for (let i = 0; i < 9; i++) {
      frames.push(await snap());
      await sleep(450);
    }
    const a = frames[0]!;
    out['textCards'] = {
      cards: a.length,
      moving: a.filter((_, i) => frames.some((f) => f[i] !== a[i])).length,
      // How wide each card is next to its height: the text cards are compact strips, not tall screens.
      wide: await exec<number>(
        `Math.min(...[...document.querySelectorAll('[data-text-preview][data-compact]')].map((d) => d.getBoundingClientRect().width / d.getBoundingClientRect().height))`,
      ),
    };
    await waitFor(
      'settled text',
      `[...document.querySelectorAll('[data-text-block]')].filter((b) => { const r = b.getBoundingClientRect(); return r.top > 100 && r.bottom < 560 && Number(b.style.opacity) > 0.95; }).length >= 2`,
      15_000,
    );
    await shot('21a-text-presets-animated-dark');
    // The headlines: compact cards with their words drawn (a blank picture would mean the fonts or the card failed).
    await exec(
      `[...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim().toLowerCase() === 'headlines')?.scrollIntoView({ block: 'start' })`,
    );
    await sleep(900);
    out['headlines'] = await exec<{ tiles: number; drawn: number }>(
      `(() => { const c = [...document.querySelectorAll('[data-headline-tile] canvas')]; return { tiles: c.length, drawn: c.filter((k) => { if (!k.width || !k.height) return false; const d = k.getContext('2d').getImageData(0, 0, k.width, k.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) return true; return false; }).length }; })()`,
    );
    await shot('21a1-text-headlines-dark');
    // The serif, impact and place styles further down the list (the pictures wait until their first card has settled).
    for (const [title, name] of [
      ['Serif and editorial', '21b0-text-serif-dark'],
      ['Impact and glow', '21b1-text-impact-dark'],
    ] as const) {
      await exec(
        `[...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim().toLowerCase() === ${JSON.stringify(title.toLowerCase())})?.scrollIntoView({ block: 'start' })`,
      );
      await sleep(500);
      await waitFor(
        'settled text lower down',
        `[...document.querySelectorAll('[data-text-block]')].filter((b) => { const r = b.getBoundingClientRect(); return r.top > 100 && r.bottom < 560 && Number(b.style.opacity) > 0.95; }).length >= 2`,
        12_000,
      );
      await shot(name);
    }

    // 2. Safe zones as each app's screen (the pictures are taken in the content step too).
    await exec(`${T}.playback.setSafeZoneId('tiktok'); ${T}.playback.setSafeZones(true)`);
    await sleep(600);
    await shot('21b-safe-zones-tiktok-dark');
    out['zoneIcons'] = await exec<number>(`document.querySelector('[data-safe-zone-mock]')?.querySelectorAll('svg').length ?? 0`);
    await exec(`${T}.playback.setSafeZones(false)`);

    // 3. Right-click menus.
    const menus: Record<string, string[]> = {};
    // A style card: add it at the playhead.
    const textBefore = await textItems();
    menus['textCard'] = await rightClick(`document.querySelector('[data-text-preview]').closest('.group')`);
    await pickItem('Add at the playhead');
    out['textCardAdded'] = (await textItems()) - textBefore;
    await sleep(300);
    await tab('My library');
    menus['media'] = await rightClick(`document.querySelector('li[draggable]')`, '21c-menu-media-dark');
    await closeMenu();
    await tab('Shorts');
    menus['short'] = await rightClick(`document.querySelector('li.group')`);
    await closeMenu();
    menus['preview'] = await rightClick(`document.querySelector('[data-preview]').parentElement`, '21d-menu-preview-dark');
    await closeMenu();
    // The timeline: a clip, a track label, empty space (add a track, then take it away).
    await exec(`${T}.playback.seek(2e6)`);
    await sleep(300);
    menus['clip'] = await rightClick(`document.querySelector('[data-item-id]')`, '21e-menu-clip-dark');
    await closeMenu();
    menus['track'] = await rightClick(`document.querySelector('[data-track-id]')`, '21f-menu-track-dark');
    await closeMenu();
    const tracksBefore = await trackCount();
    menus['lane'] = await rightClick(
      `(() => { const clip = document.querySelector('[data-item-id]'); const r = clip.getBoundingClientRect(); return document.elementFromPoint(r.right + 120, r.top + 10) ?? clip; })()`,
      '21g-menu-lane-dark',
    );
    await pickItem('Add an audio track');
    const tracksAdded = (await trackCount()) - tracksBefore;
    // The new, empty track is the last one: its label menu can delete it.
    menus['emptyTrack'] = await rightClick(`[...document.querySelectorAll('[data-track-id]')].pop()`);
    await pickItem('Delete track');
    out['tracks'] = { added: tracksAdded, afterDelete: (await trackCount()) - tracksBefore };
    out['menus'] = menus;
    await shot('21h-ui-end-dark');

    // 4. The play controls sit under the preview, centred on it.
    out['playbar'] = await exec(
      `(() => { const bar = document.querySelector('[data-playback-bar]'); const view = document.querySelector('[data-preview]'); const tl = document.querySelector('[data-track-id]'); if (!bar || !view) return null; const b = bar.getBoundingClientRect(); const v = view.getBoundingClientRect(); const play = [...bar.querySelectorAll('button')].find((x) => /^(Play|Pause)/.test(x.getAttribute('aria-label') ?? '')); const p = play ? play.getBoundingClientRect() : null; return { barCentre: b.left + b.width / 2, previewCentre: v.left + v.width / 2, playCentre: p ? p.left + p.width / 2 : null, barTop: b.top, previewBottom: v.bottom, timelineTop: tl ? tl.getBoundingClientRect().top : null, barInsidePreviewColumn: b.left >= v.left - v.width && b.right <= v.right + v.width }; })()`,
    );
    await shot('21i-playbar-dark');

    // 5. Social post templates: the video plays inside the post card, in light and dark.
    const posts: Record<string, unknown> = {};
    for (const id of [
      'post-x-light',
      'post-x-dark',
      'post-instagram-light',
      'post-instagram-dark',
      'post-threads-light',
      'post-threads-dark',
      'post-linkedin-light',
      'post-linkedin-dark',
      'hook-viral',
      'podcast-studio',
      'news-breaking',
      'quote-cinema',
      'phone-mockup',
      'creator-glow',
      'dev-terminal',
      'youtube-shorts-banner',
      'comment-spotlight',
    ]) {
      await exec(
        `(async () => { const t = ${T}.templates.findTemplate(${JSON.stringify(id)}); const values = { ...${T}.templates.startingValues(t), main: { mediaId: ${JSON.stringify(videoId)}, sourceIn: 0 } }; await ${T}.templates.createShortFromTemplate(t, values); })()`,
      );
      await sleep(1000);
      await exec(`${T}.playback.seek(2e6)`);
      await sleep(900);
      posts[id] = await exec(
        `(() => { const its = ${T}.editor.activeShort().tracks.flatMap((t) => t.items); const card = its.find((i) => i.card); const clip = its.find((i) => i.type === 'video' && i.layout); return { kind: card?.card?.kind ?? null, theme: card?.card?.data?.theme ?? null, hasWindow: !!clip }; })()`,
      );
      await shot(`22-${id}-dark`);
      const still = await exec<string>(`${T}.stillPng(${T}.editor.activeShort().id, 2e6)`);
      await writeFile(join(request.dir, `23-${id}-frame.png`), Buffer.from(still, 'base64'));
    }
    out['posts'] = posts;

    // The options of a look: a font, a text size and a corner radius for the video.
    await exec(
      `(async () => { const t = ${T}.templates.findTemplate('hook-viral'); const values = { ...${T}.templates.startingValues(t), main: { mediaId: ${JSON.stringify(videoId)}, sourceIn: 0 }, font: 'Oswald', 'text-size': 120, 'video-radius': 40 }; await ${T}.templates.createShortFromTemplate(t, values); })()`,
    );
    await sleep(1000);
    out['lookOptions'] = await exec(
      `(() => { const its = ${T}.editor.activeShort().tracks.flatMap((t) => t.items); const card = its.find((i) => i.card); const clip = its.find((i) => i.type === 'video' && i.layout); return { font: card?.card?.data?.font ?? null, size: card?.card?.data?.textSize ?? null, radius: clip?.layout?.regions?.[0]?.radius ?? null, scale: card?.transform?.scale ?? null }; })()`,
    );
    const options = await exec<string>(`${T}.stillPng(${T}.editor.activeShort().id, 2e6)`);
    await writeFile(join(request.dir, '23z-hook-viral-options.png'), Buffer.from(options, 'base64'));

    // The Text tab: the text styles on their backdrop (the list is brought back to the top first).
    await tab('Text');
    await exec(
      `[...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim().toLowerCase() === 'hook titles')?.scrollIntoView({ block: 'start' })`,
    );
    await sleep(400);
    await waitFor(
      'settled text',
      `[...document.querySelectorAll('[data-text-block]')].filter((b) => { const r = b.getBoundingClientRect(); return r.top > 100 && r.bottom < 560 && Number(b.style.opacity) > 0.95; }).length >= 2`,
      10_000,
    );
    await shot('24y-text-tab-styles-dark');
    // The Text tab ends with the cards made of words (quotes, stories, captions); the other cards are in Graphics.
    out['textTabCards'] = await exec<number>(`document.querySelectorAll('[data-card-thumb]').length`);
    await tab('Graphics');
    await waitFor('graphic tiles', `document.querySelectorAll('[data-graphic-tile]').length >= 12`, 15_000);
    await sleep(900);
    out['graphicTiles'] = await exec<{ tiles: number; drawn: number; kinds: string[] }>(
      `(() => { const c = [...document.querySelectorAll('[data-graphic-tile] canvas')]; const drawn = c.filter((k) => { if (!k.width || !k.height) return false; const d = k.getContext('2d').getImageData(0, 0, k.width, k.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) return true; return false; }).length; return { tiles: c.length, drawn, kinds: [...new Set([...document.querySelectorAll('[data-graphic-tile]')].map((b) => b.getAttribute('data-graphic-tile')))] }; })()`,
    );
    await shot('24x-graphics-tab-top-dark');
    out['cardThumbs'] = await exec<number>(`document.querySelectorAll('[data-card-thumb]').length`);
    out['cardButtons'] = await exec<number>(`document.querySelectorAll('button[aria-label^="Add card"]').length`);
    out['cardsAfterStyles'] = await exec<boolean>(
      `(() => { const t = document.querySelector('[data-graphic-tile]'); const c = document.querySelector('[data-card-thumb]'); return !!t && !!c && !!(t.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING); })()`,
    );
    await exec(`document.querySelector('[data-card-thumb]')?.scrollIntoView({ block: 'start' })`);
    await sleep(900);
    await shot('24z-graphics-tab-cards-dark');

    // 6. A template put on the short being edited: the clip is framed, a switch takes it off, the fields change the card.
    await exec(`${T}.editor.createShortFromSource(${JSON.stringify(videoId)})`);
    await sleep(1200);
    await tab('Layouts');
    await exec(`${T}.layoutEdit.showLibraryHalf('presets')`);
    await waitFor('template cards', `document.querySelectorAll('button[aria-label^="Canvas "]').length >= 12`, 15_000);
    const shortOf = (): string =>
      `(() => { const s = ${T}.editor.activeShort(); const its = s.tracks.flatMap((t) => t.items); const clip = its.find((i) => i.type === 'video' && !i.slotId); const card = its.find((i) => i.card); return { shorts: ${T}.state().doc.project.shorts.length, tracks: s.tracks.length, bg: s.canvas.background, framed: !!s.templateRef?.applied, id: s.templateRef?.id ?? null, hasWindow: !!clip?.layout, card: card?.card?.kind ?? null, name: card?.card?.data?.name ?? null, cardLength: card?.duration ?? 0, clipLength: clip?.duration ?? 0 }; })()`;
    const before = await exec<Record<string, unknown>>(shortOf());
    await exec(`document.querySelector('button[aria-label="Canvas Twitter / X (Light)"]').click()`);
    await sleep(900);
    const framedState = await exec<Record<string, unknown>>(shortOf());
    await shot('24a-template-on-short-dark');
    await exec(
      `(() => { const i = [...document.querySelectorAll('[data-canvas-section] input')].find((x) => x.value === 'Alex Rivers'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Sam Doe'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
    await sleep(1000);
    const edited = await exec<Record<string, unknown>>(shortOf());
    // The Dark switch swaps the post for its dark twin and keeps the words that were typed.
    await pickOption('Theme', 'dark');
    await sleep(900);
    const swapped = await exec<Record<string, unknown>>(shortOf());
    await shot('24b0-template-swapped-dark');
    await exec(`document.querySelector('button[aria-label="Canvas Threads Minimalist (Light)"]').click()`);
    await sleep(900);
    await pickOption('Theme', 'dark');
    await sleep(900);
    const changed = await exec<Record<string, unknown>>(shortOf());
    await shot('24b-template-changed-dark');
    (framedState as Record<string, unknown>)['swapped'] = swapped;
    // A preset on the short moves its options to a Layout tab beside Properties; without one there is no such tab.
    const presetTabs: Record<string, unknown> = {};
    const tabState = (): Promise<unknown> =>
      exec(
        `(() => ({ tabs: [...document.querySelectorAll('[data-inspector-tab]')].map((b) => b.dataset.inspectorTab + (b.getAttribute('aria-selected') === 'true' ? '*' : '')).join(','), options: !!document.querySelector('[data-canvas-section]'), frame: !!document.querySelector('[data-size-boxes]') }))()`,
      );
    presetTabs['layout'] = await tabState();
    await exec(`document.querySelector('[data-inspector-tab=properties]')?.click()`);
    await sleep(300);
    presetTabs['properties'] = await tabState();
    await shot('24b1-preset-properties-tab-dark');
    await exec(`document.querySelector('[data-inspector-tab=layout]')?.click()`);
    await sleep(300);
    await exec(`document.querySelector('[data-canvas-none]').click()`);
    await sleep(700);
    const off = await exec<Record<string, unknown>>(shortOf());
    presetTabs['off'] = await tabState();
    await shot('24c-template-off-dark');
    // Formats: the canvas is fitted to each frame shape; "None" has a fill.
    const formats: Record<string, unknown> = {};
    await exec(`document.querySelector('button[aria-label="Canvas Twitter / X (Light)"]').click()`);
    await sleep(700);
    for (const [name, w, h] of [
      ['landscape', 1920, 1080],
      ['square', 1080, 1080],
      ['portrait', 1080, 1920],
    ] as const) {
      await exec(`document.querySelector('[data-format=${name}]').click()`);
      await sleep(800);
      formats[name] = await exec(`(() => {
        const s = ${T}.editor.activeShort();
        const clip = s.tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && i.layout && !i.slotId);
        const d = clip?.layout?.regions[0]?.dst;
        const card = s.tracks.flatMap((t) => t.items).find((i) => i.card);
        return { w: s.canvas.width, h: s.canvas.height, ok: s.canvas.width === ${w} && s.canvas.height === ${h}, inside: !!d && d.x >= 0 && d.y >= 0 && d.x + d.width <= 1 && d.y + d.height <= 1, cardScale: card?.transform.scale ?? 0, framed: !!s.templateRef?.applied };
      })()`);
      await exec(`${T}.playback.seek(1e6)`);
      await sleep(500);
      await shot(`24d-canvas-${name}-dark`);
    }
    await exec(`document.querySelector('[data-canvas-none]').click()`);
    await sleep(500);
    await pickOption('Fill with', 'blur');
    await sleep(500);
    formats['none'] = await exec(`(() => {
      const s = ${T}.editor.activeShort();
      const clip = s.tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && !i.layout);
      return { title: document.querySelector('[data-canvas-section]')?.textContent?.slice(0, 40) ?? null, fit: clip?.fit ?? null };
    })()`);
    // The blur and zoom sliders of the Gaussian-blur fill change the clip (and undo puts them back).
    const sliders = await exec<number>(`document.querySelectorAll('[data-canvas-section] [data-blur-fill] [role=slider]').length`);
    // Blur all the way up (it starts in the middle), then Zoom all the way up.
    await dragElement('[data-canvas-section] [data-blur-fill] > div:nth-child(1) [role=slider]', 400, 0);
    await dragElement('[data-canvas-section] [data-blur-fill] > div:nth-child(2) [role=slider]', 400, 0);
    formats['blurSliders'] = {
      sliders,
      ...(await exec<Record<string, unknown>>(
        `(() => { const c = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && !i.layout); return { blur: c?.fillBlur, zoom: c?.fillZoom }; })()`,
      )),
    };
    await shot('24e-canvas-none-dark');
    out['formats'] = formats;

    // Layouts half of the tab: one tile puts a layout on the video and takes a preset off (and the other way round).
    const layoutState = (): Promise<Record<string, unknown>> =>
      exec(`(() => {
        const s = ${T}.editor.activeShort();
        const clip = s.tracks.flatMap((t) => t.items).find((i) => i.type === 'video');
        const l = clip?.layout;
        const regions = l?.regions ?? [];
        const win = regions[regions.length - 1];
        return {
          w: s.canvas.width, h: s.canvas.height,
          framed: !!s.templateRef?.applied, mode: l?.mode ?? null, count: regions.length,
          inside: regions.every((r) => r.dst.x >= -1e-6 && r.dst.y >= -1e-6 && r.dst.x + r.dst.width <= 1 + 1e-6 && r.dst.y + r.dst.height <= 1 + 1e-6),
          pipSquare: l?.mode === 'pip' && win ? Math.abs(win.dst.width * s.canvas.width - win.dst.height * s.canvas.height) < 1.5 : null,
          pressed: [...document.querySelectorAll('[data-layout-tile][aria-pressed=true]')].map((b) => b.getAttribute('data-layout-tile')),
          tiles: document.querySelectorAll('[data-layout-tile]').length,
          custom: !!document.querySelector('[data-layout-tile=custom]'),
          area: l?.area ?? null,
          mainSrc: regions[0] ? { w: regions[0].src.width, h: regions[0].src.height } : null,
          zones: !!document.querySelector('[data-safe-zone]'),
          editingSource: !!document.querySelector('[data-source-rects]'),
        };
      })()`);
    const half = async (name: 'layouts' | 'presets'): Promise<void> => {
      await exec(`${T}.layoutEdit.showLibraryHalf(${JSON.stringify(name)})`);
      await sleep(400);
    };
    const tile = async (id: string): Promise<void> => {
      await exec(`document.querySelector('[data-layout-tile=${id}]').click()`);
      await sleep(700);
    };
    const layouts: Record<string, unknown> = {};
    await exec(`${T}.playback.setSafeZones(true)`);
    await exec(`document.querySelector('[data-format=portrait]').click()`);
    await sleep(600);
    await exec(`document.querySelector('button[aria-label="Canvas Twitter / X (Light)"]').click()`);
    await sleep(700);
    await half('layouts');
    layouts['presetOn'] = await layoutState();
    await shot('25a-layouts-tab-dark');
    await tile('stack');
    layouts['stack'] = await layoutState();
    await tile('stack3');
    layouts['stack3'] = await layoutState();
    await shot('25b-layout-3-stacked-dark');
    for (const id of ['facecam', 'grid3', 'grid4', 'stack']) {
      await tile(id);
      layouts[`new-${id}`] = await layoutState();
      if (id !== 'stack') await shot(`25b-layout-${id}-dark`);
    }
    await tile('pip');
    layouts['pip'] = await layoutState();
    for (const name of ['square', 'landscape', 'portrait'] as const) {
      await exec(`document.querySelector('[data-format=${name}]').click()`);
      await sleep(700);
      layouts[`pip-${name}`] = await layoutState();
      if (name === 'landscape') await shot('25d-layout-pip-landscape-dark');
      if (name === 'square') await shot('25c-layout-pip-square-dark');
    }
    await tile('stack3');
    for (const name of ['square', 'landscape', 'portrait'] as const) {
      await exec(`document.querySelector('[data-format=${name}]').click()`);
      await sleep(700);
      layouts[`stack3-${name}`] = await layoutState();
    }
    await half('presets');
    await exec(`document.querySelector('button[aria-label="Canvas Twitter / X (Light)"]').click()`);
    await sleep(800);
    layouts['presetAgain'] = await layoutState();
    await half('layouts');
    await tile('normal');
    layouts['normal'] = await layoutState();
    // The preset on a short with no video yet: no dialog, the space for the video is left blank, the canvas switches to
    // the preset, and a video added afterwards is framed by it.
    await exec(`document.querySelector('[data-format=portrait]').click()`);
    await sleep(400);
    await exec(`${T}.editor.addShort()`);
    await sleep(600);
    await half('presets');
    await exec(`document.querySelector('button[aria-label="Canvas Twitter / X (Light)"]').click()`);
    await sleep(900);
    const emptyState = (): Promise<Record<string, unknown>> =>
      exec(`(() => {
        const s = ${T}.editor.activeShort();
        const videos = s.tracks.flatMap((t) => t.items).filter((i) => i.type === 'video');
        return {
          framed: !!s.templateRef?.applied, videos: videos.length, dialog: !!document.querySelector('[role=dialog]'),
          w: s.canvas.width, h: s.canvas.height, windows: videos.filter((v) => v.layout).length,
        };
      })()`);
    layouts['emptyPreset'] = await emptyState();
    await shot('25e-preset-empty-short-dark');
    await exec(`${T}.editor.addSourceToShort(${JSON.stringify(videoId)}, 0)`);
    await sleep(1200);
    layouts['emptyThenVideo'] = await emptyState();
    await shot('25f-preset-then-video-dark');
    out['layouts'] = layouts;
    // The overlay setting is remembered between runs: put it back off.
    await exec(`${T}.playback.setSafeZones(false)`);
    out['frame'] = { before, framed: framedState, edited, changed, off };
    out['presetTabs'] = presetTabs;

    // 7. Search in the Effects and Transitions tabs.
    const typeIn = (label: string, text: string): Promise<unknown> =>
      exec(
        `(() => { const i = document.querySelector('input[aria-label=${JSON.stringify(label)}]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      );
    const rows = (): Promise<string[]> =>
      exec<string[]>(`[...document.querySelectorAll('[draggable=true]')].map((r) => r.textContent.trim())`);
    const search: Record<string, unknown> = {};
    for (const [tabName, label, word] of [
      ['Effects', 'Search effects', 'blur'],
      ['Transitions', 'Search transitions', 'wipe'],
    ] as const) {
      await tab(tabName);
      await sleep(300);
      const all = await rows();
      await typeIn(label, word);
      await sleep(250);
      const found = await rows();
      await typeIn(label, 'zzzzqq');
      await sleep(250);
      const none = await rows();
      await typeIn(label, '');
      await sleep(250);
      const back = await rows();
      search[tabName] = { all: all.length, found, none: none.length, back: back.length };
    }
    out['search'] = search;
    await tab('Effects');
    await sleep(300);
    await shot('25a-effects-library-dark');
    await tab('Transitions');
    await sleep(300);
    await shot('25b-transitions-library-dark');

    // 8. The playhead flag and the start and end anchors on the timeline.
    await exec(`${T}.editor.createShortFromSource(${JSON.stringify(videoId)})`);
    await sleep(1200);
    await exec(`${T}.playback.seek(1e6)`);
    await sleep(400);
    const shortId = JSON.stringify(await exec<string>(`${T}.editor.activeShort().id`));
    const playAt = (): Promise<number> => exec<number>(`${T}.playback.shortTime(${shortId})`);
    const lengthOf = (): Promise<number> => exec<number>(`${T}.core.shortDuration(${T}.editor.activeShort())`);
    const flag = await exec<{ w: number; h: number }>(
      `(() => { const r = document.querySelector('[data-playhead-handle]').getBoundingClientRect(); return { w: r.width, h: r.height }; })()`,
    );
    const p0 = await playAt();
    await dragElement('[data-playhead-handle]', 90, 0);
    const p1 = await playAt();
    await shot('26a-playhead-dragged-dark');
    const length0 = await lengthOf();
    const label = await exec<{ start: string; end: string }>(
      `({ start: document.querySelector('[data-anchor=start]').textContent, end: document.querySelector('[data-anchor=end]').textContent })`,
    );
    // Cut the end back by dragging its anchor left, then the start forward.
    await dragElement('[data-anchor=end]', -120, 0);
    const length1 = await lengthOf();
    const rangeOf = (): Promise<{ start: number; end: number }> => exec(`${T}.core.shortRange(${T}.editor.activeShort())`);
    const range1 = await rangeOf();
    const greyEnd = await exec<number>(`document.querySelector('[data-outside=end]')?.getBoundingClientRect().width ?? 0`);
    const bar = await exec<boolean>(`!!document.querySelector('[data-timeline-scrollbar]')`);
    await shot('26b-end-anchor-dark');
    await dragElement('[data-anchor=start]', 60, 0);
    const length2 = await lengthOf();
    const range2 = await rangeOf();
    const greyStart = await exec<number>(`document.querySelector('[data-outside=start]')?.getBoundingClientRect().width ?? 0`);
    const cropped = await exec<number>(`${T}.core.shortDuration(${T}.core.cropToRange(${T}.editor.activeShort()))`);
    const first = await exec<number>(
      `${T}.editor.activeShort().tracks.flatMap((t) => t.items).reduce((m, i) => Math.min(m, i.start), Infinity)`,
    );
    await shot('26c-start-anchor-dark');
    await exec(`${T}.editor.undo()`);
    await sleep(300);
    const length3 = await lengthOf();
    const range3 = await rangeOf();
    out['anchors'] = {
      flag,
      p0,
      p1,
      length0,
      length1,
      length2,
      length3,
      first,
      label,
      range1,
      range2,
      range3,
      greyEnd,
      greyStart,
      cropped,
      bar,
    };
    // A big number: the number typed in Properties is the one it counts up to.
    await tab('Graphics');
    await waitFor('graphic tiles', `document.querySelectorAll('[data-graphic-tile="bignumber"]').length >= 1`, 15_000);
    await exec(`document.querySelector('[data-graphic-tile="bignumber"]').click()`);
    await sleep(1500);
    const fieldNamed = (label: string): string =>
      `([...document.querySelectorAll('label')].find((x) => x.querySelector('span')?.textContent.trim() === ${JSON.stringify(label)})?.querySelector('input') ?? document.querySelector('input[aria-label=${JSON.stringify(`${label} value`)}]'))`;
    const typeNumber = async (label: string, value: string): Promise<void> => {
      await exec(`(() => {
        const i = ${fieldNamed(label)};
        if (!i) throw new Error('No field ' + ${JSON.stringify(label)});
        i.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(value)});
        i.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      // Let React take the typed text before the field loses focus (the value is committed on blur).
      await sleep(120);
      // (focusout, as typeInto does: a window without focus fires no blur of its own)
      await exec(`${fieldNamed(label)}?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`);
      await sleep(300);
    };
    const counter = (): Promise<Record<string, unknown>> =>
      exec(
        `(() => { const sel = ${T}.state().selection; const it = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => sel.includes(i.id)); return { kind: it?.card?.kind ?? null, ...(it?.card?.data ?? {}) }; })()`,
      );
    await typeNumber('Number', '9250');
    const typedWhole = await counter();
    await typeNumber('Number', '1.8');
    await typeNumber('Decimals', '1');
    await typeNumber('Number', '36.5');
    const typedDecimal = await counter();
    out['bigNumber'] = {
      typedWhole,
      typedDecimal,
      shown: await exec(
        `[...document.querySelectorAll('label')].filter((x) => x.querySelector('span')?.textContent.trim() === 'Number').map((l) => l.querySelector('input')?.value)`,
      ),
      selected: await exec(`${T}.state().selection.length`),
    };
    await shot('24r-bignumber-typed');
    // Undo it all, so what follows starts as it did.
    for (let i = 0; i < 12; i++) {
      if (!(await exec<boolean>(`${T}.editor.activeShort().tracks.some((t) => t.items.some((i) => i.type === 'text'))`))) break;
      await exec(`${T}.editor.undo()`);
      await sleep(150);
    }

    // The Preview window: a phone with the real screen shape shows the picture, for every model.
    await exec(`${T}.editor.setMode('timeline')`);
    await sleep(300);
    await exec(`document.querySelector('button[aria-label="Preview on a phone"]').click()`);
    await waitFor('phone window', `document.querySelector('[data-phone-preview] canvas')`, 10_000);
    const phoneDrawn = (): Promise<boolean> =>
      exec<boolean>(
        `(() => { const k = document.querySelector('[data-phone-canvas]'); if (!k || !k.width) return false; const d = k.getContext('2d').getImageData(0, 0, k.width, k.height).data; let lit = 0; for (let i = 0; i < d.length; i += 64) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++; return lit > 200; })()`,
      );
    const pick = (label: string, value: string): Promise<unknown> =>
      exec(
        `(() => { const s = document.querySelector('select[aria-label=${JSON.stringify(label)}]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`,
      );
    const phones: Record<string, unknown> = {};
    const models = await exec<string[]>(`[...document.querySelectorAll('select[aria-label="Phone"] option')].map((o) => o.value)`);
    for (const id of models) {
      await pick('Phone', id);
      await sleep(700);
      // The first picture can take a moment longer to arrive.
      for (let i = 0; i < 20 && !(await phoneDrawn()); i++) await sleep(150);
      phones[id] = await phoneDrawn();
      if (id === 'iphone-18-pro-max' || id === 'iphone-se' || id === 'galaxy-a16') await shot(`24p-phone-${id}`);
    }
    out['phones'] = phones;
    // The whole frame shows on a taller phone: bars above and below, the picture across the full width.
    await pick('Phone', 'galaxy-a16');
    await sleep(700);
    out['phoneFit'] = await exec(
      `(() => { const k = document.querySelector('[data-phone-canvas]'); const c = k.getContext('2d'); const px = (x, y) => { const d = c.getImageData(x, y, 1, 1).data; return d[0] + d[1] + d[2]; }; const w = k.width, h = k.height; return { topBar: px(Math.floor(w / 2), 2), bottomBar: px(Math.floor(w / 2), h - 3), left: px(1, Math.floor(h / 2)), right: px(w - 2, Math.floor(h / 2)), middle: px(Math.floor(w / 2), Math.floor(h / 2)), w, h }; })()`,
    );

    // Safe zones inside the window: on, they are laid over the phone's picture.
    await pick('Phone', 'iphone-18-pro-max');
    await clickButton('On', '[data-phone-preview]');
    await sleep(600);
    out['phoneSafeZones'] = await exec<boolean>(`!!document.querySelector('[data-phone-preview] [data-safe-zone]')`);
    await shot('24q-phone-safe-zones');
    for (const id of ['iphone-se', 'galaxy-a16', 'pixel-9-pro']) {
      await pick('Phone', id);
      await sleep(700);
      await shot(`24q-phone-safe-zones-${id}`);
    }
    await pick('Phone', 'iphone-18-pro-max');
    await sleep(300);
    await clickButton('Off', '[data-phone-preview]');

    // Play: with anchors the region is offered and plays between them; "Whole short" runs past them.
    const dur = await exec<number>(`${T}.core.shortDuration(${T}.editor.activeShort())`);
    const anchors = { start: Math.round(dur * 0.25), end: Math.round(dur * 0.5) };
    await exec(`document.querySelector('button[aria-label="Close the preview (Esc)"]').click()`);
    await sleep(300);
    await exec(
      `${T}.editor.updateShort(${T}.editor.activeShort().id, 'Move the anchors', (s) => ${T}.core.withRange(s, ${anchors.start}, ${anchors.end}))`,
    );
    await sleep(300);
    await exec(`document.querySelector('button[aria-label="Preview on a phone"]').click()`);
    await waitFor('phone window again', `document.querySelector('[data-phone-play]')`, 10_000);
    // The choice is remembered between runs: ask for the region.
    await clickButton('Region', '[data-phone-preview]');
    await sleep(300);
    const regionBtn = await exec<string>(`document.querySelector('[data-phone-play]').getAttribute('title') ?? ''`);
    const where = (): Promise<{ time: number; playing: boolean }> =>
      exec(`(() => { const s = ${T}.playback.usePlayback.getState(); return { time: s.time, playing: s.playing }; })()`);
    await exec(`document.querySelector('[data-phone-play]').click()`);
    await sleep(3200);
    const regionEnd = await where();
    await clickButton('Whole short', '[data-phone-preview]');
    await sleep(300);
    await exec(`document.querySelector('[data-phone-play]').click()`);
    await sleep(4800);
    const wholeEnd = await where();
    out['phonePlay'] = { regionBtn, anchors, dur, regionEnd, wholeEnd };
    await exec(`document.querySelector('button[aria-label="Close the preview (Esc)"]').click()`);
    await sleep(300);

    // 10. Effect (filters among them) and transition tiles: each shows its own picture, plays while hovered; both are dragged onto the timeline.
    await exec(`${T}.editor.createShortFromSource(${JSON.stringify(videoId)})`);
    await sleep(900);
    const TILES = `[...document.querySelectorAll('button[aria-label^="Filter "], button[aria-label$=" transition"], button[aria-label$=" effect"], button[aria-label$=" preset"], button[aria-label^="Sound filter "]')].filter((b) => b.querySelector('canvas'))`;
    const signature = `(c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0, sum = 0, sq = 0, n = 0; for (let i = 0; i < d.length; i += 4 * 7) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3; sum += v; sq += v * v; n++; h = (h * 31 + d[i] + 3 * d[i + 1] + 7 * d[i + 2]) | 0; } return { h, spread: Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)) }; }`;
    const tiles: Record<string, unknown> = {};
    const side = (which: 'Video' | 'Audio'): Promise<unknown> =>
      exec(`[...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === '${which}').click()`);
    for (const [name, which, label] of [
      ['Effects', 'Video', 'Gaussian blur effect'],
      ['Transitions', 'Video', 'Wipe transition'],
      ['Effects', 'Audio', 'Echo sound effect'],
      ['Transitions', 'Audio', 'Echo out transition'],
    ] as const) {
      await tab(name);
      await side(which);
      await sleep(250);
      const key = which === 'Video' ? name : `${name} (sound)`;
      await waitFor(
        `${name} tiles`,
        `${TILES}.length > 5 && ${TILES}.every((b) => b.querySelector('canvas').dataset.drawn === 'still')`,
        20_000,
      );
      await sleep(300);
      const stills = await exec<Array<{ h: number; spread: number }>>(`${TILES}.map((b) => (${signature})(b.querySelector('canvas')))`);
      await shot(`27a-${name.toLowerCase()}-${which.toLowerCase()}-tiles-dark`);
      // All of them at once, to look over by eye.
      await exec(
        `(() => { const box = document.createElement('div'); box.id = 'e2e-stills'; box.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#222;color:#fff;display:grid;align-content:start;gap:4px;padding:4px;font:10px sans-serif'; box.style.gridTemplateColumns = 'repeat(' + Math.ceil(Math.sqrt(${TILES}.length * 2)) + ',minmax(0,1fr))'; for (const b of ${TILES}) { const cell = document.createElement('div'); const img = new Image(); img.src = b.querySelector('canvas').toDataURL(); img.style.cssText = 'width:100%;display:block'; cell.append(img, b.textContent); box.append(cell); } document.body.append(box); })()`,
      );
      await sleep(500);
      await shot(`27c-${name.toLowerCase()}-${which.toLowerCase()}-all-stills`);
      await exec(`document.getElementById('e2e-stills')?.remove()`);
      const one = `document.querySelector('button[aria-label="${label}"]')`;
      await exec(`${one}.scrollIntoView({ block: 'center' })`);
      await sleep(200);
      const rest = await exec<number>(`(${signature})(${one}.querySelector('canvas')).h`);
      await exec(`${one}.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))`);
      // How long a picture tile takes to start playing (sound tiles never do).
      let startMs: number | null = null;
      if (which === 'Video') {
        const hovered = Date.now();
        await waitFor(`${name} tile playing`, `${one}.querySelector('canvas').dataset.drawn === 'moving'`, 10_000);
        startMs = Date.now() - hovered;
      }
      const moving: number[] = [];
      for (const wait of [250, 650, 700]) {
        await sleep(wait);
        moving.push(await exec<number>(`(${signature})(${one}.querySelector('canvas')).h`));
        if (moving.length === 2) await shot(`27b-${name.toLowerCase()}-${which.toLowerCase()}-hover-dark`);
      }
      await exec(`${one}.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }))`);
      await sleep(400);
      const after = await exec<number>(`(${signature})(${one}.querySelector('canvas')).h`);
      tiles[key] = {
        tiles: stills.length,
        blank: stills.filter((s) => s.spread < 3).length,
        blankNames: await exec<string[]>(
          `${TILES}.filter((b) => (${signature})(b.querySelector('canvas')).spread < 3).map((b) => b.textContent)`,
        ),
        different: new Set(stills.map((s) => s.h)).size,
        moved: new Set(moving).size,
        startMs,
        rested: after === rest,
      };
    }
    out['tiles'] = tiles;
    // Sound: a click on an effect and on a filter, then a filter dragged onto the picture clip (its sound takes it).
    const soundNow = (): Promise<string[]> =>
      exec<string[]>(
        `${T}.editor.activeShort().tracks.flatMap((t) => t.items).filter((i) => i.type === 'audio').flatMap((i) => i.effects.map((e) => e.type === 'audio-filter' ? e.params.preset : e.type))`,
      );
    /** Drags a library tile onto a clip on the timeline (the first one, or the one with `item` as its id). */
    const dragTile = async (label: string, item?: string): Promise<void> => {
      const clip = item ? `[data-item-id="${item}"]` : '[data-item-id]';
      await exec(
        `(() => { const dt = new DataTransfer(); const fire = (el, type) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.x + 10, clientY: r.y + r.height / 2 })); }; fire(document.querySelector(${JSON.stringify(`button[aria-label="${label}"]`)}), 'dragstart'); const clip = document.querySelector(${JSON.stringify(clip)}); fire(clip, 'dragover'); fire(clip, 'drop'); })()`,
      );
      await sleep(400);
    };
    const heard: string[][] = [];
    for (const [name, label] of [
      ['Effects', 'Echo sound effect'],
      ['Effects', 'Sound filter Bass boost'],
      ['Effects', 'Sound filter Lo-fi'],
      ['Effects', 'Sound filter Phone call'],
    ] as const) {
      await tab(name);
      await sleep(200);
      await dragTile(label);
      heard.push(await soundNow());
    }
    out['soundStack'] = await exec<string>(
      `(() => { const head = [...document.querySelectorAll('*')].find((e) => !e.children.length && e.textContent.trim() === 'Sound effects'); if (!head) return ''; const box = head.closest('section') ?? head.parentElement.parentElement; box.scrollIntoView({ block: 'end' }); return box.textContent; })()`,
    );
    await sleep(200);
    await shot('27d-sound-effects-inspector-dark');
    out['soundClicks'] = heard;
    out['soundLoudness'] = await exec(`${T}.soundLoudness()`);
    out['soundChanges'] = await exec(`${T}.soundChanges(${T}.editor.activeShort().id)`);
    for (const name of ['Transitions', 'Effects']) {
      await tab(name);
      await sleep(200);
      await side('Video');
    }
    await sleep(300);
    // A transition tile too: a click adds none, dragged onto the start of a clip it goes on.
    const transitionsNow = (): Promise<string[]> =>
      exec<string[]>(`${T}.editor.activeShort().tracks.flatMap((t) => (t.transitions ?? []).map((x) => x.type))`);
    await tab('Transitions');
    await side('Video');
    await sleep(300);
    const none = await transitionsNow();
    await exec(`document.querySelector('button[aria-label="Wipe transition"]').click()`);
    await sleep(300);
    const clicked = await transitionsNow();
    await dragTile('Wipe transition');
    out['transitionDrag'] = { none, clicked, dragged: await transitionsNow() };
    await exec(`${T}.editor.undo()`);
    await tab('Effects');
    await sleep(200);
    // One tab for filters and effects: no Filters tab, no row of group buttons, and the filters come first.
    out['merged'] = {
      tabs: await exec<string[]>(`[...document.querySelectorAll('[aria-label="Library"] [role=tab]')].map((t) => t.textContent.trim())`),
      jumpBar: await exec<boolean>(`!!document.querySelector('nav[aria-label="Jump to a group"]')`),
      first: await exec<string>(`document.querySelector('[data-group]')?.getAttribute('data-group') ?? ''`),
    };
    await shot('27e-effects-dark');
    // A click on a tile puts nothing on the clip; it says to drag it.
    const pictureNow = (): Promise<string[]> =>
      exec<string[]>(
        `${T}.editor.activeShort().tracks.flatMap((t) => t.items).filter((i) => i.type === 'video').flatMap((i) => i.effects.map((e) => e.type === 'filter' ? e.params.preset : e.type))`,
      );
    const had = await pictureNow();
    for (const label of ['Sepia effect', 'Filter Noir']) {
      await exec(`document.querySelector('button[aria-label="${label}"]').click()`);
      await sleep(300);
    }
    (out['merged'] as Record<string, unknown>)['clicked'] = {
      had,
      has: await pictureNow(),
      hints: await exec<number>(`${T}.state().notices.filter((n) => n.text.startsWith('Drag it onto a clip')).length`),
      none: await exec<number>(`document.querySelectorAll('button[aria-label="Remove the filter"]').length`),
    };
    const filtersNow = (): Promise<string[]> =>
      exec<string[]>(
        `${T}.editor.activeShort().tracks.flatMap((t) => t.items).filter((i) => i.type === 'video').flatMap((i) => i.effects.filter((e) => e.type === 'filter').map((e) => e.params.preset))`,
      );
    const applied: string[][] = [];
    for (const label of ['Filter Noir', 'Filter Sunset']) {
      await dragTile(label);
      applied.push(await filtersNow());
    }
    out['filterDrags'] = applied;
    // Dragged onto a clip on the timeline.
    await dragTile('Filter Vivid');
    out['filterDrop'] = await filtersNow();
    out['library'] = await libraryShelves();
    out['studio'] = await studioControls();
    out['tools'] = await editorTools();
    return out;
  };

  /** The home screen after a save: the project as a tile with its picture, and as a row of the list. */
  const homeFlow = async (): Promise<Record<string, unknown>> => {
    devDialogs.projectSave = join(request.dir, 'Home screen test.clip');
    await exec(`${T}.editor.saveProject(false)`);
    devDialogs.projectSave = null;
    await sleep(500);
    await exec(`${T}.editor.closeProject()`);
    await waitFor('home', `document.querySelector('[data-home]')`, 5000);
    await waitFor('project picture', `document.querySelector('[data-recent-grid] img')`, 20_000);
    await sleep(600);
    await shot('29-home-grid-dark');
    const tiles = await exec<number>(`document.querySelectorAll('[data-recent-grid] [data-recent]').length`);
    await exec(`document.querySelector('[aria-label="List view"]').click()`);
    await sleep(500);
    const rows = await exec<number>(`document.querySelectorAll('[data-recent-list] [data-recent]').length`);
    await shot('29-home-list-dark');
    await exec(`document.querySelector('[aria-label="Grid view"]').click()`);
    await sleep(300);
    // The recycle bin: removing a project from the list puts it there, and it can be selected and brought back (or deleted after a question).
    const bin: Record<string, unknown> = {};
    const binCount = (): Promise<number> => exec<number>(`document.querySelectorAll('[data-bin-item]').length`);
    await exec(`document.querySelector('[data-recent] [aria-label="Move to the recycle bin"]').click()`);
    await waitFor('the project in the bin', `document.querySelector('[data-open-bin]')?.textContent.includes('1')`, 5000);
    bin['tilesAfterRemove'] = await exec<number>(`document.querySelectorAll('[data-recent-grid] [data-recent]').length`);
    await exec(`document.querySelector('[data-open-bin]').click()`);
    await waitFor('the bin', `document.querySelector('[data-recycle-bin]')`, 3000);
    await sleep(300);
    bin['items'] = await binCount();
    bin['actionsOff'] = await exec<boolean>(
      `document.querySelector('[data-bin-restore]').disabled && document.querySelector('[data-bin-delete]').disabled`,
    );
    await exec(`document.querySelector('[data-bin-select-all]').click()`);
    await sleep(200);
    bin['actionsOn'] = await exec<boolean>(
      `!document.querySelector('[data-bin-restore]').disabled && !document.querySelector('[data-bin-delete]').disabled`,
    );
    await shot('29-recycle-bin-dark');
    await exec(`document.querySelector('[data-bin-delete]').click()`);
    await sleep(200);
    bin['asks'] = await exec<boolean>(
      `!!document.querySelector('[data-bin-confirm]') && !!document.querySelector('[data-bin-delete-yes]')`,
    );
    await exec(`[...document.querySelectorAll('[data-recycle-bin] button')].find((b) => b.textContent.trim() === 'Keep').click()`);
    await sleep(200);
    bin['keptAfterAsk'] = await binCount();
    await exec(`document.querySelector('[data-bin-restore]').click()`);
    await waitFor('an empty bin', `document.querySelectorAll('[data-bin-item]').length === 0`, 5000);
    await exec(`document.querySelector('[data-bin-back]').click()`);
    await waitFor('the recent list', `document.querySelector('[data-recent-grid] [data-recent]')`, 5000);
    bin['tilesAfterRestore'] = await exec<number>(`document.querySelectorAll('[data-recent-grid] [data-recent]').length`);
    // The light theme, on the home screen and in the editor.
    await exec(`document.documentElement.dataset.theme = 'light'`);
    await sleep(300);
    await shot('29-home-grid-light');
    await exec(`document.querySelector('[data-recent-grid] button').click()`);
    await waitFor('reopened project', `!document.querySelector('[data-home]')`, 5000);
    await sleep(1500);
    await exec(
      `${T}.editor.setMode('timeline'); ${T}.playback.seek(1e6); ${T}.editor.select([document.querySelector('[data-item-id][data-clip-kind=video]').dataset.itemId])`,
    );
    await sleep(700);
    await shot('29-editor-light');
    await exec(`document.documentElement.dataset.theme = 'dark'`);
    return { tiles, rows, picture: true, bin };
  };

  /** My library: the All, Videos and Audio tabs, and the popup behind the plus. */
  const libraryShelves = async (): Promise<Record<string, unknown>> => {
    await exec(
      `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'My library' && b.getAttribute('aria-selected') !== 'true')?.click()`,
    );
    await sleep(300);
    const shelves: Record<string, number> = {};
    for (const name of ['Videos', 'Audio', 'All']) {
      await clickButton(name, '[role=radiogroup][aria-label="Show"]');
      await sleep(200);
      shelves[name] = await exec<number>(`document.querySelectorAll('li[draggable]').length`);
    }
    await shot('28-library-dark');
    await clickButton('Add media');
    await sleep(300);
    const popup = await exec<{ upload: boolean; link: boolean; setup: boolean }>(
      `(() => { const d = document.querySelector('[role=dialog][aria-label="Add media"]'); return { upload: !!d?.querySelector('[data-upload]'), link: !!d?.querySelector('input[aria-label="Link"]'), setup: /set up/i.test(d?.textContent ?? '') }; })()`,
    );
    await shot('28-add-media-dark');
    await exec(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await sleep(200);
    const closed = await exec<boolean>(`!document.querySelector('[role=dialog][aria-label="Add media"]')`);
    return { shelves, popup, closed, all: await exec<number>(`${T}.state().doc.project.media.length`) };
  };

  /** The library that folds away, zooming the canvas, the name over it, the shape tool and alignment. */
  /** Pictures for the product guide: crops of real panels and dialogs, saved as small JPEGs in <dir>/guide. */
  const guideShots = async (): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    const dir = join(request.dir, 'guide');
    await mkdir(dir, { recursive: true });
    const crop = async (name: string, element: string): Promise<void> => {
      await sleep(350);
      const r = await exec<{ x: number; y: number; width: number; height: number } | null>(
        `(() => { const el = ${element}; if (!el) return null; const b = el.getBoundingClientRect(); const x = Math.max(0, Math.floor(b.left)); const y = Math.max(0, Math.floor(b.top)); return { x, y, width: Math.min(Math.ceil(b.width), innerWidth - x), height: Math.min(Math.ceil(b.height), innerHeight - y) }; })()`,
      );
      if (!r || r.width < 20 || r.height < 20) {
        out[name] = 'missing';
        return;
      }
      const image = await wc.capturePage(r);
      const wide = image.getSize().width > 960 ? image.resize({ width: 960, quality: 'best' }) : image;
      await writeFile(join(dir, `${name}.jpg`), wide.toJPEG(82));
      out[name] = wide.getSize();
    };
    const tab = async (label: string): Promise<void> => {
      await exec(`[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === ${JSON.stringify(label)})?.click()`);
      await sleep(500);
    };
    const library = `document.querySelector('[data-library-slide]')?.parentElement`;
    // The notices ("Undid …") that pile up in the corner would be in every picture.
    await exec(
      `(() => { const s = document.createElement('style'); s.textContent = '[aria-live=polite].fixed { display: none !important; }'; document.head.append(s); })()`,
    );
    for (const [name, label] of [
      ['library', 'My library'],
      ['shorts', 'Shorts'],
      ['text', 'Text'],
      ['graphics', 'Graphics'],
      ['effects', 'Effects'],
      ['layouts', 'Layouts'],
    ] as const) {
      await tab(label);
      await crop(name, library);
    }
    for (const [name, label] of [
      ['transitions', 'Transitions'],
      ['music', 'Music'],
    ] as const) {
      await tab(label);
      await crop(name, library);
    }
    await tab('My library');
    await crop('topbar', `document.querySelector('header')`);

    // A menu of the bar at the top, cropped with the bar so it is clear where it comes from.
    const openMenu = async (selector: string): Promise<boolean> => {
      const at = await exec<{ x: number; y: number } | null>(
        `(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
      );
      if (!at) return false;
      wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await sleep(500);
      return exec<boolean>(`!!document.querySelector('[role=menu]')`);
    };
    const menuCrop = `(() => { const m = document.querySelector('[role=menu]'); if (!m) return null; const b = m.getBoundingClientRect(); return { getBoundingClientRect: () => ({ left: 0, top: 0, width: Math.min(innerWidth, b.right + 24), height: b.bottom + 14 }) }; })()`;
    for (const [name, button] of [
      ['filemenu', 'header button:nth-of-type(1)'],
      ['profile', '[aria-label^="Profile:"]'],
    ] as const) {
      if (name === 'filemenu') {
        // The bar's buttons have no labels of their own: File is the one that says so.
        await exec(
          `(() => { const b = [...document.querySelectorAll('header button')].find((x) => x.textContent === 'File'); if (b) b.setAttribute('data-guide-file', ''); })()`,
        );
      }
      let opened = false;
      for (let attempt = 0; attempt < 4 && !opened; attempt++) opened = await openMenu(name === 'filemenu' ? '[data-guide-file]' : button);
      if (opened) await crop(name, menuCrop);
      else out[name] = 'no menu';
      await press({ key: 'Escape', code: 'Escape' });
      await sleep(300);
    }

    // Properties of a sound clip, and of nothing (the canvas).
    await exec(
      `(() => { const a = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => i.type === 'audio'); if (a) ${T}.editor.select([a.id]); })()`,
    );
    await sleep(500);
    await crop('audio', `document.querySelector('[data-inspector]')`);
    await exec(`${T}.editor.select([])`);
    await sleep(500);
    await crop('canvas', `document.querySelector('[data-inspector]')`);

    // A layout: its tab in Properties, and the drawing of frames with its two buttons on the stage.
    {
      const clip = await exec<string | null>(
        `(() => { const v = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && !i.freeze); return v ? v.id : null; })()`,
      );
      if (clip) {
        await exec(`${T}.editor.select([${JSON.stringify(clip)}])`);
        await exec(
          `${T}.editor.commitShort('Guide layout', (s) => ${T}.core.updateItem(s, ${JSON.stringify(clip)}, (it) => ${T}.core.setLayoutMode(it, 'pip', s.canvas, { width: 1920, height: 1080 })))`,
        );
        await sleep(1500);
        await crop('layouttab', `document.querySelector('[data-inspector]')`);
        const region = await exec<string | null>(
          `(() => { const v = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => i.id === ${JSON.stringify(clip)}); return v?.layout?.regions?.[0]?.id ?? null; })()`,
        );
        if (region) {
          await exec(`${T}.layoutEdit.editSourceRects(${JSON.stringify(clip)}, ${JSON.stringify(region)})`);
          await sleep(900);
          await crop('drawframes', `document.querySelector('[data-preview-stage]')`);
          await exec(`${T}.layoutEdit.doneEditingSource()`);
          await sleep(300);
        }
        await exec(`${T}.editor.undo()`);
        await sleep(300);
        await exec(`${T}.editor.select([])`);
      }
    }

    // The phone preview.
    await exec(`document.querySelector('[aria-label="Preview on a phone"]')?.click()`);
    await sleep(900);
    await crop('phone', `document.querySelector('[data-phone-preview]')`);
    await press({ key: 'Escape', code: 'Escape' });
    await sleep(400);

    await crop('timeline', `document.querySelector('[data-timeline-scroller]')?.closest('section')`);
    await exec(
      `(() => { const v = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => i.type === 'video'); if (v) ${T}.editor.select([v.id]); })()`,
    );
    await sleep(500);
    await crop('properties', `document.querySelector('[data-clip-header]')?.closest('section')`);
    await press({ key: 'r', code: 'KeyR', ctrlKey: true });
    await sleep(500);
    await crop('speed', `document.querySelector('[data-speed-dialog]')?.closest('[role=dialog]')?.firstElementChild`);
    await press({ key: 'Escape', code: 'Escape' });
    await sleep(300);
    await exec(`${T}.editor.select([])`);
    for (const [name, dialog, ready] of [
      ['export', 'export', '[role=dialog]'],
      ['system', 'system', '[data-system-info]'],
      ['settings', 'settings', '[role=dialog][aria-label="Settings"]'],
      ['shortcuts', 'shortcuts', '[role=dialog]'],
    ] as const) {
      await exec(`${T}.app.getState().openDialog(${JSON.stringify(dialog)})`);
      await waitFor(name, `document.querySelector('${ready}')`, 6000);
      await sleep(900);
      await crop(name, `document.querySelector('[role=dialog] > div')`);
      if (name === 'settings') {
        // Each section of Settings, cropped as it opens (General is the one it opens on).
        await clickButton('General', '[aria-label="Settings sections"]');
        await sleep(450);
        await crop('general', `document.querySelector('[role=dialog] > div')`);
        for (const [shot, label] of [
          ['access', 'Accessibility'],
          ['performance', 'Performance'],
          ['updates', 'Updates'],
        ] as const) {
          await clickButton(label, '[aria-label="Settings sections"]');
          await sleep(450);
          await crop(shot, `document.querySelector('[role=dialog] > div')`);
        }
      }
      await exec(`${T}.app.getState().openDialog(null)`);
      await sleep(300);
    }
    return out;
  };

  const editorTools = async (): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    const rect = (selector: string): Promise<{ x: number; y: number; width: number; height: number }> =>
      exec(
        `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
      );
    const click = async (selector: string): Promise<void> => {
      await exec(`document.querySelector(${JSON.stringify(selector)}).click()`);
      await sleep(350);
    };
    // The playhead goes back where it was afterwards: later steps drag it from there.
    const playhead = await exec<number>(`${T}.playback.shortTime(${T}.editor.activeShort().id)`);
    await exec(`${T}.editor.setMode('timeline'); ${T}.playback.seek(1e6); ${T}.editor.select([])`);
    await sleep(500);

    // The library: the button under the tools, and a second click on the open tool.
    const layout = (): Promise<{
      stage: number;
      open: number;
      buttonBottom: number;
      height: number;
      trackLeft: number;
      buttonRight: number;
    }> =>
      exec(`(() => {
        const b = document.querySelector('[aria-label="Collapse the library"], [aria-label="Expand the library"]').getBoundingClientRect();
        return {
          stage: Math.round(document.querySelector('[data-preview-stage]').getBoundingClientRect().width),
          open: document.querySelectorAll('[role=tablist][aria-label=Library] [role=tab][aria-selected=true]').length,
          buttonBottom: Math.round(b.bottom), height: window.innerHeight, buttonRight: Math.round(b.right),
          trackLeft: Math.round(document.querySelector('[data-track-id]').getBoundingClientRect().left),
        };
      })()`);
    const shown = await layout();
    await click('[aria-label="Collapse the library"]');
    const collapsed = await layout();
    await shot('27h-library-collapsed-dark');
    await click('[aria-label="Expand the library"]');
    const expanded = await layout();
    const activeTab = '[role=tablist][aria-label=Library] [role=tab][aria-selected=true]';
    const name = await exec<string>(`document.querySelector(${JSON.stringify(activeTab)}).textContent`);
    await click(activeTab);
    const again = await layout();
    await exec(`[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === ${JSON.stringify(name)})?.click()`);
    await sleep(350);
    // Part way through closing and opening, the panel is on its way past the rail: it slides, it doesn't jump.
    const motion = (label: string): Promise<{ at: number; rail: number; width: number; frames: number; worst: number }> =>
      exec(`new Promise((done) => {
        const panel = () => document.querySelector('[data-library-slide]');
        const gaps = []; let last = performance.now(); const start = last; let mid; 
        const tick = (now) => {
          gaps.push(now - last); last = now;
          if (!mid && now - start >= 90 && panel()) {
            const r = panel().getBoundingClientRect();
            mid = { at: Math.round(r.left), width: Math.round(r.width), rail: Math.round(document.querySelector('[role=tablist][aria-label=Library]').parentElement.getBoundingClientRect().right) };
          }
          if (now - start < 320) requestAnimationFrame(tick);
          else done({ ...mid, frames: gaps.length, worst: Math.round(Math.max(0, ...gaps.slice(1))) });
        };
        document.querySelector('[aria-label="${label}"]').click();
        requestAnimationFrame(tick);
      })`);
    const closing = await motion('Collapse the library');
    await sleep(300);
    const opening = await motion('Expand the library');
    await sleep(300);
    out['motion'] = { closing, opening };
    out['library'] = { shown, collapsed, expanded, again, back: await layout() };

    // The Shorts list: no clip counts, a play button, and a short can be dragged onto the timeline. "Create short" on the timeline
    // makes a short from the part between the anchors and leaves you where you were.
    {
      const info = (): Promise<{ id: string; n: number; dur: number; items: number; effects: number; sel: number }> =>
        exec(
          `(() => { const st = ${T}.state(); const s = ${T}.editor.activeShort(); const its = s.tracks.flatMap((t) => t.items); return { id: s.id, n: st.doc.project.shorts.length, dur: ${T}.core.shortDuration(s), items: its.length, effects: its.reduce((n, i) => n + (i.effects ? i.effects.length : 0), 0), sel: st.selection.length }; })()`,
        );
      const a = await info();
      const from = Math.round(a.dur * 0.25);
      const to = Math.round(a.dur * 0.75);
      await exec(`${T}.editor.updateShort(${JSON.stringify(a.id)}, 'Set range', (s) => ${T}.core.withRange(s, ${from}, ${to}))`);
      await exec(`[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Shorts')?.click()`);
      await sleep(500);
      const enabled = await exec<boolean>(`!document.querySelector('button[data-create-from-region]').disabled`);
      await click('button[data-create-from-region]');
      await sleep(500);
      const b = await info();
      const made = await exec<{ id: string; dur: number; range: boolean; items: number; effects: number }>(
        `(() => { const shorts = ${T}.state().doc.project.shorts; const s = shorts[shorts.findIndex((x) => x.id === ${JSON.stringify(a.id)}) + 1]; const its = s.tracks.flatMap((t) => t.items); return { id: s.id, dur: ${T}.core.shortDuration(s), range: !!s.range, items: its.length, effects: its.reduce((n, i) => n + (i.effects ? i.effects.length : 0), 0) }; })()`,
      );
      const rows = await exec<{ count: number; clipWords: boolean; play: number }>(
        `(() => { const li = [...document.querySelectorAll('li[draggable=true]')]; return { count: li.length, clipWords: li.some((x) => /\\bclips?\\b/.test(x.textContent)), play: li.filter((x) => x.querySelector('button[aria-label="Play"]')).length }; })()`,
      );
      await shot('30-shorts-list-dark');
      // Drag the new short onto the timeline of the first one.
      await exec(
        `(() => { const dt = new DataTransfer(); dt.setData('application/x-clipper-short', ${JSON.stringify(made.id)}); const sc = document.querySelector('[data-timeline-scroller]'); const r = sc.getBoundingClientRect(); const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }; sc.dispatchEvent(new DragEvent('dragover', at)); sc.dispatchEvent(new DragEvent('drop', at)); })()`,
      );
      await sleep(500);
      const c = await info();
      // The play button starts that short and the same button pauses it.
      await exec(
        `[...document.querySelectorAll('li[draggable=true]')][${T}.state().doc.project.shorts.findIndex((x) => x.id === ${JSON.stringify(a.id)})].querySelector('button[aria-label="Play"]').click()`,
      );
      await sleep(1200);
      const playing = await exec<boolean>(`${T}.playback.usePlayback.getState().playing`);
      // It plays in the phone preview window (the same one as the Preview button), so the short is seen as it will look on a phone.
      const popup = await exec<boolean>(`!!document.querySelector('[data-phone-preview]')`);
      await shot('30b-shorts-play-popup-dark');
      await exec(
        `[...document.querySelectorAll('li[draggable=true]')][${T}.state().doc.project.shorts.findIndex((x) => x.id === ${JSON.stringify(a.id)})].querySelector('button[aria-label="Pause"]').click()`,
      );
      await sleep(300);
      const paused = await exec<boolean>(`!${T}.playback.usePlayback.getState().playing`);
      await exec(`document.querySelector('button[aria-label="Close the preview (Esc)"]')?.click()`);
      await sleep(400);
      const popupClosed = await exec<boolean>(`!document.querySelector('[data-phone-preview]')`);
      for (let i = 0; i < 3; i++) await exec(`${T}.editor.undo()`);
      await sleep(300);
      const d = await info();
      await exec(`[...document.querySelectorAll('[role=tab]')].find((x) => x.textContent === ${JSON.stringify(name)})?.click()`);
      await sleep(350);
      out['shorts'] = { a, b, c, d, made, rows, enabled, playing, paused, from, to, popup, popupClosed };
    }

    // This round: Frame properties, In/Out anchors, row heights, accessibility, the product guide, dragging text onto the canvas.
    {
      const v2: Record<string, unknown> = {};
      await exec(`${T}.editor.setMode('timeline')`);
      await exec(`${T}.editor.select([])`);
      await exec(
        `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Properties' && b.getAttribute('aria-selected') !== 'true')?.click()`,
      );
      await sleep(600);
      v2['frame'] = await exec(
        `(() => ({ sizeBoxes: document.querySelectorAll('[data-size-boxes] input').length, switches: document.querySelectorAll('[data-guides-section] [role=switch]').length, topBoxes: document.querySelectorAll('header [data-size-boxes]').length, labelCut: [...document.querySelectorAll('[data-size-boxes] *, [data-guides-section] *')].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow === 'hidden' && e.children.length === 0 && e.textContent.trim().length > 0) }))()`,
      );
      // A guide switch draws lines on the preview.
      await exec(`document.querySelector('[data-guides-section] [role=switch]')?.click()`);
      await sleep(300);
      v2['guideDrawn'] = await exec(`!!document.querySelector('[data-guides] line, [data-guides] rect, [data-guides] path')`);
      await exec(`document.querySelector('[data-guides-section] [role=switch]')?.click()`);
      await sleep(200);
      v2['guideGone'] = await exec(`!document.querySelector('[data-guides] line')`);
      await shot('31-frame-properties');

      // In / Out move the yellow anchors to the playhead.
      await exec(`${T}.playback.seek(1e6)`);
      await sleep(200);
      await exec(`document.querySelector('[data-anchor-in]')?.click()`);
      await exec(`${T}.playback.seek(3e6)`);
      await sleep(200);
      await exec(`document.querySelector('[data-anchor-out]')?.click()`);
      await sleep(300);
      v2['anchors'] = await exec(`${T}.core.shortRange(${T}.editor.activeShort())`);
      await exec(`${T}.editor.undo(); ${T}.editor.undo()`);
      await sleep(200);

      // Row heights are kept within limits and rows have a handle.
      v2['rowHandles'] = await exec(`document.querySelectorAll('[data-row-resizer]').length`);
      v2['rowHeights'] = await exec(
        `(() => { const st = ${T}.rowHeights.useRowHeights.getState(); st.set('x', 900); const hi = ${T}.rowHeights.useRowHeights.getState().heights.x; st.set('x', 1); const lo = ${T}.rowHeights.useRowHeights.getState().heights.x; return { hi, lo }; })()`,
      );

      // Accessibility choices reach the page.
      await exec(`${T}.accessibility.setAccessibility({ colourVision: 'mono', contrast: true, reduceMotion: true, focusRing: true })`);
      await sleep(200);
      v2['a11y'] = await exec(
        `(() => { const r = document.documentElement; return { cvd: r.dataset.cvd, contrast: r.dataset.contrast, motion: r.dataset.reduceMotion, ring: r.dataset.focusRing, filter: getComputedStyle(r).filter, zoom: typeof window.clipper.app.setZoom }; })()`,
      );
      await exec(`${T}.accessibility.setAccessibility({ colourVision: 'none', contrast: false, reduceMotion: false, focusRing: false })`);

      // The product guide opens from Help and lists its topics.
      await exec(`${T}.app.getState().openDialog('guide')`);
      await sleep(400);
      v2['guide'] = await exec(
        `(() => ({ open: !!document.querySelector('[data-product-guide]'), topics: document.querySelectorAll('[data-guide-topic]').length, cards: document.querySelectorAll('[data-guide-cards] > div').length, search: !!document.querySelector('[data-guide-search]') }))()`,
      );
      await shot('32-product-guide');
      await exec(`document.querySelector('[data-guide-topic=timeline]')?.click()`);
      await sleep(200);
      v2['guideTopic'] = await exec(
        `document.querySelector('[data-guide-cards]')?.textContent.includes('Move a clip to another row') ?? false`,
      );
      // Searching finds cards in any topic; the picture of something dragged is shown for what is dragged.
      await exec(
        `(() => { const i = document.querySelector('[data-guide-search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'speed'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      );
      await sleep(300);
      v2['guideSearch'] = await exec(
        `(() => ({ count: document.querySelectorAll('[data-guide-card]').length, label: document.querySelector('[data-guide-count]')?.textContent ?? '', speedCard: document.querySelector('[data-guide-cards]')?.textContent.includes('Speed or duration') ?? false }))()`,
      );
      await shot('32-product-guide-search');
      await exec(
        `(() => { const i = document.querySelector('[data-guide-search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'zzzzqq'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      );
      await sleep(200);
      v2['guideNone'] = await exec(`document.querySelectorAll('[data-guide-card]').length`);
      await exec(
        `(() => { const i = document.querySelector('[data-guide-search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-guide-topic=effects]')?.click(); })()`,
      );
      await sleep(250);
      v2['guideDrag'] = await exec(`document.querySelectorAll('[data-guide-drag]').length`);
      await exec(`${T}.app.getState().openDialog(null)`);
      await sleep(200);
      // Speed/Duration: Ctrl+R opens it for the selected clip and 200% halves the clip.
      await exec(
        `(() => { const v = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && !i.freeze); if (v) ${T}.editor.select([v.id]); })()`,
      );
      await sleep(300);
      const speedBefore = await exec<{ id: string; speed: number; length: number } | null>(
        `(() => { const v = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => i.id === ${T}.editor.useEditor.getState().selection[0]); return v ? { id: v.id, speed: v.speed, length: ${T}.core.itemEnd(v) - v.start } : null; })()`,
      );
      await press({ key: 'r', code: 'KeyR', ctrlKey: true });
      await sleep(400);
      const speedOpen = await exec<boolean>(`!!document.querySelector('[data-speed-dialog]')`);
      await exec(
        `(() => { const i = document.querySelector('[data-speed-percent]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '200'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      );
      await sleep(200);
      await exec(`document.querySelector('[data-speed-ok]')?.click()`);
      await sleep(400);
      const speedAfter = await exec<{ speed: number; length: number } | null>(
        `(() => { const v = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => i.id === ${JSON.stringify(speedBefore?.id ?? '')}); return v ? { speed: v.speed, length: ${T}.core.itemEnd(v) - v.start } : null; })()`,
      );
      v2['speed'] = {
        open: speedOpen,
        before: speedBefore,
        after: speedAfter,
        closed: await exec(`!document.querySelector('[data-speed-dialog]')`),
      };
      await exec(`${T}.editor.undo()`);
      await sleep(200);
      await exec(`${T}.editor.select([])`);

      // The language setting changes the menus and buttons, and goes back.
      await exec(`${T}.i18n.setLanguage('es')`);
      await sleep(400);
      const spanish = await exec<{ tab: boolean; settings: boolean; lang: string }>(
        `(() => ({ tab: [...document.querySelectorAll('[role=tab]')].some((b) => b.textContent === 'Mi biblioteca'), settings: [...document.querySelectorAll('button')].some((b) => /Ajustes/.test(b.textContent ?? '')), lang: document.documentElement.lang }))()`,
      );
      await exec(`${T}.i18n.setLanguage('en')`);
      await sleep(300);
      v2['language'] = spanish;

      // Help → System info lists this PC's parts.
      await exec(`${T}.app.getState().openDialog('system')`);
      await waitFor('system info', `document.querySelector('[data-system-info]')?.textContent?.includes('Memory')`, 8000);
      v2['system'] = await exec(
        `(() => { const t = document.querySelector('[data-system-info]').textContent; return { memory: t.includes('Memory'), cpu: /processor|cpu/i.test(t), os: /windows/i.test(t), length: t.length }; })()`,
      );
      await exec(`${T}.app.getState().openDialog(null)`);
      await sleep(200);
      v2['guideShots'] = await guideShots();

      // The top bar: Profile is a plain menu like File; the project name is renamed in place, saved with the tick.
      {
        const bar: Record<string, unknown> = {};
        bar['profilePlain'] = await exec<boolean>(
          `(() => { const p = document.querySelector('[aria-label^="Profile:"]'); const f = [...document.querySelectorAll('header button')].find((b) => b.textContent === 'File'); return !!p && !!f && p.textContent.trim() === 'Profile' && p.querySelectorAll('svg, span').length === 0 && p.className === f.className; })()`,
        );
        bar['pencil'] = await exec<number>(`document.querySelectorAll('[data-project-name] svg').length`);
        await exec(`document.querySelector('[data-project-name]').click()`);
        await waitFor('the name box', `document.querySelector('[data-project-name-input]')`, 3000);
        bar['tick'] = await exec<boolean>(`!!document.querySelector('[data-project-name-confirm]')`);
        await shot('31b-rename-dark');
        await exec(
          `(() => { const i = document.querySelector('[data-project-name-input]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Ticked name'); i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-project-name-confirm]').click(); })()`,
        );
        await sleep(400);
        bar['name'] = await exec<string>(`${T}.state().doc.project.name`);
        bar['closed'] = await exec<boolean>(
          `!document.querySelector('[data-project-name-input]') && !!document.querySelector('[data-project-name]')`,
        );
        await exec(`${T}.editor.undo()`);
        await sleep(300);
        v2['topbar'] = bar;
      }

      // A text tile dragged onto the preview lands where it is let go.
      await exec(`${T}.editor.select([])`);
      await exec(
        `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Text' && b.getAttribute('aria-selected') !== 'true')?.click()`,
      );
      await sleep(700);
      const before = await exec<number>(
        `${T}.editor.activeShort().tracks.reduce((n, t) => n + t.items.filter((i) => i.type === 'text').length, 0)`,
      );
      await exec(
        `(() => { const tile = document.querySelector('button[draggable=true]'); const dt = new DataTransfer(); tile.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt })); const c = document.querySelector('canvas[data-preview]'); const r = c.getBoundingClientRect(); const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + r.width * 0.25, clientY: r.top + r.height * 0.75 }; c.dispatchEvent(new DragEvent('dragover', at)); c.dispatchEvent(new DragEvent('drop', at)); })()`,
      );
      await sleep(500);
      v2['dropText'] = await exec(
        `(() => { const s = ${T}.editor.activeShort(); const items = s.tracks.flatMap((t) => t.items).filter((i) => i.type === 'text'); const last = items[items.length - 1]; return { count: items.length, x: last?.transform.x, y: last?.transform.y }; })()`,
      );
      (v2['dropText'] as Record<string, unknown>)['before'] = before;
      await exec(`${T}.editor.undo()`);

      // Properties and the library squeezed to their narrowest: nothing may stick out past the panel or be cut without "…".
      /** What sticks out of a side panel or is cut off in it: a box past the edge it is clipped by, or text cut with no "…". */
      const scan = (side: 'right' | 'left'): Promise<string[]> =>
        exec<string[]>(
          `(() => {
            const panel = ${side === 'right' ? "document.querySelector('[data-inspector]')" : "document.querySelector('[data-library-slide]')"};
            if (!panel) return ['no panel'];
            const box = panel.getBoundingClientRect();
            const bad = [];
            for (const el of panel.querySelectorAll('*')) {
              const r = el.getBoundingClientRect();
              if (!r.width || !r.height) continue;
              const cs = getComputedStyle(el);
              if (cs.position === 'fixed' || cs.visibility === 'hidden' || cs.display === 'none') continue;
              if (el.closest('[data-keep-out],[class*=overflow-x-auto],[class*=overflow-x-scroll],svg,canvas')) continue;
              // The nearest ancestor that clips sideways (or the panel itself) is what the box has to stay inside.
              let clip = panel;
              for (let p = el.parentElement; p && p !== panel; p = p.parentElement) {
                const o = getComputedStyle(p).overflowX;
                if (o !== 'visible') { clip = p; break; }
              }
              const edge = clip.getBoundingClientRect();
              const tag = '<' + el.tagName.toLowerCase() + '> ' + ((el.children.length === 0 ? el.textContent : '') || el.getAttribute('aria-label') || '').trim().slice(0, 30);
              if (r.right > edge.right + 1.5 && r.left < edge.right) {
                // Only the outermost box that sticks out is named (the things inside it come along with it).
                const parent = el.parentElement;
                const pr = parent && parent !== clip ? parent.getBoundingClientRect() : null;
                if (!pr || pr.right <= edge.right + 1.5) bad.push('past edge by ' + Math.round(r.right - edge.right) + 'px (box ' + Math.round(r.width) + 'px in ' + Math.round(edge.width) + 'px): ' + tag + ' ' + String(el.className).slice(0, 90));
              }
              else if (el.children.length === 0 && el.textContent.trim() && el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis' && cs.overflowX !== 'visible') bad.push('cut text: ' + tag);
            }
            return bad.slice(0, 12);
          })()`,
        );
      const narrow: Record<string, string[]> = {};
      await dragElement('[aria-label="Resize properties"]', 400, 0);
      await sleep(400);
      narrow['width'] = [
        String(await exec<number>(`document.querySelector('[aria-label="Resize properties"]').getBoundingClientRect().right`)),
      ];
      const kinds = await exec<string[]>(`[...new Set(${T}.editor.activeShort().tracks.flatMap((t) => t.items).map((i) => i.type))]`);
      narrow['none'] = (await exec(`${T}.editor.select([])`), await sleep(300), await scan('right'));
      for (const kind of kinds) {
        await exec(
          `(() => { const i = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => i.type === ${JSON.stringify(kind)}); if (i) ${T}.editor.select([i.id]); })()`,
        );
        await sleep(500);
        narrow[kind] = await scan('right');
      }
      await shot('34-properties-narrow');
      await exec(`${T}.editor.select([])`);
      await dragElement('[aria-label="Resize properties"]', -400, 0);
      await dragElement('[aria-label="Resize library"]', -500, 0);
      await sleep(400);
      for (const tabName of ['My library', 'Shorts', 'Text', 'Graphics', 'Effects', 'Layouts', 'Music']) {
        await exec(`[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === ${JSON.stringify(tabName)})?.click()`);
        await sleep(450);
        narrow['library:' + tabName] = await scan('left');
      }
      await shot('34-library-narrow');
      await dragElement('[aria-label="Resize library"]', 100, 0);
      await exec(`[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'My library')?.click()`);
      v2['narrow'] = narrow;

      // An empty short scrolled to the far right keeps its row labels and its row lines.
      const keep = await exec<string>(`${T}.state().activeShortId`);
      const empty = await exec<string>(`${T}.editor.addShort()`);
      await sleep(600);
      if (empty) {
        await exec(`${T}.editor.setActiveShort(${JSON.stringify(empty)})`);
        await sleep(600);
        v2['emptyScroll'] = await exec(
          `(async () => { const sc = document.querySelector('[data-timeline-scroller]'); const out = []; for (const to of [0.5, 1]) { sc.scrollLeft = (sc.scrollWidth - sc.clientWidth) * to; await new Promise((r) => setTimeout(r, 250)); const box = sc.getBoundingClientRect(); const heads = [...sc.querySelectorAll('[data-track-id]')].map((h) => h.getBoundingClientRect()); const ruler = sc.querySelector('[data-ruler]')?.getBoundingClientRect(); out.push({ at: to, left: sc.scrollLeft, heads: heads.length, headsOk: heads.every((r) => Math.abs(r.left - box.left) < 2), lanesOk: [...sc.querySelectorAll('[data-lane]')].every((l) => l.getBoundingClientRect().right >= box.left + sc.clientWidth - 2) }); } return out; })()`,
        );
        await shot('33-empty-timeline-scrolled');
        await exec(`${T}.editor.setActiveShort(${JSON.stringify(keep)})`);
        await exec(`${T}.editor.deleteShort(${JSON.stringify(empty)})`);
        await sleep(300);
      }
      out['v2'] = v2;
    }

    // Zoom with the wheel about the pointer, then back to fit.
    const zoom = (): Promise<number> => exec<number>(`Number(document.querySelector('[data-preview-stage]').dataset.zoom)`);
    const before = await rect('canvas[data-preview]');
    const at = { x: before.x + before.width * 0.25, y: before.y + before.height * 0.3 };
    await exec(
      `document.querySelector('[data-preview-stage]').dispatchEvent(new WheelEvent('wheel', { deltaY: -400, clientX: ${at.x}, clientY: ${at.y}, bubbles: true, cancelable: true }))`,
    );
    await sleep(400);
    const after = await rect('canvas[data-preview]');
    const zoomed = await zoom();
    await shot('27i-canvas-zoomed-dark');
    await click('[data-reset-view]');
    out['zoom'] = {
      zoomed,
      grew: after.width / before.width,
      under: [(at.x - after.x) / after.width, (at.y - after.y) / after.height],
      reset: await zoom(),
      button: await exec<boolean>(`!!document.querySelector('[data-reset-view]')`),
    };

    // The name over the canvas opens the canvas settings, and renames the short.
    const shortName = (): Promise<string> => exec<string>(`${T}.editor.activeShort().name`);
    const had = await shortName();
    await exec(`${T}.editor.select([${T}.editor.activeShort().tracks.flatMap((t) => t.items)[0].id])`);
    await sleep(250);
    await click('[data-short-name] button');
    const selected = await exec<number>(`${T}.state().selection.length`);
    await exec(`document.querySelector('[data-short-name] button').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await sleep(300);
    await exec(
      `(() => { const i = document.querySelector('input[aria-label="Rename this short"]'); i.value = 'Renamed here'; i.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); })()`,
    );
    await sleep(300);
    out['name'] = { selected, renamed: await shortName() };
    await exec(`${T}.editor.undo()`);
    (out['name'] as Record<string, unknown>)['undone'] = (await shortName()) === had;

    // The shape tool: pick a circle, draw it, widen it by its right side, then align it.
    const shape = (): Promise<{ kind: string; shape: string; w: number; h: number; x: number; y: number; canvas: number } | null> =>
      exec(`(() => {
        const short = ${T}.editor.activeShort();
        const it = short.tracks.flatMap((t) => t.items).find((i) => ${T}.state().selection.includes(i.id));
        return it?.card ? { kind: it.card.kind, shape: it.card.data.shape, w: it.card.data.width, h: it.card.data.height, x: it.transform.x, y: it.transform.y, canvas: short.canvas.width } : null;
      })()`);
    await exec(
      `document.querySelector('[aria-label="Add a shape"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`,
    );
    await sleep(300);
    await shot('27i-shape-menu-dark');
    await click('[role=menu] [aria-label="Circle"]');
    const picture = await rect('canvas[data-preview]');
    const layer = await rect('[data-shape-draw]');
    const fx = (f: number): number => (picture.x + picture.width * f - layer.x) / layer.width;
    const fy = (f: number): number => (picture.y + picture.height * f - layer.y) / layer.height;
    await dragOn('[data-shape-draw]', fx(0.2), fy(0.3), fx(0.6), fy(0.5));
    const drawn = await shape();
    await shot('27j-shape-drawn-dark');
    const handle = await rect('[data-handle="size-right"]');
    await dragElement('[data-handle="size-right"]', Math.round(picture.width * 0.2), 0);
    const resized = await shape();
    const handleAfter = await rect('[data-handle="size-right"]');
    const align = async (label: string): Promise<{ x: number; y: number }> => {
      await click(`[aria-label="${label}"]`);
      const s = (await shape())!;
      return { x: s.x, y: s.y };
    };
    out['shape'] = {
      drawn,
      resized,
      handleMoved: Math.round(handleAfter.x - handle.x),
      pointerMoved: Math.round(picture.width * 0.2),
      left: await align('Align left'),
      right: await align('Align right'),
      centre: await align('Align centre'),
      top: await align('Align top'),
      sections: await exec<string[]>(`[...document.querySelectorAll('[data-section]')].map((s) => s.dataset.section)`),
    };
    await shot('27k-shape-properties-dark');
    // Undo the four alignments, the resize and the shape itself.
    for (let i = 0; i < 6; i++) await exec(`${T}.editor.undo()`);
    await exec(`${T}.editor.select([])`);
    await sleep(300);

    // The "+" beside the timecode adds a row; an effect held over a clip lights the clip and its row.
    const tracks = (): Promise<number> => exec<number>(`${T}.editor.activeShort().tracks.length`);
    const had2 = await tracks();
    await exec(
      `document.querySelector('[aria-label="Add a row"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))`,
    );
    await sleep(300);
    await exec(`[...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent === 'New video layer')?.click()`);
    await sleep(300);
    const added = (await tracks()) - had2;
    await exec(`${T}.editor.undo()`);
    await sleep(300);
    await exec(
      `(() => { const clip = document.querySelector('[data-item-id][data-clip-kind=video]'); const dt = new DataTransfer(); dt.setData('application/x-clipper-effect', 'invert'); const r = clip.getBoundingClientRect(); clip.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.x + 20, clientY: r.y + r.height / 2 })); })()`,
    );
    await sleep(500);
    const glow = await exec<{ clip: number; row: number }>(
      `({ clip: document.querySelectorAll('[data-item-id][data-drop-target]').length, row: document.querySelectorAll('[data-lane-drop]').length })`,
    );
    await shot('27l-drop-glow-dark');
    await exec(
      `document.querySelector('[data-timeline-scroller]').dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null }))`,
    );
    await sleep(300);
    out['timeline'] = {
      bar: await exec<{ over: number; name: number }>(
        `(() => { const b = document.querySelector('[data-timeline-toolbar]'); return { over: b.scrollWidth - b.clientWidth, name: Math.round(b.firstElementChild.getBoundingClientRect().width) }; })()`,
      ),
      added,
      glow,
      after: await exec<number>(`document.querySelectorAll('[data-drop-target], [data-lane-drop]').length`),
      kinds: await exec<string[]>(`[...new Set([...document.querySelectorAll('[data-clip-kind]')].map((c) => c.dataset.clipKind))].sort()`),
    };
    await exec(`${T}.playback.seek(${playhead})`);
    await sleep(300);
    return out;
  };

  /** The colour tools (added as effects, each with its own controls), blend mode, speed ramp and copy/paste, on the first clip. */
  const studioControls = async (): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    const clips = `${T}.editor.activeShort().tracks.flatMap((t) => t.items).filter((i) => i.type === 'video')`;
    await exec(
      `${T}.editor.commitShort('Clear effects', (s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, items: t.items.map((i) => (i.type === 'video' ? { ...i, effects: [] } : i)) })) }))`,
    );
    const first = await exec<{ id: string; short: string; at: number }>(
      `(() => { const c = ${clips}[0]; return { id: c.id, short: ${T}.editor.activeShort().id, at: c.start + Math.min(500000, c.duration / 2) }; })()`,
    );
    await exec(`${T}.editor.select(['${first.id}'])`);
    await sleep(300);
    // No colour controls until a colour tool is on the clip; added in any order, they run in the same one.
    const panels = (): Promise<string[]> =>
      exec(`[...document.querySelectorAll('[data-colour]')].map((el) => el.getAttribute('data-colour'))`);
    out['bare'] = (await panels()).length;
    for (const type of ['colour-lut', 'colour-curves', 'colour-correction', 'colour-hsl', 'colour-wheels']) {
      await exec(`${T}.editor.addEffectTo('${type}', 0, '${first.id}')`);
      await sleep(200);
    }
    out['added'] = await exec(`${clips}[0].effects.map((e) => e.type)`);
    out['panels'] = await panels();
    const still = (): Promise<number[]> => exec<number[]>(`${T}.stillMean('${first.short}', ${first.at})`);
    const params = (tool: string): Promise<Record<string, number | string> | null> =>
      exec(`${clips}[0].effects.find((e) => e.type === 'colour-${tool}')?.params ?? null`);
    const click = async (selector: string): Promise<void> => {
      await exec(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: 'center' }); el.click(); })()`,
      );
      await sleep(200);
    };
    const reset = (name: string): Promise<void> => click(`button[aria-label="Reset ${name}"]`);
    const key = async (tool: string, label: string, name: string): Promise<void> => {
      await exec(
        `(() => { const el = document.querySelector('[data-colour="colour-${tool}"] [role=slider][aria-label="${label}"]'); el.scrollIntoView({ block: 'center' }); el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: '${name}', bubbles: true })); })()`,
      );
      await sleep(250);
    };
    const choose = async (label: string, value: string): Promise<void> => {
      await exec(
        `(() => { const el = document.querySelector('select[aria-label="${label}"]'); el.scrollIntoView({ block: 'center' }); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, '${value}'); el.dispatchEvent(new Event('change', { bubbles: true })); })()`,
      );
      await sleep(350);
    };
    const reveal = async (selector: string): Promise<void> => {
      await exec(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
      await sleep(200);
    };

    const plain = await still();
    await key('correction', 'Exposure', 'End');
    const brighter = await still();
    await key('correction', 'Exposure', 'Home');
    const darker = await still();
    await reset('Colour correction');
    await key('correction', 'Saturation', 'Home');
    const grey = await still();
    await reveal('[data-colour="colour-correction"] [role=slider][aria-label="Exposure"]');
    await shot('28a-colour-correction-dark');
    await reset('Colour correction');
    out['sliders'] = { plain, brighter, darker, grey, reset: await still() };

    await reveal('svg[data-curve]');
    await dragElement('svg[data-curve]', 0, 45);
    out['curve'] = { stored: (await params('curves'))?.['curveRgb'], mean: await still() };
    await shot('28b-colour-curves-dark');
    await reset('Curves');

    await reveal('[data-wheel="Shadows"]');
    await dragElement('[data-wheel="Shadows"]', 40, 0);
    out['wheel'] = { x: (await params('wheels'))?.['liftX'], mean: await still() };
    await shot('28c-colour-wheels-dark');
    await reset('Colour wheels');

    await click('[data-colour="colour-hsl"] [role=radio][aria-label="Blue"]');
    await key('hsl', 'Blue saturation', 'Home');
    out['hsl'] = (await params('hsl'))?.['hsl_blue_s'];
    await shot('28d-colour-hsl-dark');
    await reset('HSL');

    const cube = ['TITLE "Inverted"', 'LUT_3D_SIZE 2', '1 1 1', '0 1 1', '1 0 1', '0 0 1', '1 1 0', '0 1 0', '1 0 0', '0 0 0'].join('\\n');
    await exec(
      `(() => { const input = document.querySelector('input[aria-label="LUT file"]'); const dt = new DataTransfer(); dt.items.add(new File([\`${cube}\`], 'invert.cube')); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`,
    );
    await sleep(700);
    out['lut'] = { name: (await params('lut'))?.['lutName'], mean: await still() };
    await reveal('input[aria-label="LUT file"] + button');
    await shot('28e-colour-lut-dark');
    await reset('LUT');

    // Holding the eye shows the preview without the colour work; letting go brings it back.
    const shows = (): Promise<number> =>
      exec(
        `(async () => { const k = document.querySelector('canvas[data-preview]') ?? [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0]; const r = k.getBoundingClientRect(); return JSON.stringify([r.x, r.y, r.width, r.height]); })()`,
      ).then(async (box) => {
        const [x, y, width, height] = JSON.parse(box as unknown as string) as [number, number, number, number];
        const image = await wc.capturePage({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
        const data = image.toBitmap();
        let sum = 0;
        for (let n = 0; n < data.length; n += 4) sum += data[n]! + data[n + 1]! + data[n + 2]!;
        return Math.round((sum / (data.length / 4)) * 10) / 10;
      });
    const eye = (type: string): Promise<unknown> =>
      exec(
        `document.querySelector('button[aria-label="Hold to see the original"]').dispatchEvent(new PointerEvent('${type}', { bubbles: true, button: 0 }))`,
      );
    await key('correction', 'Exposure', 'Home');
    await sleep(500);
    const graded = await shows();
    await eye('pointerdown');
    await sleep(600);
    const held = await shows();
    await eye('pointerup');
    await sleep(600);
    out['compare'] = { graded, held, released: await shows() };
    await reset('Colour correction');

    await click('button[aria-label="Auto correct"]');
    await sleep(1500);
    out['auto'] = await params('correction');
    await reset('Colour correction');

    // Over a mid-grey background, multiply and screen have exact answers.
    const paint = (colour: string): Promise<void> =>
      exec(`${T}.editor.commitShort('Background', (s) => ({ ...s, canvas: { ...s.canvas, background: '${colour}' } }))`);
    const was = await exec<string>(`${T}.editor.activeShort().canvas.background`);
    await paint('#808080');
    const blend: Record<string, unknown> = {};
    for (const mode of ['multiply', 'screen', 'difference']) {
      await choose('Blend mode', mode);
      blend[mode] = await still();
    }
    blend['effects'] = await exec(`${clips}[0].effects.map((e) => e.type)`);
    await choose('Blend mode', 'normal');
    blend['normal'] = await still();
    await paint(was);
    out['blend'] = blend;
    out['blendOff'] = await exec(`${clips}[0].effects.map((e) => e.type)`);

    const before = await exec<number>(`${clips}.length`);
    await choose('Speed ramp', 'hero');
    out['ramp'] = { before, after: await exec<number>(`${clips}.length`), speeds: await exec(`${clips}.map((c) => c.speed)`) };
    // The first piece gets a colour and an effect; the others get both from it.
    const piece = await exec<string>(`${clips}.sort((a, b) => a.start - b.start)[0].id`);
    await exec(`${T}.editor.select(['${piece}'])`);
    await sleep(300);
    await key('correction', 'Contrast', 'End');
    await exec(`${T}.editor.addEffectTo('sepia', 0, '${piece}')`);
    await sleep(200);
    await exec(
      `document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC', key: 'c', ctrlKey: true, altKey: true, bubbles: true }))`,
    );
    const second = await exec<string>(`${clips}.sort((a, b) => a.start - b.start)[1].id`);
    await exec(`${T}.editor.select(['${second}'])`);
    await exec(`${T}.editor.pasteEffects()`);
    await sleep(250);
    out['pasted'] = await exec(`${clips}.find((c) => c.id === '${second}').effects.map((e) => e.type)`);
    await exec(`${T}.editor.select(['${piece}'])`);
    await sleep(250);
    await click('button[aria-label="Use this colour on every clip"]');
    out['everyClip'] = await exec(
      `${clips}.filter((c) => c.effects.some((e) => e.type === 'colour-correction')).length === ${clips}.length`,
    );
    await shot('28f-colour-every-clip-dark');

    // Dropped on one of two picked clips, an effect goes on both.
    await exec(
      `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Effects' && b.getAttribute('aria-selected') !== 'true')?.click()`,
    );
    await exec(`[...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === 'Video').click()`);
    await sleep(300);
    const two = await exec<string[]>(`${clips}.sort((a, b) => a.start - b.start).slice(0, 2).map((i) => i.id)`);
    await exec(`${T}.editor.select(${JSON.stringify(two)})`);
    await sleep(200);
    await exec(
      `(() => { const dt = new DataTransfer(); const fire = (el, type) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.x + 10, clientY: r.y + r.height / 2 })); }; fire(document.querySelector('button[aria-label="Invert effect"]'), 'dragstart'); const clip = document.querySelector('[data-item-id="${two[0]}"]'); fire(clip, 'dragover'); fire(clip, 'drop'); })()`,
    );
    await sleep(400);
    out['together'] = await exec<number>(`${clips}.filter((c) => c.effects.some((e) => e.type === 'invert')).length`);

    // A clean-up tool on the sound: its copy is made in the background and Properties says when it is ready.
    const sound = await exec<string>(`${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => i.type === 'audio').id`);
    await exec(`${T}.editor.select(['${sound}'])`);
    await exec(`${T}.editor.addSoundEffect('auto-gain', 0, '${sound}')`);
    await waitFor('cleaned copy', `/ready|Failed/.test(document.querySelector('p[data-cleanup]')?.textContent ?? '')`, 60_000);
    out['cleanup'] = await exec<string>(`document.querySelector('p[data-cleanup]').textContent`);
    await reveal('p[data-cleanup]');
    await shot('28g-sound-cleanup-dark');
    await exec(`${T}.editor.undo()`);
    return out;
  };

  const importFlow = async (): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    const make = async (name: string): Promise<string> => {
      const file = join(request.dir, name);
      await runProcess(ffmpegPath(), [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1280x720:rate=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440',
        '-t',
        '90',
        '-c:v',
        'mpeg2video',
        '-q:v',
        '8',
        '-c:a',
        'mp2',
        file,
      ]);
      return file;
    };
    const files = {
      a: await make('slow-a.mpg'),
      b: await make('slow-b.mpg'),
      c: await make('slow-c.mpg'),
      d: await make('slow-d.mpg'),
      e: await make('slow-e.mpg'),
    };
    const cacheFolders = async (): Promise<number> => (await readdir(cacheDir()).catch(() => [])).length;
    const rows = (): Promise<Array<{ name: string; status: string; value: number | null; cancelling: boolean }>> =>
      exec(`[...document.querySelectorAll('[data-import]')].map((li) => ({ name: li.getAttribute('data-import'), status: li.querySelector('[data-import-status]')?.textContent ?? '',
        value: li.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow') == null ? null : Number(li.querySelector('[role=progressbar]').getAttribute('aria-valuenow')),
        cancelling: !!li.querySelector('button[disabled]') }))`);
    const names = (): Promise<string[]> => exec(`${T}.state().doc.project.media.map((m) => m.name)`);
    const start = async (paths: string[]): Promise<void> => {
      // What the Import button does: the file dialog answers with these files.
      devDialogs.nextPick = paths;
      await exec(`${T}.editor.importFiles()`);
      await exec(
        `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'My library' && b.getAttribute('aria-selected') !== 'true')?.click()`,
      );
    };
    const baseFolders = await cacheFolders();
    const baseNames = await names();

    // 1. Three files at once: the first converts with a percentage, the others wait.
    await start([files.a, files.b, files.c]);
    await waitFor('three import rows', `document.querySelectorAll('[data-import]').length === 3`, 15_000);
    const seen: number[] = [];
    const until = Date.now() + 40_000;
    while (Date.now() < until) {
      const r = (await rows()).find((x) => x.name === 'slow-a.mpg');
      if (r?.value !== null && r?.value !== undefined) seen.push(r.value);
      if ((r?.value ?? 0) >= 40) break;
      await sleep(120);
    }
    const early = await rows();
    out['progress'] = {
      samples: seen.length,
      first: seen[0],
      last: seen[seen.length - 1],
      increasing: seen.every((v, i) => i === 0 || v >= seen[i - 1]!),
      status: early.find((x) => x.name === 'slow-a.mpg')?.status,
      waiting: early.filter((x) => x.name !== 'slow-a.mpg').map((x) => x.status),
      summary: await exec<string>(`document.querySelector('[data-import-summary]')?.textContent ?? ''`),
    };
    await shot('20a-import-progress-dark');

    // 2. A file that is waiting is cancelled: it disappears and nothing is made for it.
    await clickButton('Cancel importing slow-c.mpg');
    await waitFor(
      'waiting file gone',
      `![...document.querySelectorAll('[data-import]')].some((li) => li.getAttribute('data-import') === 'slow-c.mpg')`,
      5000,
    );
    out['cancelWaiting'] = { rowsLeft: (await rows()).map((x) => x.name) };

    // 3. The running one is cancelled: its row goes, ffmpeg stops and the next file carries on.
    const folderDuring = await cacheFolders();
    await clickButton('Cancel importing slow-a.mpg');
    const cancelling = (await rows()).find((x) => x.name === 'slow-a.mpg')?.status;
    await waitFor(
      'running file gone',
      `![...document.querySelectorAll('[data-import]')].some((li) => li.getAttribute('data-import') === 'slow-a.mpg')`,
      15_000,
    );
    await waitFor(
      'next file running',
      `[...document.querySelectorAll('[data-import]')].some((li) => li.getAttribute('data-import') === 'slow-b.mpg' && /%/.test(li.textContent))`,
      20_000,
    );
    out['cancelRunning'] = { cancellingText: cancelling, folderDuring, next: (await rows()).find((x) => x.name === 'slow-b.mpg')?.status };
    await shot('20b-import-cancelled-dark');
    await waitFor(
      'slow-b ready',
      `${T}.state().doc.project.media.some((m) => m.name === 'slow-b.mpg') && ${T}.state().pending.length === 0`,
      120_000,
    );
    const afterB = await names();
    out['afterFirst'] = {
      added: afterB.filter((n) => !baseNames.includes(n)),
      cacheFoldersAdded: (await cacheFolders()) - baseFolders,
    };

    // 4. Cancel all stops every file that is left.
    await start([files.d, files.e]);
    await waitFor('two import rows', `document.querySelectorAll('[data-import]').length === 2`, 15_000);
    await waitFor('importing summary', `document.querySelector('[data-import-summary]')`, 5000);
    await sleep(800);
    await clickButton('Cancel all');
    await waitFor('all rows gone', `document.querySelectorAll('[data-import]').length === 0`, 20_000);
    await sleep(500);
    const finalNames = await names();
    out['cancelAll'] = {
      added: finalNames.filter((n) => !afterB.includes(n)),
      pendingLeft: await exec<number>(`${T}.state().pending.length`),
      cacheFoldersAdded: (await cacheFolders()) - baseFolders,
      notices: await exec<string[]>(`[...document.querySelectorAll('[role=status], [role=alert]')].map((x) => x.textContent)`),
    };
    return out;
  };

  /**
   * The frames and text check: a picture-in-picture window is moved anywhere, stretched by an edge to a rectangle, its
   * corners rounded with the round handle (all the way) and made a circle with the Shape buttons; the rest of the
   * canvas is filled by blur, colour or gradient; a window of a preset layout shaped by hand becomes custom. Then a text
   * template goes straight on the timeline without video (from the text category and as "Text only" from another),
   * the text is dragged on the preview, and custom text gets a bundled font, italic and underline. It exports.
   */
  const framesFlow = async (mediaId: string): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    const id = JSON.stringify(mediaId);
    interface WinState {
      mode: string;
      rid: string;
      p: { pipX: number | null; pipY: number | null; pipSize: number; pipAspect: number; pipRadius: number; pipCorner: string };
      w: number;
      h: number;
      radius: number;
      max: number;
      shape: string;
      bg: string;
    }
    const win = (): Promise<WinState> =>
      exec<WinState>(`(() => {
        const s = ${T}.editor.activeShort();
        const it = s.tracks.find((t) => t.kind === 'video').items[0];
        const l = it.layout;
        const r = l.mode === 'pip' ? l.regions[1] : l.regions[0];
        return { mode: l.mode, rid: r.id, p: l.params, w: r.dst.width * s.canvas.width, h: r.dst.height * s.canvas.height, radius: r.radius,
          max: ${T}.core.maxWindowRadius(r.dst, s.canvas), shape: ${T}.core.windowShape(r, s.canvas), bg: l.background.type };
      })()`);
    const items = (type: string): Promise<number> =>
      exec<number>(`${T}.editor.activeShort().tracks.flatMap((t) => t.items).filter((i) => i.type === ${JSON.stringify(type)}).length`);
    const tab = async (label: string): Promise<void> => {
      await exec(
        `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === ${JSON.stringify(label)} && b.getAttribute('aria-selected') !== 'true')?.click()`,
      );
      await sleep(500);
    };

    await exec(`${T}.editor.selectMedia(${id}); ${T}.editor.setSourceRange(${id}, { in: 1e6, out: 7e6 })`);
    await sleep(300);
    await exec(`${T}.editor.createShortFromSource(${id})`);
    await waitFor('timeline', `${T}.state().mode === 'timeline'`, 5000);
    await sleep(1200);
    const cid = JSON.stringify(await exec<string>(`${T}.editor.activeShort().tracks.find((t) => t.kind === 'video').items[0].id`));
    // Clips cut after a preset went on are not left with its window when it is taken off, and a fill reaches every part.
    const savedShort = await exec<string>(`JSON.stringify(${T}.editor.activeShort())`);
    await exec(`${T}.editor.select([]); ${T}.templates.chooseTemplate(${T}.templates.findTemplate('post-x-light'))`);
    await sleep(600);
    await exec(`${T}.playback.seek(2e6); ${T}.editor.splitAtTime(2e6)`);
    await sleep(400);
    await exec(`${T}.playback.seek(4e6); ${T}.editor.splitAtTime(4e6)`);
    await sleep(400);
    await exec(`${T}.templates.removeTemplateFrame()`);
    await sleep(600);
    await pickOption('Fill with', 'crop');
    await sleep(500);
    out['cutThenUnframe'] = await exec<{ clips: number; layouts: number; fits: string[]; framed: boolean }>(
      `(() => { const s = ${T}.editor.activeShort(); const its = s.tracks.flatMap((t) => t.items).filter((i) => i.type === 'video'); return { clips: its.length, layouts: its.filter((i) => i.layout).length, fits: [...new Set(its.map((i) => i.fit))], framed: !!s.templateRef }; })()`,
    );
    await shot('19a0-cut-then-preset-off-dark');
    await exec(
      `${T}.editor.commitShort('Restore', () => JSON.parse(${JSON.stringify(savedShort)})); ${T}.editor.select([]); ${T}.playback.seek(0)`,
    );
    await sleep(500);
    await exec(`${T}.editor.commitShort('Layout', (s) => ${T}.core.updateItem(s, ${cid}, (it) => {
      const m = ${T}.state().doc.project.media.find((x) => x.id === ${id});
      return ${T}.core.setLayoutMode(it, 'pip', s.canvas, { width: m.width || 1920, height: m.height || 1080 });
    }))`);
    await exec(`${T}.editor.select([${cid}], { linked: false }); ${T}.playback.seek(1e6)`);
    await tab('Properties');
    await waitFor('window handles', `document.querySelector('[data-layout-windows]')`, 5000);
    const first = await win();
    await exec(`${T}.layoutEdit.selectRegion(${JSON.stringify(first.rid)})`);
    await sleep(400);
    const rid = first.rid;
    out['start'] = first;
    out['handles'] = await exec<{ handles: number; radius: number }>(
      `({ handles: document.querySelectorAll('[data-window-handle]').length, radius: document.querySelectorAll('[data-window-radius], [data-src-radius]').length })`,
    );
    await shot('19a-pip-start-dark');

    const rectsOf = (): Promise<{
      src: { x: number; y: number; width: number; height: number };
      dst: { x: number; y: number; width: number; height: number };
    }> =>
      exec(
        `(() => { const l = ${T}.editor.activeShort().tracks.find((t) => t.kind === 'video').items[0].layout; const r = l.regions[1]; return { src: r.src, dst: r.dst }; })()`,
      );

    // 1. Drag the window away from its corner: it stays where it is put.
    await dragElement(`[data-window="${rid}"]`, -90, -120);
    const moved = await win();
    out['moved'] = { pipX: moved.p.pipX, pipY: moved.p.pipY, mode: moved.mode, size: moved.p.pipSize };

    // 2. A corner resizes it in proportion; there are no edge handles, so its shape cannot be changed here.
    await dragElement('[data-window-handle="se"]', 36, 6);
    const wide = await win();
    out['edge'] = {
      before: { w: moved.w, h: moved.h },
      after: { w: wide.w, h: wide.h },
      aspect: wide.p.pipAspect,
      edgeHandles: await exec<number>(
        `document.querySelectorAll('[data-window-edge], [data-window-handle="n"], [data-window-handle="e"], [data-window-handle="s"], [data-window-handle="w"]').length`,
      ),
    };
    await shot('19b-pip-rectangle-dark');

    // 3. Double-click: position the video inside the window (move it, zoom it), OK sets it and the window moves as a whole again.
    const panBefore = await rectsOf();
    await exec(`document.querySelector('[data-window="${rid}"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await sleep(300);
    const open = {
      editing: (await exec<string | null>(`${T}.layoutEdit.useLayoutEdit.getState().contentEditItemId`)) === JSON.parse(cid),
      handles: await exec<number>(`document.querySelectorAll('[data-window-handle]').length`),
      zoomHandles: await exec<number>(`document.querySelectorAll('[data-zoom-handle]').length`),
      bar: await exec<boolean>(`!!document.querySelector('[data-content-edit-bar]')`),
      okButton: await exec<boolean>(`!!document.querySelector('[data-content-edit-ok]')`),
      scrim: await exec<boolean>(`!!document.querySelector('[data-content-scrim]')`),
      // The zoom dots sit off the window's corners.
      dotOffset: await exec<number>(
        `(() => { const w = document.querySelector('[data-window="${rid}"]').getBoundingClientRect(); const h = document.querySelector('[data-zoom-handle="nw"]').getBoundingClientRect(); return Math.round(Math.hypot(h.x + h.width / 2 - w.x, h.y + h.height / 2 - w.y)); })()`,
      ),
    };
    await dragElement(`[data-window="${rid}"]`, 12, 8);
    const panned = await rectsOf();
    await dragElement('[data-zoom-handle="se"]', 30, 30);
    const zoomed = await rectsOf();
    await shot('19c-position-video-dark');
    // Clicking away (on the empty preview) sets it, as in Adobe's apps.
    await exec(
      `document.querySelector('[data-preview]').parentElement.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))`,
    );
    await sleep(300);
    const afterOk = await rectsOf();
    await dragElement(`[data-window="${rid}"]`, -20, -16);
    const movedAgain = await rectsOf();
    out['content'] = {
      ...open,
      srcMoved: Math.abs(panned.src.x - panBefore.src.x) > 1e-4 || Math.abs(panned.src.y - panBefore.src.y) > 1e-4,
      dstSame: panned.dst.x === panBefore.dst.x && panned.dst.y === panBefore.dst.y && panned.dst.width === panBefore.dst.width,
      zoomedIn: zoomed.src.width < panned.src.width - 1e-4,
      ended: (await exec<string | null>(`${T}.layoutEdit.useLayoutEdit.getState().contentEditItemId`)) === null,
      handlesBack: await exec<number>(`document.querySelectorAll('[data-window-handle]').length`),
      windowMovesAgain: movedAgain.dst.x !== afterOk.dst.x || movedAgain.dst.y !== afterOk.dst.y,
      srcKept: Math.abs(movedAgain.src.x - afterOk.src.x) < 1e-6 && Math.abs(movedAgain.src.width - afterOk.src.width) < 1e-6,
    };

    // 4. The round dot (on the draw-speakers screen) rounds the corners; dragged all the way it can go no further.
    await exec(`${T}.layoutEdit.editSourceRects(${cid}, ${JSON.stringify(rid)})`);
    await sleep(500);
    await dragElement('[data-src-radius]', 14, 14);
    const round = await win();
    await dragElement('[data-src-radius]', 160, 160);
    const roundest = await win();
    out['radius'] = { first: round.radius, max: roundest.max, all: roundest.radius, shape: roundest.shape, pip: roundest.p.pipRadius };
    await shot('19c-pip-rounded-dark');
    // Clicking away from the frames finishes the drawing (there is no Done button).
    out['drawAway'] = {
      before: await exec<boolean>(`!!document.querySelector('[data-source-rects]')`),
      done: await exec<boolean>(
        `!!document.querySelector('[data-source-rects]') && [...document.querySelectorAll('[data-source-rects] button')].length > 0`,
      ),
    };
    await exec(
      `document.querySelector('[data-source-rects]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))`,
    );
    await sleep(300);
    (out['drawAway'] as Record<string, unknown>)['after'] = await exec<boolean>(`!!document.querySelector('[data-source-rects]')`);
    await exec(`${T}.layoutEdit.doneEditingSource()`);
    await sleep(300);

    // 5. Back into the corner.
    const snapped = await exec<boolean>(
      `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Snap to corner')); b?.click(); return !!b; })()`,
    );
    await sleep(300);
    const home = await win();
    out['snap'] = { shown: snapped, pipX: home.p.pipX, pipY: home.p.pipY };

    // 5a. A selected window's sides can be pulled even where another window lies over them, and the windows can be reordered like layers.
    const videoItem = `${T}.editor.activeShort().tracks.find((t) => t.kind === 'video').items[0]`;
    const savedLayout = await exec<string>(`JSON.stringify(${videoItem}.layout)`);
    const mainId = await exec<string>(`${videoItem}.layout.regions[0].id`);
    await exec(
      `${T}.editor.commitShort('Overlap', (s) => ${T}.core.updateItem(s, ${cid}, (it) => ${T}.core.setLayoutParams(it, { pipX: 0.3, pipY: 0 }, s.canvas, { width: 1920, height: 1080 })))`,
    );
    await exec(`${T}.layoutEdit.selectRegion(${JSON.stringify(mainId)})`);
    await sleep(400);
    const under = await exec<{ covered: boolean; hit: string | null }>(
      `(() => { const e = document.querySelector('[data-window-handle="nw"]').getBoundingClientRect(); const x = e.x + e.width / 2; const y = e.y + e.height / 2; const hit = document.elementFromPoint(x, y); const small = document.querySelector('[data-window="${rid}"]').getBoundingClientRect(); return { covered: x >= small.x && x <= small.right && y >= small.y && y <= small.bottom, hit: hit?.getAttribute('data-window-edge') ?? hit?.getAttribute('data-window-handle') ?? null }; })()`,
    );
    for (let i = 0; i < 2; i++) {
      await exec(`document.querySelector('[aria-label="Add a window"]').click()`);
      await sleep(300);
    }
    const order = (): Promise<string[]> => exec<string[]>(`${videoItem}.layout.regions.map((r) => r.id)`);
    const dnd = async (from: number, to: number): Promise<void> => {
      const chip = (i: number): string => `[...document.querySelectorAll('[data-region]')][${i}]`;
      const fire = (i: number, type: string): string =>
        `${chip(i)}.dispatchEvent(new DragEvent('${type}', { bubbles: true, cancelable: true, dataTransfer: window.__dt }))`;
      await exec(`window.__dt = new DataTransfer(); ${fire(from, 'dragstart')}`);
      await sleep(150);
      await exec(`${fire(to, 'dragover')}; ${fire(to, 'drop')}; ${fire(from, 'dragend')}`);
      await sleep(300);
    };
    const stackBefore = await order();
    await dnd(3, 1);
    const moved3 = await order();
    await dnd(2, 0);
    const toMain = await order();
    const reorderMode = await exec<string>(`${videoItem}.layout.mode`);
    await exec(
      `${T}.editor.commitShort('Restore', (s) => ${T}.core.updateItem(s, ${cid}, (it) => ({ ...it, layout: JSON.parse(${JSON.stringify(savedLayout)}) })))`,
    );
    await exec(`${T}.layoutEdit.selectRegion(${JSON.stringify(rid)})`);
    await sleep(300);
    out['layers'] = {
      under,
      stackBefore,
      moved3,
      mainFixed: moved3[0] === stackBefore[0] && toMain[0] === stackBefore[0],
      toMainSame: JSON.stringify(toMain) === JSON.stringify(moved3),
      reorderMode,
    };

    // 5a2. A selected window's handles are drawn even outside the canvas, and the empty space round the preview opens the canvas settings
    // (where the fill, blur or colour, reaches clips with a layout too).
    await exec(`${T}.layoutEdit.selectRegion(${JSON.stringify(mainId)})`);
    await sleep(300);
    const outsideHit = await exec<string | null>(
      `(() => { const h = document.querySelector('[data-window-handle="nw"]').getBoundingClientRect(); const c = document.querySelector('canvas[data-preview]').getBoundingClientRect(); const el = document.elementFromPoint(h.x + h.width / 2, c.top - 3); return el?.getAttribute('data-window-handle') ?? null; })()`,
    );
    await exec(
      `document.querySelector('[data-preview-stage]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))`,
    );
    await sleep(500);
    const afterWhite = await exec<{ selected: number; canvas: boolean; fill: boolean }>(
      `({ selected: ${T}.state().selection.length, canvas: !!document.querySelector('[data-canvas-section]'), fill: !!document.querySelector('[data-canvas-fill]') })`,
    );
    const fillBg = async (value: string): Promise<string> => {
      await pickOption('Fill with', value);
      await sleep(400);
      return exec<string>(`${videoItem}.layout.background.type`);
    };
    const fillColour = await fillBg('color');
    const fillBlur = await fillBg('blur');
    const hasCrop = await exec<boolean>(`!!document.querySelector('[data-canvas-fill] select option[value=crop]')`);
    await exec(`${T}.editor.select([${cid}], { linked: false })`);
    await sleep(300);
    out['outside'] = { outsideHit, afterWhite, fillColour, fillBlur, hasCrop };

    // 5a3. A circle keeps its shape: only its corners can be pulled, and the proportions stay.
    await exec(
      `${T}.editor.commitShort('Circle', (s) => ${T}.core.updateItem(s, ${cid}, (it) => ${T}.core.setWindowShape(it, ${JSON.stringify(rid)}, 'circle', 0, s.canvas, { width: 1920, height: 1080 })))`,
    );
    await exec(`${T}.layoutEdit.selectRegion(${JSON.stringify(rid)})`);
    await sleep(400);
    const circleHandles = await exec<{ handles: number; edges: number }>(
      `({ handles: document.querySelectorAll('[data-window-handle]').length, edges: document.querySelectorAll('[data-window-edge]').length })`,
    );
    const ratio = (): Promise<number> =>
      exec<number>(
        `(() => { const r = document.querySelector('[data-window="${rid}"]').getBoundingClientRect(); return r.width / r.height; })()`,
      );
    const ratioBefore = await ratio();
    await dragElement('[data-window-handle="se"]', 30, 8);
    const ratioAfter = await ratio();
    const shapeAfter = await exec<string>(
      `(() => { const it = ${videoItem}; const r = it.layout.regions.find((x) => x.id === ${JSON.stringify(rid)}); return ${T}.core.windowShape(r, it.layout.canvas ?? ${T}.editor.activeShort().canvas); })()`,
    );
    out['circle'] = { ...circleHandles, ratioBefore, ratioAfter, shapeAfter };
    await exec(
      `${T}.editor.commitShort('Restore', (s) => ${T}.core.updateItem(s, ${cid}, (it) => ({ ...it, layout: JSON.parse(${JSON.stringify(savedLayout)}) })))`,
    );
    await exec(`${T}.layoutEdit.selectRegion(${JSON.stringify(rid)})`);
    await sleep(300);

    // 5a4. A transition goes on the free start or end of a clip too (it fades in from, or out to, nothing).
    await exec(`${T}.editor.select([], { linked: false })`);
    await exec(`${T}.editor.addTransitionAt(0.1e6, 'cross-dissolve')`);
    await sleep(400);
    const edgeStart = await exec<{ edge: string | null; alignment: string; spanShown: boolean }>(
      `(() => { const t = ${T}.editor.activeShort().tracks.flatMap((x) => x.transitions)[0]; return { edge: t?.edge ?? null, alignment: t?.alignment ?? '', spanShown: !!document.querySelector('[data-transition-id="' + t?.id + '"]') }; })()`,
    );
    await exec(
      `(() => { const e = ${T}.editor; const s = e.activeShort(); const end = Math.max(...s.tracks[0].items.map((i) => i.start + i.duration)); e.addTransitionAt(end - 0.1e6, 'cross-dissolve'); })()`,
    );
    await sleep(300);
    const edgeCount = await exec<string[]>(`${T}.editor.activeShort().tracks.flatMap((x) => x.transitions.map((t) => t.edge ?? 'cut'))`);
    await exec(`${T}.editor.commitShort('Remove edges', (s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, transitions: [] })) }))`);
    await exec(`${T}.editor.select([${cid}], { linked: false })`);
    await exec(`${T}.layoutEdit.selectRegion(${JSON.stringify(rid)})`);
    await sleep(300);
    out['edgeTransitions'] = { ...edgeStart, edgeCount };

    // 5a3. Dragging media over the timeline shows one empty row at the top. On it, media with sound also shows its new audio row;
    // dropping puts the picture on a new layer and the sound on that row. Picture and sound never share a row.
    {
      const savedTracks = await exec<string>(`JSON.stringify(${T}.editor.activeShort().tracks)`);
      const counts = (): Promise<{ video: number; audio: number; mixed: boolean; topItems: number; lastAudioItems: number }> =>
        exec(
          `(() => { const t = ${T}.editor.activeShort().tracks; const v = t.filter((x) => x.kind === 'video'); const a = t.filter((x) => x.kind === 'audio'); return { video: v.length, audio: a.length, mixed: t.some((x) => x.items.some((i) => i.type !== x.kind)), topItems: v[v.length - 1].items.length, lastAudioItems: a[a.length - 1].items.length }; })()`,
        );
      const dropAt = async (type: string, rowKind: string | null): Promise<void> => {
        await exec(
          `(() => { try { const sc = document.querySelector('[data-timeline-scroller]'); const row = ${rowKind ? `document.querySelector('[data-ghost-row="${rowKind}"]')` : 'null'}; const r = (row ?? sc).getBoundingClientRect(); const dt = window.__mdt ?? (window.__mdt = new DataTransfer()); dt.setData('application/x-clipper-media', ${id}); dt.setData('application/x-clipper-has-picture', '1'); dt.setData('application/x-clipper-has-sound', '1'); (row ?? sc).dispatchEvent(new DragEvent('${type}', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.x + Math.max(160, r.width / 2), clientY: r.y + r.height / 2 })); return 'ok'; } catch (e) { return 'ERR ' + e.message; } })()`,
        ).then((r) => {
          if (r !== 'ok') log.error('dropAt', r);
        });
        await sleep(250);
      };
      const before = await counts();
      await dropAt('dragover', null);
      const rows = (): Promise<{ layer: boolean; sound: boolean }> =>
        exec(
          `({ layer: !!document.querySelector('[data-ghost-row="layer"]'), sound: !!document.querySelector('[data-ghost-row="sound"]') })`,
        );
      const shown = await rows();
      await dropAt('dragover', 'layer');
      const onRow = await rows();
      await shot('26b-new-layer-rows-dark');
      await dropAt('drop', 'layer');
      const after = await counts();
      const ghostGone = await exec<boolean>(`!document.querySelector('[data-ghost-row]')`);
      await exec(`window.dispatchEvent(new DragEvent('dragend'))`);
      await exec(`${T}.editor.commitShort('Restore tracks', (s) => ({ ...s, tracks: JSON.parse(${JSON.stringify(savedTracks)}) }))`);
      // The dropped clips were selected; put the selection back on the clip the rest of this flow works on.
      await exec(`${T}.editor.select([${cid}], { linked: false })`);
      await exec(`${T}.layoutEdit.selectRegion(${JSON.stringify(rid)})`);
      await sleep(300);
      out['newLayer'] = { before, shown, onRow, after, ghostGone };
    }

    // 5b. Reset frame: made a circle and moved by hand, one click puts it back the way the layout has it.
    await exec(`${T}.layoutEdit.selectRegion(${JSON.stringify(rid)})`);
    await dragElement(`[data-window="${rid}"]`, -60, -70);
    await exec(`${T}.layoutEdit.editSourceRects(${cid}, ${JSON.stringify(rid)})`);
    await sleep(400);
    await dragElement('[data-src-radius]', 160, 160);
    await exec(`${T}.layoutEdit.doneEditingSource()`);
    await sleep(300);
    const messy = await win();
    const resetShown = await exec<boolean>(`(() => { const b = document.querySelector('[data-reset-frame]'); b?.click(); return !!b; })()`);
    await sleep(300);
    const reset = await win();
    out['reset'] = {
      shown: resetShown,
      movedBefore: messy.p.pipX !== null,
      pipX: reset.p.pipX,
      pipSize: reset.p.pipSize,
      radius: reset.p.pipRadius,
      mode: reset.mode,
    };

    // 6. What is left of the canvas: blur, colour or gradient.
    const backgrounds: string[] = [];
    for (const type of ['color', 'gradient', 'blur'] as const) {
      await pickOption('Background', type);
      await sleep(300);
      backgrounds.push(`${type}:${(await win()).bg}`);
      if (type === 'gradient') await shot('19e-pip-gradient-dark');
    }
    out['backgrounds'] = backgrounds;

    // 7. A window of a preset layout, rounded by hand, makes the layout custom.
    await exec(`${T}.editor.commitShort('Layout', (s) => ${T}.core.updateItem(s, ${cid}, (it) => {
      const m = ${T}.state().doc.project.media.find((x) => x.id === ${id});
      return ${T}.core.setLayoutMode(it, 'stack', s.canvas, { width: m.width || 1920, height: m.height || 1080 });
    }))`);
    await sleep(400);
    const stack = await win();
    await exec(`${T}.layoutEdit.selectRegion(${JSON.stringify(stack.rid)})`);
    // The window is shaped on the preview (the round handle); here the same change is made on the clip.
    await exec(
      `${T}.editor.commitShort('Round', (s) => ${T}.core.updateItem(s, ${cid}, (it) => ${T}.core.setWindowShape(it, ${JSON.stringify(stack.rid)}, 'rounded', 0, s.canvas, { width: 1920, height: 1080 })))`,
    );
    await sleep(300);
    const custom = await win();
    out['presetShaped'] = { before: stack.mode, after: custom.mode, radius: custom.radius };
    // Reset frame puts the preset back.
    await exec(`document.querySelector('[data-reset-frame]')?.click()`);
    await sleep(300);
    const back = await win();
    out['presetReset'] = { mode: back.mode, radius: back.radius };
    // 7b. The draw-speakers screen: a corner pulls the frame into any rectangle, the shape buttons make it square or a circle.
    await exec(`${T}.layoutEdit.editSourceRects(${cid}, ${JSON.stringify(stack.rid)})`);
    await sleep(600);
    const sized = await win();
    await dragElement('[data-src-handle="se"]', -60, 0);
    const wider = await win();
    await dragElement('[data-src-handle="s"]', 0, -30);
    const shorter = await win();
    // Alt resizes from the centre (the frame's centre stays), Shift keeps its proportions.
    const centre = async (): Promise<{ cx: number; cy: number; w: number; h: number }> => {
      const r = await exec<{ x: number; y: number; width: number; height: number }>(
        `(() => { const b = [...document.querySelectorAll('[data-src-rect]')].find((el) => el.getAttribute('data-src-rect') === ${JSON.stringify(stack.rid)}).getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`,
      );
      return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, w: r.width, h: r.height };
    };
    const c0 = await centre();
    await dragElement('[data-src-handle="e"]', -20, 0, ['alt']);
    const c1 = await centre();
    await dragElement('[data-src-handle="se"]', -25, -25, ['shift']);
    const c2 = await centre();
    const ratioKept = Math.abs(c2.w / c2.h - c1.w / c1.h) < 0.02;
    const centred = Math.abs(c1.cx - c0.cx) < 2 && c1.w < c0.w - 20;
    out['sourceShapes'] = {
      before: { w: sized.w, h: sized.h },
      wider: { w: wider.w, h: wider.h },
      edge: { h: shorter.h, w: shorter.w, before: { h: wider.h, w: wider.w } },
      dot: await exec<number>(`document.querySelectorAll('[data-src-radius]').length`),
      handles: await exec<number>(`document.querySelectorAll('[data-src-handle]').length`),
      altCentred: centred,
      shiftRatio: ratioKept,
      buttons: await exec<number>(`document.querySelectorAll('[data-frame-shape]').length`),
    };
    await shot('19d-source-shapes-dark');
    // The round dot pulled all the way makes a true circle (the frame becomes square) from a frame of any shape.
    await dragElement('[data-src-radius]', 300, 300);
    out['sourceCircle'] = await exec(`(() => {
      const it = ${T}.editor.activeShort().tracks.find((t) => t.kind === 'video').items[0];
      const r = it.layout.regions.find((x) => x.id === ${JSON.stringify(stack.rid)});
      return { shape: ${T}.core.windowShape(r, ${T}.editor.activeShort().canvas), srcAspect: (r.src.width * 1920) / (r.src.height * 1080) };
    })()`);
    await exec(`${T}.layoutEdit.doneEditingSource()`);
    await exec(`document.querySelector('[data-reset-frame]')?.click()`);
    await sleep(300);
    // Back to the picture-in-picture layout for the export.
    await exec(`${T}.editor.commitShort('Layout', (s) => ${T}.core.updateItem(s, ${cid}, (it) => {
      const m = ${T}.state().doc.project.media.find((x) => x.id === ${id});
      return ${T}.core.setLayoutMode(it, 'pip', s.canvas, { width: m.width || 1920, height: m.height || 1080 });
    }))`);
    await sleep(300);
    // 7c. The main picture reshaped on the draw-speakers screen (a wider rectangle than the canvas) is fitted into the canvas, at the bottom.
    await exec(`${T}.layoutEdit.selectRegion('r1'); ${T}.layoutEdit.editSourceRects(${cid}, 'r1')`);
    await sleep(500);
    await dragElement('[data-src-handle="s"]', 0, -120);
    out['mainFit'] = await exec(`(() => {
      const l = ${T}.editor.activeShort().tracks.find((t) => t.kind === 'video').items[0].layout;
      const d = l.regions[0].dst;
      return { mode: l.mode, base: l.base, x: d.x, width: d.width, height: d.height, bottom: d.y + d.height, bg: l.background.type };
    })()`);
    await shot('19d-main-fit-dark');
    await exec(`${T}.layoutEdit.doneEditingSource(); ${T}.layoutEdit.resetAllFrames(${cid})`);
    await sleep(400);

    // 8. A text template goes straight on the timeline: no dialog, no video asked for.
    const videosBefore = await items('video');
    const textBefore = await items('text');
    await tab('Graphics');
    await waitFor('card tiles', `document.querySelectorAll('button[aria-label^="Add card"]').length >= 8`, 15_000);
    out['cardTiles'] = await exec<string[]>(
      `[...document.querySelectorAll('button[aria-label^="Add card"]')].map((b) => b.getAttribute('aria-label'))`,
    );
    await tab('Layouts');
    await exec(`${T}.layoutEdit.showLibraryHalf('presets')`);
    out['galleryHasText'] = await exec<boolean>(
      `!!document.querySelector('button[aria-label="Canvas Quote / fact card"], button[aria-label="Canvas Would you rather"]')`,
    );
    await tab('Graphics');
    await exec(`document.querySelector('button[aria-label="Add card Quote / fact card"]')?.scrollIntoView({ block: 'center' })`);
    await sleep(600);
    await shot('19f-text-tab-cards-dark');
    await exec(`document.querySelector('button[aria-label="Add card Quote / fact card"]').click()`);
    await sleep(700);
    const quote = await exec<{ kind: string | null; slot: string | null; selected: number }>(
      `(() => { const s = ${T}.editor.activeShort(); const sel = ${T}.state().selection; const it = s.tracks.flatMap((t) => t.items).find((i) => sel.includes(i.id)); return { kind: it?.card?.kind ?? null, slot: it?.slotId ?? null, selected: sel.length }; })()`,
    );
    out['quote'] = {
      ...quote,
      dialog: await exec<boolean>(`!!document.querySelector('[role=dialog]')`),
      textAdded: (await items('text')) - textBefore,
      videosAdded: (await items('video')) - videosBefore,
    };
    // Another card from the same tab.
    await tab('Graphics');
    await sleep(400);
    const textClick = await items('text');
    await exec(`document.querySelector('button[aria-label="Add card Would you rather"]').click()`);
    await sleep(700);
    out['cardClick'] = {
      textAdded: (await items('text')) - textClick,
      dialog: await exec<boolean>(`!!document.querySelector('[role=dialog]')`),
      kind: await exec<string | null>(
        `(() => { const sel = ${T}.state().selection; return ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => sel.includes(i.id))?.card?.kind ?? null; })()`,
      ),
    };
    // A post card: just the card, over the clip that is there.
    await tab('Graphics');
    await sleep(400);
    const textMid = await items('text');
    const tweetClicked = await exec<boolean>(
      `(() => { const b = document.querySelector('button[aria-label="Add card Tweet / X post"]'); b?.click(); return !!b; })()`,
    );
    await sleep(700);
    out['tweet'] = {
      clicked: tweetClicked,
      textAdded: (await items('text')) - textMid,
      videosAdded: (await items('video')) - videosBefore,
      dialog: await exec<boolean>(`!!document.querySelector('[role=dialog]')`),
      kind: await exec<string | null>(
        `(() => { const sel = ${T}.state().selection; return ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => sel.includes(i.id))?.card?.kind ?? null; })()`,
      ),
    };

    // 9. Drag the added text on the preview.
    const pos = (): Promise<{ x: number; y: number }> =>
      exec(
        `(() => { const sel = ${T}.state().selection; const it = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => sel.includes(i.id)); return { x: it.transform.x, y: it.transform.y }; })()`,
      );
    const before = await pos();
    await dragOn('canvas[data-preview]', 0.5, 0.5, 0.6, 0.3);
    const after = await pos();
    out['dragText'] = { before, after };
    await shot('19g-text-template-dark');

    // 10. Custom text on top, in a bundled font, italic and underlined.
    await tab('Text');
    await shot('19h-text-tab-dark');
    const customBefore = await items('text');
    // Custom text is the first tile of the Presets half of the Text tab; Saved starts empty.
    await exec(
      `[...document.querySelectorAll('button, [role=tab]')].find((b) => (b.textContent ?? '').trim().startsWith('Saved'))?.click()`,
    );
    await sleep(300);
    out['savedTab'] = await exec<{ customHere: boolean; empty: boolean }>(
      `({ customHere: !!document.querySelector('[data-custom-text]'), empty: document.body.textContent.includes('Nothing saved yet') })`,
    );
    await exec(
      `[...document.querySelectorAll('button, [role=tab]')].find((b) => (b.textContent ?? '').trim().startsWith('Presets'))?.click()`,
    );
    await sleep(300);
    await clickButton('Custom text');
    await sleep(600);
    await tab('Properties');
    await exec(
      `(() => { const sel = document.querySelector('select[aria-label="Font"]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, 'Pacifico'); sel.dispatchEvent(new Event('change', { bubbles: true })); })()`,
    );
    await sleep(300);
    await exec(`document.querySelector('button[title="Italic"]')?.click()`);
    await exec(`document.querySelector('button[title="Underline"]')?.click()`);
    await sleep(600);
    await shot('19i-custom-text-dark');
    out['custom'] = await exec<Record<string, unknown>>(
      `(() => { const sel = ${T}.state().selection; const it = ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => sel.includes(i.id)); const fonts = [...document.querySelectorAll('select[aria-label="Font"] option')].map((o) => o.value);
        return { content: it.content, font: it.style.font, italic: it.style.italic, underline: it.style.underline, size: it.style.size, loaded: document.fonts.check('20px "Pacifico"'),
          fonts: fonts.length, groups: document.querySelectorAll('select[aria-label="Font"] optgroup').length, has: ['Roboto', 'Open Sans', 'Playfair Display', 'Pacifico', 'Caveat', 'Nunito'].every((f) => fonts.includes(f)) }; })()`,
    );
    (out['custom'] as Record<string, unknown>)['added'] = (await items('text')) - customBefore;
    // Typing in the Text box sticks: it shows at once and is still there after leaving the field (and Undo brings the old words back).
    const textNow = (): Promise<string> =>
      exec<string>(
        `(() => { const sel = ${T}.state().selection; return ${T}.editor.activeShort().tracks.flatMap((t) => t.items).find((i) => sel.includes(i.id)).content; })()`,
      );
    const wordsBefore = await textNow();
    await exec(
      `(() => { const box = document.querySelector('textarea[aria-label="Text"]'); box.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(box, 'Nobody tells you this'); box.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
    await sleep(200);
    const wordsTyping = await textNow();
    await exec(`document.querySelector('textarea[aria-label="Text"]').dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`);
    await sleep(400);
    const wordsAfter = await textNow();
    const undoLabel = await exec<string | null>(`${T}.state().history?.undoLabel ?? null`);
    await exec(`${T}.editor.undo()`);
    await sleep(300);
    const wordsUndone = await textNow();
    await exec(`${T}.editor.redo()`);
    await sleep(300);
    const wordsRedone = await textNow();
    // Back to the words the rest of the flow expects.
    await exec(`${T}.editor.undo()`);
    await sleep(300);
    out['typedText'] = { undoLabel, wordsBefore, wordsTyping, wordsAfter, wordsUndone, wordsRedone, restored: await textNow() };
    // Without the selection box over it, to see the underline.
    await exec(`${T}.editor.select([])`);
    await sleep(500);
    await shot('19j-custom-text-clean-dark');

    // 11. It all exports.
    const file = await exportActive('');
    await closeDialog();
    out['export'] = await probeExport(file.file);
    return out;
  };

  /**
   * The v0.5 exit check: a mask is drawn with the mouse on the preview and reshaped by dragging a point;
   * a blur limited to the inside of the mask follows a "subject" (the mask moves by keyframes) in the
   * rendered frames; the Delete key removes the mask, not the clip; "Copy masked area to new layer"
   * makes a sharp, zoomed, outlined layer above the blurred clip; the short exports with the right length.
   */
  const masksFlow = async (mediaId: string): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    const id = JSON.stringify(mediaId);
    const activeClip = (): Promise<Record<string, unknown>> =>
      exec(`${T}.editor.activeShort().tracks.find((t) => t.kind === 'video').items[0]`);
    const videoClips = (): Promise<number> =>
      exec<number>(`${T}.editor.activeShort().tracks.filter((t) => t.kind === 'video').reduce((n, t) => n + t.items.length, 0)`);
    // The mask button of the timeline's bar: a right click shows the shapes.
    const tool = async (label: string): Promise<void> => {
      await exec(
        `document.querySelector('[aria-label="Add a mask"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`,
      );
      await sleep(250);
      await exec(`document.querySelector('[role=menu] [aria-label=${JSON.stringify(label)}]')?.click()`);
      await sleep(150);
    };
    /**
     * Where the masked effect is (a desaturate, so grey cells in a colourful picture): centre (0..1) and
     * share of the grid. With `coloured`, the one colourful area in an otherwise grey picture instead.
     */
    const effectSpot = async (shortId: string, t: number, coloured = false): Promise<{ x: number; y: number; share: number }> => {
      const cols = 12;
      const rows = 16;
      const grid = await exec<number[]>(`${T}.stillChromaGrid(${JSON.stringify(shortId)}, ${t}, ${cols}, ${rows})`);
      const top = Math.max(...grid);
      let n = 0;
      let sx = 0;
      let sy = 0;
      grid.forEach((v, i) => {
        if (coloured ? v > top * 0.5 : v < top * 0.5) {
          n++;
          sx += ((i % cols) + 0.5) / cols;
          sy += (Math.floor(i / cols) + 0.5) / rows;
        }
      });
      return { x: n ? sx / n : -1, y: n ? sy / n : -1, share: n / grid.length };
    };

    await exec(`${T}.editor.selectMedia(${id}); ${T}.editor.setSourceRange(${id}, { in: 1e6, out: 7e6 })`);
    await sleep(300);
    await exec(`${T}.editor.createShortFromSource(${id})`);
    await waitFor('timeline', `${T}.state().mode === 'timeline'`, 5000);
    await sleep(1200);
    const clip = (await activeClip())['id'] as string;
    const cid = JSON.stringify(clip);
    const shortId = await exec<string>(`${T}.state().activeShortId`);
    await exec(`${T}.editor.select([${cid}], { linked: false }); ${T}.playback.seek(1e6)`);
    await exec(
      `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Properties' && b.getAttribute('aria-selected') !== 'true')?.click()`,
    );
    await sleep(800);
    out['inspector'] = await exec<boolean>(`!!document.querySelector('[data-section=masks]')`);

    // The "Exports finished" list pops up when earlier exports end; it is put away so it cannot take the drag.
    await exec(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Clear finished')?.click()`);
    await sleep(400);
    // 1. Draw an ellipse on the left of the picture with the mouse.
    await tool('Ellipse');
    await waitFor('mask overlay', `document.querySelector('[data-mask-overlay]')`, 3000);
    await dragOn('[data-mask-overlay]', 0.1, 0.4, 0.4, 0.6);
    const drawn = (await activeClip())['masks'] as Array<{ id: string; shape: string; points: unknown[] }>;
    out['drawn'] = drawn.map((m) => ({ shape: m.shape, points: m.points.length }));
    await sleep(400);
    await shot('18a-mask-edit-dark');
    const maskId = drawn[0]?.id ?? '';
    const mid = JSON.stringify(maskId);

    // 2. Drag one of its points with the mouse: the outline changes.
    const px = (): Promise<number> =>
      exec<number>(`${T}.editor.activeShort().tracks.find((t) => t.kind === 'video').items[0].masks[0].points[0].x`);
    const x0 = await px();
    await dragElement('[data-handle="point:0"]', 14, 0);
    out['pointDragMoved'] = Math.abs((await px()) - x0) > 0.002;

    // 3. The mask only limits a blur: the clip stays whole; the blur is "inside the masks".
    await exec(
      `${T}.editor.commitShort('Mask setup', (s) => ${T}.core.updateItem(s, ${cid}, (it) => { let r = ${T}.core.updateMask(it, ${mid}, (m) => ({ ...m, cut: false, feather: 6 })); r = ${T}.core.addEffect(r, { ...${T}.core.newEffect('blur', { radius: 45 }), scope: 'inside' }); r = ${T}.core.addEffect(r, { ...${T}.core.newEffect('color', { saturation: -1 }), scope: 'inside' }); return r; }))`,
    );
    await sleep(500);
    await shot('18b-mask-effect-dark');

    // 4. The mask follows a subject: its x moves by keyframes from the left to the middle.
    await exec(
      `${T}.editor.commitShort('Follow', (s) => ${T}.core.updateItem(s, ${cid}, (it) => ${T}.core.setKeyframe(${T}.core.setKeyframe(it, 'mask.' + ${mid} + '.x', 0, 0, 'linear'), 'mask.' + ${mid} + '.x', 5e6, 0.08, 'linear')))`,
    );
    const early = await effectSpot(shortId, 0.2e6);
    const late = await effectSpot(shortId, 4.8e6);
    out['blurEarly'] = early;
    out['blurLate'] = late;
    await exec(`${T}.playback.seek(4.8e6)`);
    await sleep(700);
    await shot('18c-mask-following-dark');

    // 5. Delete removes the mask being edited, never the clip.
    await exec(`${T}.playback.seek(1e6)`);
    await tool('Rectangle');
    await dragOn('[data-mask-overlay]', 0.6, 0.15, 0.9, 0.3);
    const two = ((await activeClip())['masks'] as unknown[]).length;
    await press({ key: 'Delete', code: 'Delete' });
    await sleep(300);
    out['delete'] = { before: two, after: ((await activeClip())['masks'] as unknown[]).length, clips: await videoClips() };

    // 6. Escape leaves mask editing.
    await press({ key: 'Escape', code: 'Escape' });
    await sleep(200);
    out['escLeaves'] = await exec<boolean>(`!document.querySelector('[data-mask-overlay]')`);

    // 7. Copy the masked area to a new layer: a sharp, zoomed copy above the blurred clip.
    await exec(`${T}.playback.seek(4.8e6); ${T}.masks.popOutMaskArea(${cid}, ${mid})`);
    await sleep(900);
    const clips = await exec<Array<{ id: string; masks: number; effects: string[] }>>(
      `${T}.editor.activeShort().tracks.filter((t) => t.kind === 'video').flatMap((t) => t.items).map((i) => ({ id: i.id, masks: i.masks.length, effects: i.effects.map((e) => e.type) }))`,
    );
    out['popOut'] = clips;
    await exec(
      `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Properties' && b.getAttribute('aria-selected') !== 'true')?.click()`,
    );
    await sleep(500);
    await shot('18d-mask-popout-dark');
    out['popSpot'] = await effectSpot(shortId, 4.8e6, true);

    // 8. Undo brings the original back; redo again; then the export has the right length and both streams.
    await exec(`${T}.editor.undo()`);
    await sleep(300);
    out['undoClips'] = await videoClips();
    await exec(`${T}.editor.redo()`);
    await sleep(300);
    const file = await exportActive('');
    await closeDialog();
    out['export'] = { ...(await probeExport(file.file)), clips: await videoClips() };
    return out;
  };

  /**
   * The music browser against a stand-in Openverse and Audius: one search box asks both, only tracks that can be used are
   * listed, preview with its outline, "Add to timeline" (at the playhead, cut to the end, quiet, with its credit; one
   * undo), a sound effect, the credits text, a 429 message, and an export that carries the sound.
   */
  /** The stand-in server's files live in the app's real music folder: take them away so every run downloads them afresh. */
  const dropStandInFiles = async (): Promise<void> => {
    const standIn = /^((aaaaaaaa|bbbbbbbb)-0000-4000-8000-|audius-T\d{3}\.)/;
    for (const sub of ['files', 'preview']) {
      const dir = join(localDataDir(), 'music', sub);
      const names = await readdir(dir).catch(() => [] as string[]);
      await Promise.all(names.filter((n) => standIn.test(n)).map((n) => rm(join(dir, n), { force: true })));
    }
  };
  const musicFlow = async (mediaId: string): Promise<Record<string, unknown>> => {
    await dropStandInFiles();
    const out: Record<string, unknown> = {};
    const id = JSON.stringify(mediaId);
    const M = `${T}.music.useMusic.getState()`;
    const rows = (): Promise<number> => exec<number>('document.querySelectorAll("[data-track]").length');
    const badges = (): Promise<string[]> =>
      exec<string[]>('[...document.querySelectorAll("[data-track]")].map((r) => r.getAttribute("data-licence") ?? "")');
    const box = (value: string): Promise<unknown> =>
      exec(
        `(() => { const el = document.querySelector('input[aria-label="Search music"], input[aria-label="Search sound effects"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      );
    const searched = (key: string): Promise<unknown> =>
      waitFor(
        `results for ${key}`,
        `${M}.status === 'ready' && ${M}.results.length > 0 && ${M}.resultsKey === ${JSON.stringify(key)}`,
        20_000,
      );
    /** The tracks of the short that came from the music browser. */
    const credited = (): Promise<
      Array<{ mediaId: string; start: number; end: number; volumeDb: number | null; fadeOut: number | null; title: string }>
    > =>
      exec(
        `(() => { const p = ${T}.state().doc.project; const s = ${T}.editor.activeShort(); return s.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.items).map((i) => ({ i, m: p.media.find((x) => x.id === i.mediaId) })).filter((x) => x.m && x.m.credit).map((x) => ({ mediaId: x.i.mediaId, start: x.i.start, end: ${T}.core.itemEnd(x.i), volumeDb: x.i.volumeDb ?? null, fadeOut: x.i.fadeOut ?? null, title: x.m.credit.title })).sort((a, b) => a.start - b.start); })()`,
      );
    const shortLen = (): Promise<number> => exec<number>(`${T}.core.shortDuration(${T}.editor.activeShort())`);
    const alertText = (): Promise<string> =>
      exec<string>('document.querySelector("[data-testid=music-results] [role=alert]")?.textContent ?? ""');

    await exec(`${T}.editor.selectMedia(${id}); ${T}.editor.setSourceRange(${id}, { in: 1e6, out: 7e6 })`);
    await sleep(300);
    await exec(`${T}.editor.createShortFromSource(${id})`);
    await waitFor('timeline', `${T}.state().mode === 'timeline'`, 5000);
    await sleep(1200);
    out['shortLen'] = await shortLen();
    await exec(
      `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Music' && b.getAttribute('aria-selected') !== 'true')?.click()`,
    );
    await waitFor('music panel', 'document.querySelector("input[aria-label=\\"Search music\\"]")', 3000);
    await sleep(300);
    await shot('19a-music-empty-dark');

    // 1. One search box, no filters: it asks both sources and lists only what may be used.
    await box('upbeat piano');
    await searched('music|upbeat piano');
    out['rows'] = await rows();
    out['badges'] = await badges();
    out['sources'] = await exec<string[]>(`[...new Set(${M}.results.map((t) => t.source))]`);
    out['filters'] = await exec<number>(
      `document.querySelector('[data-testid=music-results]').parentElement.querySelectorAll('select, button[aria-pressed]').length`,
    );
    await sleep(300);
    await shot('19b-music-results-dark');
    // The same search again is answered from the saved results.
    await exec(`${T}.music.searchMusic({ force: true })`);
    await sleep(300);

    // 5. Preview: it plays, the outline arrives (the free library has one), a second click stops it.
    const free = '[data-track]:not([data-track^="audius:"])';
    const press = (row: string, what: string): Promise<unknown> =>
      exec(`document.querySelector(${JSON.stringify(`${row} button[aria-label^="${what} "]`)}).click()`);
    await press(free, 'Play');
    await waitFor('preview', `${M}.previewState === 'playing'`, 30_000);
    await waitFor('outline', `Object.keys(${M}.waves).length > 0`, 10_000);
    out['outlineBars'] = await exec<number>(`Object.values(${M}.waves)[0].length`);
    await sleep(400);
    await shot('19c-music-preview-dark');
    out['previewProgress'] = await exec<number>(`${M}.progress`);
    await press(free, 'Stop');
    await waitFor('preview stopped', `${M}.previewState === 'idle'`, 3000);
    // A song plays too.
    await press('[data-track^="audius:"]', 'Play');
    await waitFor('song preview', `${M}.previewState === 'playing'`, 30_000);
    out['songPlayed'] = true;
    await press('[data-track^="audius:"]', 'Stop');

    // 6. Starting the timeline stops a preview; the preview and the timeline never play together.
    await press(free, 'Play');
    await waitFor('preview again', `${M}.previewState === 'playing'`, 30_000);
    await exec(`${T}.playback.togglePlay()`);
    await sleep(400);
    out['previewStoppedByPlay'] = (await exec<string>(`${M}.previewState`)) === 'idle';
    await exec(`${T}.playback.pause()`);

    // 7. Add to timeline at the playhead (2 s): cut to the short's end, quiet, faded out, credited; one undo.
    await exec(`${T}.playback.seek(2e6)`);
    await sleep(300);
    const firstTitle = await exec<string>('document.querySelector("[data-track]")?.getAttribute("data-title") ?? ""');
    const before = await credited();
    // A card is dragged onto the timeline (a drop adds it where it is let go) or added with the API's own call at the playhead.
    await exec(`${T}.music.addTrack(${M}.results[0], 'timeline')`);
    await waitFor(
      'added',
      `${T}.editor.activeShort().tracks.some((t) => t.items.some((i) => i.type === 'audio' && ${T}.state().doc.project.media.some((m) => m.id === i.mediaId && m.credit)))`,
      30_000,
    );
    const music = await credited();
    out['music'] = { before: before.length, items: music, firstTitle };
    await sleep(500);
    await shot('19d-music-added-dark');
    out['creditsText'] = await exec<string>(`${T}.music.currentCreditsText()`);
    out['creditsFooter'] = await exec<string>('document.querySelector("[data-testid=music-credit-count]")?.textContent ?? ""');
    out['copyEnabled'] = await exec<boolean>(
      '![...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Copy credits"))?.disabled',
    );
    await exec(`${T}.editor.undo()`);
    await sleep(400);
    out['afterUndo'] = (await credited()).length;
    await exec(`${T}.editor.redo()`);
    await sleep(400);
    out['afterRedo'] = (await credited()).length;
    // Dragging a card by its body onto the timeline adds it there; the card has only the song, who made it, and two small buttons.
    out['cardButtons'] = await exec<number>(`document.querySelector('[data-track]').querySelectorAll('button').length`);
    out['cardDraggable'] = await exec<boolean>(`document.querySelector('[data-track]').draggable`);
    const dragged = (await credited()).length;
    await exec(
      `(() => { const li = document.querySelector('[data-track]'); const sc = document.querySelector('[data-timeline-scroller]'); const dt = new DataTransfer(); li.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); const r = sc.getBoundingClientRect(); const pt = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 380, clientY: r.top + 90 }; for (const t of ['dragenter', 'dragover', 'drop']) sc.dispatchEvent(new DragEvent(t, pt)); li.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt })); })()`,
    );
    await waitFor(
      'the dropped track',
      `${T}.editor.activeShort().tracks.some((t) => t.items.some((i) => i.type === 'audio' && ${T}.state().doc.project.media.some((m) => m.id === i.mediaId && m.credit)))`,
      30_000,
    );
    await sleep(600);
    out['dropped'] = (await credited()).length - dragged;
    await exec(`${T}.editor.undo()`);
    await sleep(400);

    // 8. A sound effect: its own search, played whole at full level from the playhead (0.5 s), its credit says so.
    await clickButton('Sound effects', '[role=radiogroup][aria-label="What to search for"]');
    await sleep(300);
    await box('whoosh');
    await searched('sfx|whoosh');
    out['sfxSources'] = await exec<string[]>(`[...new Set(${M}.results.map((t) => t.source))]`);
    await exec(`${T}.playback.seek(0.5e6)`);
    await sleep(300);
    await exec(`${T}.music.addTrack(${M}.results[0], 'timeline')`);
    await waitFor(
      'effect added',
      `${T}.editor.activeShort().tracks.flatMap((t) => t.items).filter((i) => i.type === 'audio' && ${T}.state().doc.project.media.some((m) => m.id === i.mediaId && m.credit)).length === 2`,
      30_000,
    );
    out['both'] = await credited();
    out['bothCredits'] = await exec<string>(`${T}.music.currentCreditsText()`);
    await sleep(400);
    await shot('19e-music-sfx-dark');

    // 9. The same file is not downloaded twice; the downloaded file is kept in the app's own folder.
    const file = await exec<{ path: string }>(`window.clipper.music.fetch(${M}.results[0].id)`);
    out['fileKept'] = existsSync(file.path);
    out['filePath'] = file.path;

    // 9a. The short's sound is played once (its files are opened), then another short is shown for a while: the player
    // closes files the shown short doesn't use, and coming back the sound must still play (it used to fail with
    // "Input has been disposed"). The check is after 9b, which is where the other short is shown.
    await exec(`${T}.playback.seek(0); ${T}.playback.togglePlay()`);
    await sleep(2000);
    await exec(`${T}.playback.pause()`);

    // 9b. On a short made from a template (tall stack of tracks) a track added from the Music tab is brought into view.
    const audioIds = (): Promise<string[]> =>
      exec<string[]>(`${T}.editor.activeShort().tracks.flatMap((t) => t.items).filter((i) => i.type === 'audio').map((i) => i.id)`);
    await exec(
      `(async () => { const t = ${T}.templates.findTemplate('talking-head'); await ${T}.templates.createShortFromTemplate(t, { ...${T}.templates.startingValues(t), main: { mediaId: ${id}, sourceIn: 0 } }); })()`,
    );
    await sleep(1500);
    await exec(
      `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Music' && b.getAttribute('aria-selected') !== 'true')?.click()`,
    );
    await sleep(500);
    const origShortId = await exec<string>(`${T}.state().doc.project.shorts[0].id`);
    const idsBefore = await audioIds();
    await exec(`${T}.playback.seek(0.5e6)`);
    await exec(`${T}.music.addTrack(${M}.results[0], 'timeline')`);
    await waitFor(
      'effect added to the template short',
      `${T}.editor.activeShort().tracks.flatMap((t) => t.items).filter((i) => i.type === 'audio').length > ${idsBefore.length}`,
      30_000,
    );
    await sleep(800);
    const idsAfter = await audioIds();
    const newId = idsAfter.find((x) => !idsBefore.includes(x)) ?? '';
    out['templateAdd'] = await exec<{ found: boolean; visible: boolean; tab: string }>(
      `(() => { const el = document.querySelector('[data-item-id=${JSON.stringify(newId)}]'); if (!el) return { found: false, visible: false, tab: '' }; const sc = el.closest('.overflow-auto'); const r = el.getBoundingClientRect(); const c = sc.getBoundingClientRect(); return { found: true, visible: r.top >= c.top + 20 && r.bottom <= c.bottom + 1, tab: document.querySelector('[role=tab][aria-selected=true]')?.textContent ?? '' }; })()`,
    );
    await shot('19g-music-added-template-short-dark');
    // Left alone for a while, then back to the short the rest of this flow (and its export) is about; its sound plays.
    await sleep(7000);
    await exec(`${T}.editor.setActiveShort(${JSON.stringify(origShortId)})`);
    await sleep(800);
    await exec(`${T}.playback.seek(0); ${T}.playback.togglePlay()`);
    await sleep(3000);
    out['soundAfterSource'] = await exec<string[]>(
      `${T}.state().notices.map((n) => n.text).filter((t) => /Audio for a clip|disposed/.test(t))`,
    );
    await exec(`${T}.playback.pause()`);

    // 10. Rate-limited sources give a plain message, not a crash.
    await clickButton('Music', '[role=radiogroup][aria-label="What to search for"]');
    await sleep(300);
    await box('ratelimit');
    await waitFor('rate-limit message', 'document.querySelector("[data-testid=music-results] [role=alert]")', 20_000);
    out['rateLimit'] = await alertText();
    await sleep(300);
    await shot('19f-music-rate-limited-dark');

    // 11. The short with its music exports with sound.
    const file2 = await exportActive('');
    await closeDialog();
    out['export'] = await probeExport(file2.file);
    await dropStandInFiles();
    return out;
  };

  try {
    await mkdir(request.dir, { recursive: true });
    if (wc.isLoading()) await new Promise<void>((r) => wc.once('did-finish-load', () => r()));
    await sleep(800);
    // Start from the dark theme.
    await exec(`localStorage.setItem('clipper.theme', 'dark')`);
    await exec(`localStorage.removeItem('clipper.libraryOpen')`);
    await exec(
      `['transform','crop','masks','speed','audio','transition','effects','sound-effects','layout','text','text-look','animation','placement','card','preset','frame','template'].forEach((id) => localStorage.setItem('clipper.section.' + id, '1'))`,
    );
    wc.reload();
    await new Promise<void>((r) => wc.once('did-finish-load', () => r()));
    await waitFor('test hooks', `${T}`, 10_000);
    // Exports go to the capture folder, starting from the default options.
    devDialogs.folder = request.dir;
    await exec(`window.clipper.settings.pickFolder('export')`);
    devDialogs.folder = null;
    await exec(`localStorage.removeItem('clipper.exportOptions')`);
    await sleep(600);
    await shot('01-welcome-dark');

    if (
      !request.linkOnly &&
      !request.templatesOnly &&
      !request.masksOnly &&
      !request.musicOnly &&
      !request.framesOnly &&
      !request.importOnly &&
      !request.uiOnly
    )
      report['goldenFrames'] = await goldenFrames(exec, request);
    if (request.goldenOnly) {
      report['ok'] = true;
      return;
    }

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
      if (request.templatesOnly) {
        report['templates'] = await templatesFlow();
        report['ok'] = true;
        return;
      }
      const video = media.find((m) => m.hasVideo && m.status === 'ready');
      if (request.masksOnly) {
        if (!video) throw new Error('No video was imported');
        report['masks'] = await masksFlow(video.id);
        report['ok'] = true;
        return;
      }
      if (request.uiOnly) {
        if (!video) throw new Error('No video was imported');
        report['ui'] = { ...(await uiFlow(video.id)), home: await homeFlow() };
        report['ok'] = true;
        return;
      }
      if (request.importOnly) {
        report['import'] = await importFlow();
        report['ok'] = true;
        return;
      }
      if (request.framesOnly) {
        if (!video) throw new Error('No video was imported');
        report['frames'] = await framesFlow(video.id);
        report['ok'] = true;
        return;
      }
      if (request.musicOnly) {
        if (!video) throw new Error('No video was imported');
        report['music'] = await musicFlow(video.id);
        report['ok'] = true;
        return;
      }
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
        await exec(`${T}.playback.setSafeZones(false); ${T}.editor.select([]); ${T}.playback.seek(2.5e6)`);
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

        // Noise reduction: turn it on for the jump cut's sound, wait for the cleaned copy, export with it.
        const t0 = Date.now();
        await exec(
          `${T}.editor.commitShort('Noise reduction', (s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, items: t.items.map((i) => (i.type === 'audio' ? { ...i, effects: [...i.effects, ${T}.core.newEffect('noise-reduction', { level: 'light' })] } : i)) })) }))`,
        );
        const copy = `${T}.state().media[${v}]?.cleaned?.['noise-reduction-light']`;
        await waitFor('cleaned audio', `!!(${copy}?.url || ${copy}?.error)`, 60_000);
        report['denoise'] = { ms: Date.now() - t0, error: await exec<string | null>(`${copy}?.error ?? null`) };
        await sleep(300);
        const cleaned = await exportActive('');
        await closeDialog();
        exports.push({ short: 'denoised', ...cleaned, ...(await probeExport(cleaned.file)) });

        // Timeline furniture: Ctrl+D at the cut (dissolve + cross-fade), a named marker, audio fades,
        // a keyframed clip; the transition stays selected for the screenshot.
        await exec(`${T}.playback.seek(2.9e6); ${T}.editor.addDefaultTransitionsAt(2.9e6, ['video', 'audio'])`);
        await exec(`${T}.editor.addMarkerAt(1e6)`);
        await exec(
          `(() => { const e = ${T}.editor; const s = e.activeShort(); e.editMarker(s.markers[0].id, 'Rename marker', { name: 'Hook' }); e.addMarkerAt(4.5e6); })()`,
        );
        await exec(
          `${T}.editor.commitShort('Fades', (s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, items: t.items.map((i, n) => (i.type === 'audio' && n === 0 ? { ...i, fadeIn: 500000 } : i.type === 'video' && n === 1 ? { ...i, speed: 1, keyframes: { 'transform.scale': [{ t: 0, v: 1, ease: 'linear' }, { t: 1500000, v: 1.2, ease: 'ease-in-out' }] } } : i)) })) }))`,
        );
        const trId = await exec<string>(`${T}.editor.activeShort().tracks.flatMap((t) => t.transitions)[0]?.id ?? ''`);
        report['transitions'] = await exec<number>(`${T}.editor.activeShort().tracks.reduce((n, t) => n + t.transitions.length, 0)`);
        report['markers'] = await exec<number>(`${T}.editor.activeShort().markers.length`);
        const clipId = await exec<string>(`${T}.editor.activeShort().tracks.find((t) => t.kind === 'video').items[1].id`);
        await exec(`${T}.editor.select([${JSON.stringify(clipId)}, ${JSON.stringify(trId)}], { linked: false })`);
        await sleep(800);
        await shot('08c-timeline-style-dark');

        // Style: a hook title from the text library, a punch-in on the second clip and music under
        // it all (the ROADMAP v0.2 exit recipe), with Properties showing the text and the effect;
        // then the styled short is exported.
        const music = media.find((m) => !m.hasVideo && m.status === 'ready');
        if (music)
          await exec(
            `(() => { const e = ${T}.editor; const m = e.mediaAsset(${JSON.stringify(music.id)}); e.commitShort('Add music', (s) => { const a2 = s.tracks.findIndex((t, i) => t.kind === 'audio' && i > s.tracks.findIndex((u) => u.kind === 'audio')); const r = ${T}.core.insertClip(s, { media: m, sourceIn: 0, sourceOut: 6e6, at: 0, audioTrackIndex: a2 }); return ${T}.core.mapItems(r.short, (i) => (r.ids.includes(i.id) ? { ...i, volumeDb: -10, fadeOut: 1e6 } : i)); }); })()`,
          );
        await exec(`${T}.editor.addTextFromPreset(${T}.core.textPreset('hook-bold'), 0); ${T}.playback.seek(1.2e6)`);
        await sleep(900);
        await exec(
          `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Properties' && b.getAttribute('aria-selected') !== 'true')?.click()`,
        );
        await sleep(300);
        await shot('08d-text-inspector-dark');
        await exec(
          `${T}.editor.addEffectTo('punch-in', 0, ${JSON.stringify(clipId)}); ${T}.editor.select([${JSON.stringify(clipId)}], { linked: false }); ${T}.playback.seek(4.2e6)`,
        );
        await exec(
          `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Properties' && b.getAttribute('aria-selected') !== 'true')?.click()`,
        );
        await sleep(900);
        await shot('08e-effects-inspector-dark');
        report['style'] = await exec(
          `(() => { const items = ${T}.editor.activeShort().tracks.flatMap((t) => t.items); return { texts: items.filter((i) => i.type === 'text').length, effects: items.reduce((n, i) => n + (i.effects ? i.effects.length : 0), 0), music: items.filter((i) => i.type === 'audio' && i.mediaId === ${JSON.stringify(music?.id ?? '')}).length }; })()`,
        );
        const styled = await exportActive('');
        await closeDialog();
        exports.push({ short: 'styled', ...styled, ...(await probeExport(styled.file)) });
        report['batch'] = await batchExport();
        report['formats'] = await formatMatrix(shortId);
        report['content'] = await contentPacks();
        const podcast = media.find((m) => m.name.includes('podcast_two_speakers') && m.status === 'ready');
        if (podcast) report['layout'] = await podcastLayout(podcast.id);
        report['templates'] = await templatesFlow();
        report['masks'] = await masksFlow(video.id);
        report['music'] = await musicFlow(video.id);
        await exec(
          `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'My library' && b.getAttribute('aria-selected') !== 'true')?.click()`,
        );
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

    if (request.link) report['link'] = await linkImport(request.link);

    // There are no view tabs: the editor is all the app shows.
    report['viewTabs'] = await exec<number>(`document.querySelectorAll('nav[aria-label="Views"]').length`);
    // The theme is chosen in Settings now; switch it the same way.
    await exec(`${T}.app.getState().setTheme('light')`);
    await waitFor('light theme', `document.documentElement.dataset.theme === 'light'`, 5000);
    await waitFor('editor view', `document.querySelector('[role=tablist][aria-label=Library]')`, 5000);
    await sleep(2000);
    await shot('12-editor-light');
    await exec(`${T}.editor.setMode('source')`);
    await waitFor('source mode', `${T}.state().mode === 'source'`, 5000);
    await sleep(1500);
    log.info();
    await shot('13-source-light');
    report['settings'] = await settingsScreens();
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
    devDialogs.folder = null;
    app.quit();
  }
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

async function probeExport(file: string): Promise<{ durationSec: number | null; streams: string[]; loudness: number | null }> {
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
    loudness: (json.streams ?? []).some((s) => s.codec_type === 'audio')
      ? ((await measureLoudness(ffmpegPath(), file))?.inputI ?? null)
      : null,
  };
}

/** Colour (RGB) of the top and bottom thirds of the exported frame at `atSec`, from a 9×16 copy of it. */
async function exportPixels(file: string, atSec: number): Promise<{ top: number[]; bottom: number[] }> {
  const res = await runProcess(
    ffmpegPath(),
    ['-v', 'error', '-ss', String(atSec), '-i', file, '-frames:v', '1', '-vf', 'scale=9:16', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
    { captureStdout: true },
  );
  const px = (x: number, y: number): number[] => [0, 1, 2].map((c) => res.stdout[(y * 9 + x) * 3 + c] ?? 0);
  return { top: px(4, 3), bottom: px(4, 12) };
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

import { app, type BrowserWindow } from 'electron';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { log } from './logging';
import type { MediaRegistry } from './media-registry';

/**
 * Development-only UI smoke test. With CLIPPER_CAPTURE=<dir> (and optionally
 * CLIPPER_CAPTURE_MEDIA=a.mp4,b.mp4) an unpackaged build imports the media, takes screenshots of
 * the main screens in both themes, writes them as PNGs and quits. Never active in the installed
 * app.
 */
export function captureRequest(): { dir: string; media: string[] } | null {
  const dir = process.env['CLIPPER_CAPTURE'];
  if (!dir || app.isPackaged) return null;
  const media = (process.env['CLIPPER_CAPTURE_MEDIA'] ?? '')
    .split(',')
    .filter(Boolean)
    .map((p) => resolve(p));
  return { dir: resolve(dir), media };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function runCapture(win: BrowserWindow, registry: MediaRegistry, request: { dir: string; media: string[] }): Promise<void> {
  const wc = win.webContents;
  const exec = (code: string): Promise<unknown> => wc.executeJavaScript(code, true);
  const shot = async (name: string): Promise<void> => {
    const image = await wc.capturePage();
    await writeFile(join(request.dir, `${name}.png`), image.toPNG());
    log.info(`capture: ${name}.png`);
  };
  const click = (selector: string): Promise<unknown> => exec(`document.querySelector(${JSON.stringify(selector)})?.click()`);

  try {
    await mkdir(request.dir, { recursive: true });
    if (wc.isLoading()) await new Promise<void>((r) => wc.once('did-finish-load', () => r()));
    await sleep(1200);
    // Start from the dark theme.
    await exec(`localStorage.setItem('clipper.theme', 'dark')`);
    wc.reload();
    await new Promise<void>((r) => wc.once('did-finish-load', () => r()));
    await sleep(1200);
    await shot('01-editor-empty-dark');

    if (request.media.length) {
      for (const p of request.media) registry.allow(p);
      await exec(`window.clipper.media.ingest(${JSON.stringify(request.media)})`);
      // Wait for all media to be ready (or failed), up to a minute.
      for (let i = 0; i < 120; i++) {
        const pending = await exec(
          `[...document.querySelectorAll('[role=progressbar]')].length + (document.querySelectorAll('ul li').length < ${request.media.length} ? 1 : 0)`,
        );
        if (pending === 0) break;
        await sleep(500);
      }
      await sleep(1500);
      await shot('02-editor-media-dark');
      // Play for a moment so the preview shows motion and stats.
      await click('[aria-label="Playback stats"]');
      await click('[aria-label="Play (Space)"]');
      await sleep(2500);
      await shot('03-editor-playing-dark');
      await click('[aria-label="Pause (Space)"]');
      // A phone clip stored sideways must show upright.
      await click('ul li:nth-child(2) [role=button]');
      await sleep(1500);
      await shot('03b-editor-rotated-dark');
    }

    await click('nav[aria-label="Views"] button:nth-child(2)');
    await sleep(800);
    await shot('04-lab-dark');

    // Theme button cycles dark → light.
    await click('[aria-label^="Dark theme"]');
    await sleep(500);
    await shot('05-lab-light');
    await click('nav[aria-label="Views"] button:nth-child(1)');
    await sleep(800);
    await shot('06-editor-light');
    // Leave the theme as it was.
    await exec(`localStorage.setItem('clipper.theme', 'dark')`);
  } catch (err) {
    log.error('capture failed', err);
    process.exitCode = 1;
  } finally {
    app.quit();
  }
}

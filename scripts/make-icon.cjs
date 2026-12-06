/**
 * Renders apps/desktop/build/icon.svg to icon.png (512×512) with Electron's own Chromium, so no
 * image tools are needed. electron-builder turns the PNG into the .ico.
 *
 *   npx electron scripts/make-icon.cjs
 */
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const buildDir = join(__dirname, '..', 'apps', 'desktop', 'build');
const SIZE = 512;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const svg = readFileSync(join(buildDir, 'icon.svg'), 'utf8');
  const html = `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg style="width:${SIZE}px;height:${SIZE}px;display:block" `)}</body></html>`;
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    frame: false,
    transparent: true,
    useContentSize: true,
    webPreferences: { offscreen: true, javascript: false },
  });
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`);
  await new Promise((r) => setTimeout(r, 300));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE });
  writeFileSync(join(buildDir, 'icon.png'), image.resize({ width: SIZE, height: SIZE }).toPNG());
  console.log(`wrote ${join(buildDir, 'icon.png')}`);
  app.quit();
});

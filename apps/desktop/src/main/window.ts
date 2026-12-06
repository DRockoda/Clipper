import { BrowserWindow, nativeTheme, shell } from 'electron';
import { join } from 'node:path';

const COLORS = {
  dark: { bg: '#0d0e10', bar: '#15171a', symbol: '#a0a6ae' },
  light: { bg: '#f3f4f6', bar: '#ffffff', symbol: '#565e69' },
};

export const TITLE_BAR_HEIGHT = 40;

function palette(): (typeof COLORS)['dark'] {
  return nativeTheme.shouldUseDarkColors ? COLORS.dark : COLORS.light;
}

export function createMainWindow(options: { bench?: boolean } = {}): BrowserWindow {
  const colors = palette();
  const win = new BrowserWindow({
    width: options.bench ? 900 : 1440,
    height: options.bench ? 1000 : 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: 'The Clipper',
    backgroundColor: colors.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: colors.bar, symbolColor: colors.symbol, height: TITLE_BAR_HEIGHT },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      // Benchmarks must not be throttled if the window loses focus.
      backgroundThrottling: !options.bench && !process.env['CLIPPER_CAPTURE'],
    },
  });

  win.once('ready-to-show', () => win.show());

  // The app never navigates away or opens windows; external links go to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));

  return win;
}

/** Keeps the native window-control area in step with the app theme. */
export function syncTitleBar(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  const colors = palette();
  win.setBackgroundColor(colors.bg);
  win.setTitleBarOverlay({ color: colors.bar, symbolColor: colors.symbol, height: TITLE_BAR_HEIGHT });
}

/** True if an IPC message comes from our own renderer (dev server or packaged file). */
export function isTrustedSender(frameUrl: string | undefined): boolean {
  if (!frameUrl) return false;
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl && frameUrl.startsWith(devUrl)) return true;
  return frameUrl.startsWith('file://');
}

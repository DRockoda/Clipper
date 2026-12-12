import { app, type BrowserWindow, nativeTheme } from 'electron';
import { join } from 'node:path';
import { parseBenchArgs } from './bench';
import { captureRequest, runCapture } from './dev-capture';
import { registerIpc } from './ipc';
import { registerProfileIpc } from './ipc-profiles';
import { registerServices } from './ipc-services';
import { attachCloseGuard, registerProjectIpc } from './ipc-projects';
import { log, setupLogging } from './logging';
import { registerMediaProtocol, registerMediaScheme } from './media-protocol';
import { MediaRegistry } from './media-registry';
import { ffmpegAvailable, localDataDir } from './paths';
import { savedMemoryLimitMb } from './settings';
import { initUpdater } from './updater';
import { createMainWindow, syncTitleBar } from './window';

setupLogging();
registerMediaScheme();

const bench = parseBenchArgs(process.argv);
if (bench?.gpu === 'low') app.commandLine.appendSwitch('force_low_power_gpu');
if (bench?.gpu === 'high') app.commandLine.appendSwitch('force_high_performance_gpu');

app.setAppUserModelId('com.theclipper.app');
// Browser cache/session data is machine-local, not roaming.
const captureDir = captureRequest()?.dir;
app.setPath('sessionData', captureDir ? join(captureDir, 'session') : join(localDataDir(), 'session'));
// Capture runs keep their own settings, recents, autosaves and page storage (panel sizes, theme): they start fresh and leave the user's alone.
if (captureDir) {
  app.setPath('userData', join(captureDir, 'user-data'));
  // Keep painting while other windows cover this one, so screenshots show the current state.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
}

// "Most memory to use" from Settings → Performance: the pages and the export workers stop growing there.
const memoryLimit = savedMemoryLimitMb();
if (memoryLimit) app.commandLine.appendSwitch('js-flags', `--max-old-space-size=${memoryLimit}`);

const registry = new MediaRegistry();
let mainWindow: BrowserWindow | null = null;

if (!bench && !process.env['CLIPPER_CAPTURE'] && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    log.info(`The Clipper ${app.getVersion()} starting (packaged: ${app.isPackaged}, ffmpeg: ${ffmpegAvailable()})`);
    registerMediaProtocol(registry);
    const { derived } = registerIpc({ getWindow: () => mainWindow, registry, bench });
    registerProjectIpc({ getWindow: () => mainWindow, registry });
    const services = registerServices({ getWindow: () => mainWindow, registry });
    registerProfileIpc({ getWindow: () => mainWindow, registry });
    app.on('before-quit', () => {
      derived.cancelAll();
      services.links.stopAll();
      services.tools.stop();
      services.content.stop();
      services.exports.stopAll();
    });
    mainWindow = createMainWindow({ bench: !!bench });
    // Capture runs quit with unsaved changes on purpose.
    if (!bench && !captureRequest()) attachCloseGuard(mainWindow);
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
    nativeTheme.on('updated', () => {
      if (mainWindow) syncTitleBar(mainWindow);
    });
    if (!bench) initUpdater(mainWindow);
    const capture = captureRequest();
    if (capture) void runCapture(mainWindow, registry, capture);
  });

  app.on('window-all-closed', () => app.quit());
}

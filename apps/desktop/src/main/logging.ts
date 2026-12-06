import log from 'electron-log/main';

/**
 * Local logs only (docs/SPEC.md §12): %APPDATA%\The Clipper\logs\main.log. Nothing is sent
 * anywhere. Uncaught errors are logged instead of crashing silently.
 */
export function setupLogging(): typeof log {
  log.transports.file.level = 'info';
  log.transports.file.maxSize = 5 * 1024 * 1024;
  log.transports.console.level = process.env.NODE_ENV === 'production' ? 'warn' : 'info';
  log.errorHandler.startCatching({ showDialog: false });
  return log;
}

export { log };

import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { log } from './logging';
import { isTrustedSender } from './window';

/** Registers an IPC handler that rejects messages not sent by our own renderer. */
export function handle<A extends unknown[], R>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: A) => R | Promise<R>): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event.senderFrame?.url)) {
      log.warn(`blocked IPC ${channel} from ${event.senderFrame?.url}`);
      throw new Error('Untrusted sender');
    }
    return fn(event, ...(args as A));
  });
}

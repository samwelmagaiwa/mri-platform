import type { App } from 'electron';
import * as path from 'node:path';

/**
 * Where the server address, logs, downloaded updates and each reader's preferences are kept. Electron would name this
 * folder after the product; it is fixed here so that renaming the product loses nothing on installed computers.
 */
export const USER_DATA_FOLDER = 'MNH PACS';

/** A folder given on the command line (tests use a temporary one) still wins. */
export function keepUserDataFolder(app: Pick<App, 'commandLine' | 'getPath' | 'setPath'>): void {
  if (app.commandLine.hasSwitch('user-data-dir')) return;
  app.setPath('userData', path.join(app.getPath('appData'), USER_DATA_FOLDER));
}

import { app, net, protocol, session } from 'electron';
import { spawn } from 'node:child_process';
import * as path from 'node:path';
import { Config } from './config';
import { HandleRegistry } from './handles';
import { registerIpc } from './ipc';
import { log } from './log';
import { createAppProtocolHandler } from './protocol';
import { createApiProxy } from './proxy';
import { APP_SCHEME, isAppUrl } from './security';
import { SessionVault, type FetchLike } from './session';
import { UPDATE_PUBLIC_KEY } from './update-key';
import { Updater } from './updater';
import { keepUserDataFolder } from './user-data';
import { lockDownSession, PARTITION, WindowManager } from './windows';

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

keepUserDataFolder(app); // before anything reads a path, including the single-instance lock
app.enableSandbox();
app.commandLine.appendSwitch('disable-features', 'Translate,MediaRouter');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void start();
}

async function start(): Promise<void> {
  await app.whenReady();

  const config = new Config();
  config.load();
  const handles = new HandleRegistry();

  // Main-process network access (the proxy) goes through the default session, never the renderer's.
  const fetcher: FetchLike = (url, init) => net.fetch(url, init as RequestInit & { bypassCustomProtocolHandlers?: boolean });

  const windows = new WindowManager(() => {
    windows.closeViewers();
    app.quit();
  });

  const vault = new SessionVault({
    origin: () => config.server,
    fetcher,
    onExpired: () => {
      log('info', 'session ended: refresh refused by the server');
      windows.closeViewers();
      windows.broadcast('desktop:session-expired');
    },
  });

  const api = createApiProxy({ vault, origin: () => config.server, fetcher });
  const rendererDir = path.join(app.getAppPath(), 'renderer');
  const appHandler = createAppProtocolHandler({ rendererDir, handles, api });

  const ses = session.fromPartition(PARTITION);
  lockDownSession(ses);
  ses.protocol.handle(APP_SCHEME, appHandler);

  // Only an installed build updates itself: a development run or an unpacked build has nothing to replace.
  const updater = new Updater({
    current: app.getVersion(),
    publicKeyPem: UPDATE_PUBLIC_KEY,
    origin: () => config.server,
    fetcher,
    stagingDir: () => path.join(app.getPath('userData'), 'updates'),
    enabled: app.isPackaged && process.platform === 'win32' && process.env['MNH_PACS_NO_UPDATE'] !== '1',
    launch: (installer, args) => {
      const child = spawn(installer, args, { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => log('error', 'update installer could not be started'));
      child.unref();
    },
    quit: () => {
      windows.closeViewers();
      app.quit();
    },
    onState: (state) => windows.broadcast('desktop:update-state', state),
    viewerOpen: () => windows.hasViewers(),
    log,
  });

  registerIpc({
    config,
    updater,
    vault,
    handles,
    windows,
    apiFetch: (apiPath) => api(new Request(`app://pacsplus${apiPath}`, { method: 'GET' })),
  });

  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
    wc.on('will-navigate', (ev, url) => {
      if (!isAppUrl(url)) ev.preventDefault();
    });
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  app.on('second-instance', () => windows.focusMain());
  app.on('window-all-closed', () => app.quit());
  // Not before-quit: a window can still refuse to close (unsaved work), and the session has to survive that.
  app.on('will-quit', () => vault.clear());

  // Once the window has loaded, so that its loading screen can be seen before an install closes the application.
  windows.openWorklist().webContents.once('did-finish-load', () => void updater.updateOnOpen());
  updater.start();
  log('info', `started v${app.getVersion()}`);
}

import { app, net, protocol, session } from 'electron';
import * as path from 'node:path';
import { Config } from './config';
import { HandleRegistry } from './handles';
import { registerIpc } from './ipc';
import { log } from './log';
import { createAppProtocolHandler } from './protocol';
import { createApiProxy } from './proxy';
import { APP_SCHEME, isAppUrl } from './security';
import { SessionVault, type FetchLike } from './session';
import { lockDownSession, PARTITION, WindowManager } from './windows';

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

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

  registerIpc({
    config,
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
  app.on('before-quit', () => vault.clear());

  windows.openWorklist();
  log('info', `started v${app.getVersion()}`);
}

import { app, BrowserWindow, dialog, screen, type Session } from 'electron';
import * as path from 'node:path';
import { APP_ORIGIN, isAppUrl, type ViewerRequestClean } from './security';
import { log } from './log';

export const PARTITION = 'persist:pacsplus';

const BG = '#2b2c30';

function baseOptions(): Electron.BrowserWindowConstructorOptions {
  return {
    show: false,
    backgroundColor: BG,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: BG, symbolColor: '#e6e7ea', height: 28 },
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      partition: PARTITION,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      safeDialogs: true,
      devTools: !app.isPackaged,
    },
  };
}

/** A page blocks unloading while it holds unsaved work; ask what to do instead of closing silently (or not at all). */
function askBeforeDiscarding(win: BrowserWindow, text: { stay: string; message: string; detail: string }): void {
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Close without saving', text.stay], defaultId: 1, cancelId: 1, noLink: true,
      title: 'Unsaved changes', message: text.message, detail: text.detail,
    });
    if (choice === 0) event.preventDefault(); // preventDefault here means "go ahead and unload"
  });
}

/** Owns every BrowserWindow. Windows can only ever show `app://pacsplus/…`. */
export class WindowManager {
  private worklist: BrowserWindow | null = null;
  private readonly viewers = new Set<BrowserWindow>();

  constructor(private readonly onWorklistClosed: () => void) {}

  /** True for a window created here: IPC senders are checked against this. */
  owns(wc: Electron.WebContents): boolean {
    return BrowserWindow.fromWebContents(wc) !== null && (this.worklist?.webContents === wc || [...this.viewers].some((w) => w.webContents === wc));
  }

  windowOf(wc: Electron.WebContents): BrowserWindow | null {
    return BrowserWindow.fromWebContents(wc);
  }

  private harden(win: BrowserWindow): void {
    const wc = win.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e, url) => {
      if (!isAppUrl(url)) e.preventDefault();
    });
    wc.on('will-redirect', (e, url) => {
      if (!isAppUrl(url)) e.preventDefault();
    });
    win.once('ready-to-show', () => win.show());
    // Diagnostics only: why a window stayed empty or crashed (no patient data is logged, only error text).
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (isMainFrame) log('error', `window failed to load (${code} ${desc}) ${isAppUrl(url) ? url.split('#')[0] : 'non-app url'}`);
    });
    wc.on('render-process-gone', (_e, details) => log('error', `window process ended: ${details.reason}`));
    wc.on('unresponsive', () => log('warn', 'window is not responding'));
    wc.on('console-message', (e) => {
      if (e.level === 'error') log('error', `window error: ${String(e.message).slice(0, 300)}`);
    });
  }

  openWorklist(): BrowserWindow {
    if (this.worklist && !this.worklist.isDestroyed()) {
      if (this.worklist.isMinimized()) this.worklist.restore();
      this.worklist.focus();
      return this.worklist;
    }
    const { workArea } = screen.getPrimaryDisplay();
    const win = new BrowserWindow({
      ...baseOptions(),
      width: Math.min(1500, workArea.width),
      height: Math.min(900, workArea.height),
      minWidth: 1100,
      minHeight: 640,
      title: 'MNH-MLG PACS – Worklist',
    });
    this.worklist = win;
    this.harden(win);
    askBeforeDiscarding(win, {
      stay: 'Keep editing', message: 'A report has changes that are not saved.', detail: 'Choose Keep editing, then save the report.',
    });
    win.on('closed', () => {
      this.worklist = null;
      this.onWorklistClosed();
    });
    void win.loadURL(`${APP_ORIGIN}/index.html#/worklist`);
    return win;
  }

  openViewer(req: ViewerRequestClean): BrowserWindow {
    const q = new URLSearchParams();
    if (req.localHandleId) {
      q.set('h', req.localHandleId);
      q.set('u', (req.localStudyUids ?? []).join(','));
    } else {
      q.set('studies', req.studyIds.join(','));
    }
    if (req.mode !== 'normal') q.set('mode', req.mode);
    // Cascade a little so several viewers do not sit exactly on top of each other.
    const offset = (this.viewers.size % 5) * 24;
    const { workArea } = screen.getDisplayMatching(this.worklist?.getBounds() ?? screen.getPrimaryDisplay().bounds);
    const win = new BrowserWindow({
      ...baseOptions(),
      x: workArea.x + offset,
      y: workArea.y + offset,
      width: workArea.width - offset,
      height: workArea.height - offset,
      minWidth: 900,
      minHeight: 600,
      title: 'MNH-MLG PACS – Viewer',
    });
    this.viewers.add(win);
    log('info', `viewer opened (${req.localHandleId ? 'local folder' : `${req.studyIds.length} exam(s)`}, mode ${req.mode})`);
    this.harden(win);
    askBeforeDiscarding(win, {
      stay: 'Keep viewing', message: 'This exam has annotations or key images that are not saved.',
      detail: 'Press Ctrl+S in the viewer to save them to the server.',
    });
    win.on('closed', () => this.viewers.delete(win));
    win.once('ready-to-show', () => win.maximize());
    void win.loadURL(`${APP_ORIGIN}/index.html#/viewer?${q.toString()}`);
    return win;
  }

  moveToNextDisplay(win: BrowserWindow): void {
    const displays = screen.getAllDisplays();
    if (displays.length < 2) return;
    const current = screen.getDisplayMatching(win.getBounds());
    const idx = displays.findIndex((d) => d.id === current.id);
    const next = displays[(idx + 1) % displays.length];
    const wasFull = win.isFullScreen();
    if (wasFull) win.setFullScreen(false);
    win.unmaximize();
    win.setBounds(next.workArea);
    win.maximize();
    if (wasFull) win.setFullScreen(true);
  }

  hasViewers(): boolean {
    return [...this.viewers].some((w) => !w.isDestroyed());
  }

  closeViewers(): void {
    for (const w of [...this.viewers]) if (!w.isDestroyed()) w.close();
  }

  broadcast(channel: string, payload?: unknown): void {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload);
  }

  focusMain(): void {
    const w = this.worklist ?? [...this.viewers][0];
    if (!w || w.isDestroyed()) return;
    if (w.isMinimized()) w.restore();
    w.focus();
  }
}

/** Denies everything except what a viewer needs, and blocks all network access that bypasses the proxy. */
export function lockDownSession(ses: Session): void {
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'fullscreen' || permission === 'clipboard-sanitized-write'));
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen' || permission === 'clipboard-sanitized-write');
  ses.setDevicePermissionHandler(() => false);
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, cb) => cb({ cancel: true }));
}

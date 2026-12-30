import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, screen, type IpcMainInvokeEvent } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { DesktopInfo, FileFilter, FolderListing, PickedLocation, ServerUrlResult } from '../shared/desktop-api';
import type { InstallOutcome, UpdateState } from '../shared/update-types';
import type { Config } from './config';
import { HandleRegistry, listFolder, MAX_WRITE_BYTES, prepareWrite, readHeadInside, readInside, UserError, validHeadBytes, writeInside } from './handles';
import { log } from './log';
import { isAppUrl, parsePngDataUrl, sanitizeFileName, validateApiRequest, validateViewerRequest } from './security';
import type { SessionVault } from './session';
import { UpdateError } from './update-manifest';
import type { Updater } from './updater';
import type { WindowManager } from './windows';

export interface IpcDeps {
  config: Config;
  vault: SessionVault;
  handles: HandleRegistry;
  windows: WindowManager;
  updater: Updater;
  /** Authenticated fetch against the PACS server (same proxy the renderer uses). */
  apiFetch: (apiPath: string) => Promise<Response>;
}

const PRINT_PAGE = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file:; style-src 'unsafe-inline'">
<style>@page{margin:6mm}html,body{margin:0;height:100%;background:#000}img{display:block;width:100%;height:100%;object-fit:contain}</style>
<img src="sheet.png" alt="">`;

const GENERIC_ERROR = 'The operation could not be completed.';

/**
 * Registers every `desktop:*` channel. Each handler first proves the caller is one of our windows
 * showing our own pages, validates its arguments, and reports failures without leaking paths.
 */
export function registerIpc(deps: IpcDeps): void {
  const { config, vault, handles, windows, updater } = deps;

  function handle<A extends unknown[], R>(channel: string, fn: (e: IpcMainInvokeEvent, ...args: A) => Promise<R> | R): void {
    ipcMain.handle(channel, async (e, ...args) => {
      const url = e.senderFrame?.url ?? '';
      if (!isAppUrl(url) || !windows.owns(e.sender) || e.senderFrame !== e.sender.mainFrame) {
        log('warn', `blocked IPC ${channel} from an untrusted sender`);
        throw new Error('Not allowed.');
      }
      try {
        return await fn(e, ...(args as A));
      } catch (err) {
        if (err instanceof UserError) throw new Error(err.message);
        log('error', `IPC ${channel} failed: ${err instanceof Error ? err.name : 'error'}`);
        throw new Error(GENERIC_ERROR);
      }
    });
  }

  const str = (v: unknown, max = 500): string => {
    if (typeof v !== 'string' || v.length > max) throw new UserError('Invalid argument.');
    return v;
  };
  const filters = (v: unknown): Electron.FileFilter[] => {
    if (!Array.isArray(v) || v.length > 8) return [];
    return (v as FileFilter[])
      .filter((f) => f && typeof f.name === 'string' && Array.isArray(f.extensions))
      .map((f) => ({ name: f.name.slice(0, 60), extensions: f.extensions.filter((x) => typeof x === 'string' && /^[a-z0-9*]{1,10}$/i.test(x)).slice(0, 12) }));
  };

  handle('desktop:get-info', (): DesktopInfo => ({
    version: app.getVersion(),
    platform: process.platform,
    serverUrl: config.server,
    secureTransport: config.secure,
    updatesEnabled: updater.snapshot.status !== 'disabled',
    displayCount: screen.getAllDisplays().length,
  }));

  handle('desktop:set-server-url', (_e, url: unknown): ServerUrlResult => {
    const res = config.setServer(str(url, 300));
    if (res.ok) {
      vault.clear(); // a different server means a different session
      log('info', `server address changed to ${res.serverUrl}`);
    }
    return res;
  });

  handle('desktop:open-viewer', (_e, req: unknown) => {
    const v = validateViewerRequest(req);
    if (!v.ok) throw new UserError(v.error);
    if (v.value.localHandleId && !handles.get(v.value.localHandleId)) throw new UserError('The DICOM folder is no longer available. Pick it again.');
    windows.openViewer(v.value);
  });
  handle('desktop:open-worklist', () => {
    windows.openWorklist();
  });
  handle('desktop:close-window', (e) => {
    windows.windowOf(e.sender)?.close();
  });
  handle('desktop:set-fullscreen', (e, on: unknown) => {
    const win = windows.windowOf(e.sender);
    if (!win) return false;
    win.setFullScreen(on === true);
    return win.isFullScreen();
  });
  handle('desktop:next-display', (e) => {
    const win = windows.windowOf(e.sender);
    if (win) windows.moveToNextDisplay(win);
  });
  handle('desktop:quit', () => {
    app.quit();
  });

  handle('desktop:pick-folder', async (e, purpose: unknown): Promise<PickedLocation | null> => {
    const p = purpose === 'dicom-cd' || purpose === 'export' || purpose === 'conference' ? purpose : null;
    if (!p) throw new UserError('Invalid argument.');
    const title = p === 'dicom-cd' ? 'Select the DICOM CD / folder' : p === 'export' ? 'Select the export folder' : 'Select the conference folder';
    const win = windows.windowOf(e.sender);
    const opts: Electron.OpenDialogOptions = { title, properties: p === 'dicom-cd' ? ['openDirectory'] : ['openDirectory', 'createDirectory'] };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    const h = handles.add(res.filePaths[0], { writable: p !== 'dicom-cd' });
    log('info', `folder selected for ${p}`);
    return { handleId: h.id, name: h.name };
  });

  handle('desktop:pick-files', async (e, f: unknown, multi: unknown): Promise<PickedLocation | null> => {
    const win = windows.windowOf(e.sender);
    const opts: Electron.OpenDialogOptions = { title: 'Select files', filters: filters(f), properties: multi === true ? ['openFile', 'multiSelections'] : ['openFile'] };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    const dirs = new Set(res.filePaths.map((p) => path.dirname(p)));
    if (dirs.size !== 1) throw new UserError('Select files from a single folder.');
    const h = handles.add([...dirs][0], { writable: false, files: res.filePaths.map((p) => path.basename(p)) });
    return { handleId: h.id, name: h.name };
  });

  const need = (id: unknown) => {
    const h = handles.get(id);
    if (!h) throw new UserError('The folder is no longer available. Pick it again.');
    return h;
  };

  handle('desktop:list-folder', (_e, id: unknown): Promise<FolderListing> => listFolder(need(id)));
  handle('desktop:read-file', async (_e, id: unknown, rel: unknown) => {
    const buf = await readInside(need(id), str(rel, 400));
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  });
  handle('desktop:read-file-head', async (_e, id: unknown, rel: unknown, maxBytes: unknown) => {
    const buf = await readHeadInside(need(id), str(rel, 400), validHeadBytes(maxBytes));
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  });
  handle('desktop:write-file', async (_e, id: unknown, rel: unknown, data: unknown) => {
    if (!(data instanceof Uint8Array) && !(data instanceof ArrayBuffer)) throw new UserError('Invalid argument.');
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    await writeInside(need(id), str(rel, 400), bytes);
    log('info', `file written (${bytes.byteLength} bytes)`);
  });

  handle('desktop:download-api-file', async (e, apiPath: unknown, suggested: unknown, folderId: unknown): Promise<boolean> => {
    const p = str(apiPath, 2000);
    const bad = validateApiRequest('GET', p);
    if (bad) throw new UserError(bad);
    const name = sanitizeFileName(str(suggested, 200));
    let target: string;
    if (folderId !== undefined && folderId !== null) {
      target = await prepareWrite(need(folderId), name);
    } else {
      const win = windows.windowOf(e.sender);
      const opts: Electron.SaveDialogOptions = { title: 'Save', defaultPath: name };
      const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return false;
      target = res.filePath;
    }
    const upstream = await deps.apiFetch(p);
    if (!upstream.ok || !upstream.body) throw new UserError(`The server refused the download (${upstream.status}).`);
    const tmp = `${target}.part`;
    try {
      await pipeline(Readable.fromWeb(upstream.body as never), fs.createWriteStream(tmp, { flags: 'w' }));
      await fs.promises.rename(tmp, target);
    } catch (err) {
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
    log('info', 'API download saved to disk');
    return true;
  });

  handle('desktop:save-file', async (e, suggested: unknown, data: unknown, f: unknown): Promise<boolean> => {
    if (!(data instanceof Uint8Array) && !(data instanceof ArrayBuffer)) throw new UserError('Invalid argument.');
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (bytes.byteLength > MAX_WRITE_BYTES) throw new UserError('The file is too large.');
    const win = windows.windowOf(e.sender);
    const opts: Electron.SaveDialogOptions = { title: 'Save', defaultPath: sanitizeFileName(str(suggested, 200)), filters: filters(f) };
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return false;
    await fs.promises.writeFile(res.filePath, bytes);
    log('info', `file saved (${bytes.byteLength} bytes)`);
    return true;
  });

  handle('desktop:print', (e) => new Promise<boolean>((resolve) => e.sender.print({ silent: false, printBackground: true }, (ok) => resolve(ok))));

  // Prints one image sheet (the viewer's own composite of the visible tiles) through the system print dialog.
  // The PNG is written to a private temp folder and shown in an isolated, script-less window, so nothing from
  // the app window (WebGL canvases do not print) or from the network can end up on the page.
  handle('desktop:print-image', async (_e, dataUrl: unknown, landscape: unknown): Promise<boolean> => {
    const png = parsePngDataUrl(str(dataUrl, 100 * 1024 * 1024));
    if (!png) throw new UserError('Invalid image.');
    const dir = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'mnh-print-'));
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webSecurity: true },
    });
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (ev) => ev.preventDefault());
      await fs.promises.writeFile(path.join(dir, 'sheet.png'), png);
      await fs.promises.writeFile(path.join(dir, 'sheet.html'), PRINT_PAGE);
      await win.loadFile(path.join(dir, 'sheet.html'));
      return await new Promise<boolean>((resolve) => {
        win.webContents.print({ silent: false, printBackground: true, landscape: landscape === true }, (ok) => resolve(ok));
      });
    } finally {
      if (!win.isDestroyed()) win.destroy();
      await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  handle('desktop:clipboard-image', async (_e, dataUrl: unknown) => {
    const png = parsePngDataUrl(str(dataUrl, 100 * 1024 * 1024));
    if (!png) throw new UserError('Invalid image.');
    const img = nativeImage.createFromBuffer(png);
    if (img.isEmpty()) throw new UserError('Invalid image.');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
  });

  handle('desktop:update-state', (): UpdateState => updater.snapshot);
  handle('desktop:check-updates', (): Promise<UpdateState> => updater.check());
  handle('desktop:postpone-update', (): void => updater.postpone());
  handle('desktop:viewer-open', (): boolean => windows.hasViewers());
  handle('desktop:install-update', async (): Promise<InstallOutcome> => {
    if (windows.hasViewers()) return 'viewer-open';
    try {
      await updater.install();
      return 'started';
    } catch (e) {
      if (e instanceof UpdateError) throw new UserError(e.code === 'hash' ? 'The downloaded update failed its integrity check and was not installed.' : 'The update could not be started.');
      throw e;
    }
  });
}

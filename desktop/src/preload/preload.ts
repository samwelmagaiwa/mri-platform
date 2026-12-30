/**
 * Runs in the sandboxed preload context: it may only `require('electron')`, so it must not import
 * any other module at run time (type imports are erased). It exposes `window.desktop` and nothing else.
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi } from '../shared/desktop-api';
import type { UpdateState } from '../shared/update-types';

const call = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>;

const toArrayBuffer = (u8: Uint8Array): ArrayBuffer => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;

const api: DesktopApi = {
  isDesktop: true,
  getInfo: () => call('desktop:get-info'),
  setServerUrl: (url) => call('desktop:set-server-url', url),
  onSessionExpired: (cb) => {
    const listener = (): void => cb();
    ipcRenderer.on('desktop:session-expired', listener);
    return () => {
      ipcRenderer.removeListener('desktop:session-expired', listener);
    };
  },

  openViewer: (req) => call('desktop:open-viewer', req),
  openWorklist: () => call('desktop:open-worklist'),
  closeWindow: () => call('desktop:close-window'),
  setFullScreen: (on) => call('desktop:set-fullscreen', on),
  moveToNextDisplay: () => call('desktop:next-display'),
  quit: () => call('desktop:quit'),

  pickFolder: (purpose) => call('desktop:pick-folder', purpose),
  pickFiles: (filters, multi) => call('desktop:pick-files', filters, multi),
  listFolder: (id) => call('desktop:list-folder', id),
  readFile: async (id, rel) => toArrayBuffer(await call<Uint8Array>('desktop:read-file', id, rel)),
  readFileHead: async (id, rel, maxBytes) => toArrayBuffer(await call<Uint8Array>('desktop:read-file-head', id, rel, maxBytes)),
  writeFile: (id, rel, data) => call('desktop:write-file', id, rel, new Uint8Array(data)),
  downloadApiFile: (apiPath, name, folderId) => call('desktop:download-api-file', apiPath, name, folderId ?? null),
  saveFile: (name, data, filters) => call('desktop:save-file', name, new Uint8Array(data), filters),

  print: () => call('desktop:print'),
  printImage: (dataUrl, landscape) => call('desktop:print-image', dataUrl, landscape),
  clipboardWriteImage: (dataUrl) => call('desktop:clipboard-image', dataUrl),
  getUpdateState: () => call('desktop:update-state'),
  checkForUpdates: () => call('desktop:check-updates'),
  installUpdate: () => call('desktop:install-update'),
  postponeUpdate: () => call('desktop:postpone-update'),
  viewerOpen: () => call('desktop:viewer-open'),
  onUpdateState: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, state: UpdateState): void => cb(state);
    ipcRenderer.on('desktop:update-state', listener);
    return () => {
      ipcRenderer.removeListener('desktop:update-state', listener);
    };
  },
};

contextBridge.exposeInMainWorld('desktop', api);

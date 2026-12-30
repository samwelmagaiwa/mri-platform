import { Injectable, signal } from '@angular/core';
import type {
  DesktopApi, DesktopInfo, FileFilter, InstallOutcome, FolderListing, OpenViewerRequest, PickedLocation, ServerUrlResult, UpdateState,
} from '@desktop/desktop-api';

export type { DesktopInfo, FileFilter, FolderListing, OpenViewerRequest, PickedLocation, UpdateState };

/**
 * Thin wrapper over `window.desktop` (the Electron preload bridge). When the renderer runs in a
 * plain browser (development / tests) the same calls degrade to browser equivalents, so every
 * screen works in both. Only `isDesktop` features (native folders, second monitor) are absent there.
 */
@Injectable({ providedIn: 'root' })
export class DesktopBridge {
  private readonly api: DesktopApi | null = window.desktop ?? null;
  readonly isDesktop = this.api !== null;
  readonly info = signal<DesktopInfo | null>(null);

  async load(): Promise<DesktopInfo> {
    const info: DesktopInfo = this.api
      ? await this.api.getInfo()
      : { version: 'web', platform: 'browser', serverUrl: location.origin, secureTransport: location.protocol === 'https:', updatesEnabled: false, displayCount: 1 };
    this.info.set(info);
    return info;
  }

  setServerUrl(url: string): Promise<ServerUrlResult> {
    return this.api ? this.api.setServerUrl(url) : Promise.resolve({ ok: false, error: 'Only available in the desktop app.' });
  }

  onSessionExpired(cb: () => void): () => void {
    return this.api ? this.api.onSessionExpired(cb) : () => undefined;
  }

  async openViewer(req: OpenViewerRequest): Promise<void> {
    if (this.api) return this.api.openViewer(req);
    const q = new URLSearchParams({ studies: req.studyIds.join(',') });
    if (req.mode && req.mode !== 'normal') q.set('mode', req.mode);
    // No second window in a plain browser (and a new tab would not share the in-memory session): same tab.
    location.hash = `#/viewer?${q}`;
  }

  async openWorklist(): Promise<void> {
    if (this.api) return this.api.openWorklist();
    location.hash = '#/worklist';
  }

  async closeWindow(): Promise<void> {
    if (this.api) return this.api.closeWindow();
    location.hash = '#/worklist';
  }

  async setFullScreen(on: boolean): Promise<boolean> {
    if (this.api) return this.api.setFullScreen(on);
    if (on) await document.documentElement.requestFullscreen?.();
    else if (document.fullscreenElement) await document.exitFullscreen();
    return on;
  }

  moveToNextDisplay(): Promise<void> {
    return this.api ? this.api.moveToNextDisplay() : Promise.resolve();
  }

  quit(): Promise<void> {
    return this.api ? this.api.quit() : Promise.resolve(window.close());
  }

  pickFolder(purpose: 'dicom-cd' | 'export' | 'conference'): Promise<PickedLocation | null> {
    return this.api ? this.api.pickFolder(purpose) : Promise.resolve(null);
  }

  pickFiles(filters: FileFilter[], multi: boolean): Promise<PickedLocation | null> {
    return this.api ? this.api.pickFiles(filters, multi) : Promise.resolve(null);
  }

  listFolder(handleId: string): Promise<FolderListing> {
    return this.api ? this.api.listFolder(handleId) : Promise.resolve({ files: [], truncated: false });
  }

  readFile(handleId: string, relPath: string): Promise<ArrayBuffer> {
    if (!this.api) return Promise.reject(new Error('Local files are only available in the desktop app.'));
    return this.api.readFile(handleId, relPath);
  }

  readFileHead(handleId: string, relPath: string, maxBytes: number): Promise<ArrayBuffer> {
    if (!this.api) return Promise.reject(new Error('Local files are only available in the desktop app.'));
    return this.api.readFileHead(handleId, relPath, maxBytes);
  }

  writeFile(handleId: string, relPath: string, data: ArrayBuffer): Promise<void> {
    if (!this.api) return Promise.reject(new Error('Local folders are only available in the desktop app.'));
    return this.api.writeFile(handleId, relPath, data);
  }

  /**
   * Streams an API download to disk. In a plain browser the response is buffered into memory and
   * saved with a normal download (development only; the desktop app streams in the main process).
   */
  async downloadApiFile(apiPath: string, suggestedName: string, folderHandleId?: string): Promise<boolean> {
    if (this.api) return this.api.downloadApiFile(apiPath, suggestedName, folderHandleId);
    const res = await fetch(apiPath);
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    return this.saveFile(suggestedName, await res.blob(), []);
  }

  /** Native Save dialog in the desktop app; a normal browser download otherwise. */
  async saveFile(name: string, data: ArrayBuffer | Blob, filters: FileFilter[]): Promise<boolean> {
    const buf = data instanceof Blob ? await data.arrayBuffer() : data;
    if (this.api) return this.api.saveFile(name, buf, filters);
    const url = URL.createObjectURL(new Blob([buf]));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  }

  async print(): Promise<boolean> {
    if (this.api) return this.api.print();
    window.print();
    return true;
  }

  /** Prints a PNG sheet: the system print dialog in the desktop app, a hidden frame in a browser. */
  async printImage(pngDataUrl: string, landscape: boolean): Promise<boolean> {
    if (this.api) return this.api.printImage(pngDataUrl, landscape);
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
    frame.srcdoc = `<style>@page{margin:6mm;size:${landscape ? 'landscape' : 'portrait'}}html,body{margin:0;background:#000}img{width:100%;height:100vh;object-fit:contain}</style><img src="${pngDataUrl}">`;
    document.body.appendChild(frame);
    await new Promise<void>((resolve) => { frame.onload = () => resolve(); });
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
    return true;
  }

  async clipboardWriteImage(pngDataUrl: string): Promise<void> {
    if (this.api) return this.api.clipboardWriteImage(pngDataUrl);
    const blob = await (await fetch(pngDataUrl)).blob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  }

  private static readonly WEB_UPDATE: UpdateState = { status: 'disabled', current: 'web' };

  getUpdateState(): Promise<UpdateState> {
    return this.api ? this.api.getUpdateState() : Promise.resolve(DesktopBridge.WEB_UPDATE);
  }

  checkForUpdates(): Promise<UpdateState> {
    return this.api ? this.api.checkForUpdates() : Promise.resolve(DesktopBridge.WEB_UPDATE);
  }

  installUpdate(): Promise<InstallOutcome> {
    return this.api ? this.api.installUpdate() : Promise.reject(new Error('Only available in the desktop app.'));
  }

  postponeUpdate(): Promise<void> {
    return this.api ? this.api.postponeUpdate() : Promise.resolve();
  }

  viewerOpen(): Promise<boolean> {
    return this.api ? this.api.viewerOpen() : Promise.resolve(false);
  }

  onUpdateState(cb: (state: UpdateState) => void): () => void {
    return this.api ? this.api.onUpdateState(cb) : () => undefined;
  }
}

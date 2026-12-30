/**
 * The only surface the renderer can use to reach the operating system.
 * Implemented in src/preload/preload.ts (contextBridge) and handled in src/main/ipc.ts.
 * Pure types: no Node or Electron imports, so the Angular renderer can import it.
 */

import type { InstallOutcome, UpdateState } from './update-types';

export type { InstallOutcome, UpdateErrorCode, UpdateState } from './update-types';

export interface DesktopInfo {
  version: string;
  platform: string;
  /** Normalised origin of the PACS server, or null until the first-run setup is done. */
  serverUrl: string | null;
  /** False when the server address is plain http: patient data would travel unencrypted. */
  secureTransport: boolean;
  updatesEnabled: boolean;
  displayCount: number;
}

export type ServerUrlResult =
  | { ok: true; serverUrl: string; secureTransport: boolean }
  | { ok: false; error: string };

/** A folder (or file set) the user picked in a native dialog; the renderer only ever holds this opaque id. */
export interface PickedLocation {
  handleId: string;
  name: string;
}

export interface FolderFile {
  relPath: string;
  size: number;
}

export interface FolderListing {
  files: FolderFile[];
  /** True when the folder held more files than the safety cap and the list was cut. */
  truncated: boolean;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

export type ViewerMode = 'normal' | 'compare' | 'new-old' | 'key-image';

export interface OpenViewerRequest {
  /** Platform study ids (UUIDs) of the exams to open. */
  studyIds: string[];
  mode?: ViewerMode;
  /** A DICOM CD / folder handle (from pickFolder) when the exams are local; then `localStudyUids` select them. */
  localHandleId?: string;
  localStudyUids?: string[];
}


export interface DesktopApi {
  readonly isDesktop: true;
  getInfo(): Promise<DesktopInfo>;
  /** Validates and stores the PACS server address (http/https origin only). */
  setServerUrl(url: string): Promise<ServerUrlResult>;
  /** Called when the main process could not refresh the session any more. */
  onSessionExpired(cb: () => void): () => void;

  openViewer(req: OpenViewerRequest): Promise<void>;
  openWorklist(): Promise<void>;
  closeWindow(): Promise<void>;
  setFullScreen(on: boolean): Promise<boolean>;
  moveToNextDisplay(): Promise<void>;
  quit(): Promise<void>;

  /** Native folder picker; `purpose` only changes the dialog title. */
  pickFolder(purpose: 'dicom-cd' | 'export' | 'conference'): Promise<PickedLocation | null>;
  pickFiles(filters: FileFilter[], multi: boolean): Promise<PickedLocation | null>;
  listFolder(handleId: string): Promise<FolderListing>;
  readFile(handleId: string, relPath: string): Promise<ArrayBuffer>;
  /** The first `maxBytes` (1 to 2 MiB) of a file, or all of it when shorter: enough to read a DICOM header. */
  readFileHead(handleId: string, relPath: string, maxBytes: number): Promise<ArrayBuffer>;
  writeFile(handleId: string, relPath: string, data: ArrayBuffer): Promise<void>;
  /**
   * Streams a GET download from the PACS API straight to disk (never into renderer memory), into a
   * folder the user picked earlier, or through a Save dialog when no folder handle is given.
   * `apiPath` must be an /api/v1/ path. Resolves false when the user cancelled.
   */
  downloadApiFile(apiPath: string, suggestedName: string, folderHandleId?: string): Promise<boolean>;
  /** Save dialog + write. Resolves false when the user cancelled. */
  saveFile(suggestedName: string, data: ArrayBuffer, filters: FileFilter[]): Promise<boolean>;

  print(): Promise<boolean>;
  /** Prints a PNG sheet (data URL) through the system print dialog. Resolves false when cancelled. */
  printImage(pngDataUrl: string, landscape: boolean): Promise<boolean>;
  clipboardWriteImage(pngDataUrl: string): Promise<void>;
  /** The current state of the update service (cheap; no network). */
  getUpdateState(): Promise<UpdateState>;
  /** Asks the server for a newer release now (it downloads in the background) and resolves with the outcome. */
  checkForUpdates(): Promise<UpdateState>;
  /** Installs the downloaded update: the application closes, installs silently and starts again. */
  installUpdate(): Promise<InstallOutcome>;
  /** Carry on working instead of waiting for the update found at start-up. It keeps downloading. */
  postponeUpdate(): Promise<void>;
  /** Whether an image viewer window is open, which is no time to ask about restarting. */
  viewerOpen(): Promise<boolean>;
  /** Called whenever the update state changes (checking, download progress, ready, error). */
  onUpdateState(cb: (state: UpdateState) => void): () => void;
}

declare global {
  interface Window {
    desktop?: DesktopApi;
  }
}

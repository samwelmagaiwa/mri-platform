/** What the update check reports to the windows. Shared by the main process and the renderer. */

/** Why an update check or download failed; the renderer turns each into a message in the user's language. */
export type UpdateErrorCode =
  | 'not-configured' // no server address yet
  | 'network' // the server could not be reached, or answered with an error
  | 'signature' // the update information is not signed by the hospital's key
  | 'invalid' // the update information is malformed
  | 'too-large' // the installer is bigger than announced
  | 'hash' // the downloaded installer does not match the signed checksum
  | 'disk' // the installer could not be stored
  | 'launch'; // the installer could not be started

export interface UpdateState {
  status: 'disabled' | 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'installing' | 'error';
  /** The version that is running. */
  current: string;
  /** The newer version that is downloading or ready. */
  version?: string;
  /** Release notes written by whoever published the update (plain text). */
  notes?: string;
  /** 0..1 while downloading. */
  progress?: number;
  error?: UpdateErrorCode;
  /** True with `current` when the server has no release at all, which is not the same as having the latest one. */
  unpublished?: boolean;
  /** True while the application, just opened, is waiting for the download so that it can install it. */
  onOpen?: boolean;
  /** When the last check finished (ms since the epoch). */
  checkedAt?: number;
}

/** An install is refused while an image viewer window is open: it could hold annotations that are not saved. */
export type InstallOutcome = 'started' | 'viewer-open';

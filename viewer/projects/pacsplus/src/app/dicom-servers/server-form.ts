import type { TranslationKey } from '../core/i18n/en';
import type { DicomNodePermissions, RemoteStudyQuery, SaveServer, ServerNode } from './dicom-servers.api';

export interface ServerForm { name: string; host: string; location: string; aet: string; port: number | null; autoSearch: boolean }

export type ServerErrors = Partial<Record<'name' | 'host' | 'aet' | 'port', TranslationKey>>;

export const emptyServer = (): ServerForm => ({ name: '', host: '', location: '', aet: '', port: 104, autoSearch: true });

export const formOf = (n: ServerNode): ServerForm =>
  ({ name: n.name, host: n.host, location: n.location ?? '', aet: n.aet, port: n.port, autoSearch: n.autoSearch !== false });

/**
 * A server we only retrieve from may send us images and nothing else: it gets no right to search or pull our archive.
 * An administrator who needs that grants it in the web app, and it is kept when the server is edited here.
 */
const RETRIEVE_ONLY: DicomNodePermissions = { store: true, worklist: false, find: false, move: false, get: false, storageCommitment: false };

/** The same rules the server enforces, so a mistake is shown next to its field. */
export function validateServer(f: ServerForm, otherNames: readonly string[]): ServerErrors {
  const errors: ServerErrors = {};
  const name = f.name.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) errors.name = 'ds.nameRule';
  else if (otherNames.includes(name)) errors.name = 'ds.nameTaken';
  if (!/^[\x21-\x5B\x5D-\x7E]([\x20-\x5B\x5D-\x7E]{0,14}[\x21-\x5B\x5D-\x7E])?$/.test(f.aet.trim())) errors.aet = 'ds.aetRule';
  if (!/^[A-Za-z0-9.:-]{1,253}$/.test(f.host.trim())) errors.host = 'ds.hostRule';
  if (f.port === null || !Number.isInteger(f.port) || f.port < 1 || f.port > 65535) errors.port = 'ds.portRule';
  return errors;
}

/** The request for a validated form. Editing keeps the node's type, label and permissions as they were. */
export function toSaveRequest(f: ServerForm, existing: ServerNode | null): SaveServer {
  const perms = existing?.permissions ?? RETRIEVE_ONLY;
  return {
    name: f.name.trim(), aet: f.aet.trim(), host: f.host.trim(), port: f.port as number,
    manufacturer: existing?.manufacturer ?? null,
    nodeType: existing?.nodeType === 'WORKSTATION' ? 'WORKSTATION' : 'REMOTE_PACS',
    location: f.location.trim(), autoSearch: f.autoSearch,
    allowStore: perms.store, allowWorklist: perms.worklist, allowFind: perms.find, allowMove: perms.move, allowGet: perms.get,
    allowStorageCommitment: perms.storageCommitment,
  };
}

export interface SearchForm { patientId: string; patientName: string; accession: string; modality: string; from: string; to: string }

/** `yyyy-MM-dd` date inputs as a DICOM date or range. */
export function dicomDateRange(from: string, to: string): string {
  const a = from.replace(/-/g, '');
  const b = to.replace(/-/g, '');
  if (!a && !b) return '';
  return a === b ? a : `${a}-${b}`;
}

/** The criteria to send, or null when nothing was entered (the server refuses to list a whole remote archive). */
export function toQuery(f: SearchForm): RemoteStudyQuery | null {
  const q: RemoteStudyQuery = {
    patientId: f.patientId.trim(), patientName: f.patientName.trim(), accessionNumber: f.accession.trim(),
    modality: f.modality.trim().toUpperCase(), studyDate: dicomDateRange(f.from, f.to),
  };
  return Object.values(q).some((v) => (v ?? '').replace(/\*/g, '') !== '') ? q : null;
}

import type { RemoteStudy, RemoteStudyQuery } from '../dicom-servers/dicom-servers.api';
import type { ExamRow } from './exam.model';
import type { SortSpec } from './worklist-api.service';

/** A long date range is asked for in stretches of this many days, so no single search is too big to answer in time. */
export const WINDOW_DAYS = 31;
/** There are no DICOM studies before this; a half-typed year must not ask for centuries of empty stretches. */
const EARLIEST = '1980-01-01';
/** The server refuses longer values; two characters are left for wildcards. */
const MAX_VALUE = 62;

/** The worklist filters that bear on another server's studies. */
export interface RemoteFilters {
  patientId: string;
  patientName: string;
  accession: string;
  modality: string;
  studyDesc: string;
  search: string;
  report: string;
  priority: string;
  dept: string;
}

export interface RemotePlan {
  /** What to ask each server; empty when nothing should be asked. */
  queries: RemoteStudyQuery[];
  /** Why nothing is asked. */
  reason: '' | 'filters' | 'noCriterion';
}

const utc = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(0).setUTCFullYear(y, m - 1, d);
};
const DAY_MS = 86_400_000;
const dicomDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');

/** The DICOM date ranges covering `from`–`to` (ISO days, either may be missing), newest first. */
export function dateWindows(from: string | undefined, to: string | undefined, today: string): string[] {
  if (!from && !to) return [];
  if (!from) return [`-${dicomDay(utc(to!))}`];
  const start = Math.max(utc(from), utc(EARLIEST));
  if (!to && start > utc(today)) return [`${dicomDay(start)}-`];
  const windows: string[] = [];
  for (let end = utc(to ?? today); end >= start; end -= WINDOW_DAYS * DAY_MS) {
    const first = Math.max(start, end - (WINDOW_DAYS - 1) * DAY_MS);
    windows.push(first === end ? dicomDay(end) : `${dicomDay(first)}-${dicomDay(end)}`);
  }
  return windows;
}

const clean = (value: string): string => value.replace(/\\/g, '').trim().slice(0, MAX_VALUE);

/**
 * What to ask other DICOM servers for these filters. With a date range only the dates and the modality are sent, and
 * the rest is matched here, so typing in a filter does not search the other server again.
 */
export function planRemote(f: RemoteFilters, dates: { fromDate?: string; toDate?: string }, today: string): RemotePlan {
  // Report state, priority and department are ours: a study that is not here yet is unread and has neither of the others.
  if (f.priority || f.dept || (f.report && !f.report.split(',').includes('RECEIVED'))) {
    return { queries: [], reason: 'filters' };
  }
  const modality = f.modality || undefined;
  const windows = dateWindows(dates.fromDate, dates.toDate, today);
  if (windows.length) return { queries: windows.map((studyDate) => ({ studyDate, modality })), reason: '' };

  const patientId = clean(f.patientId);
  const patientName = clean(f.patientName);
  const accessionNumber = clean(f.accession).slice(0, 16);
  if (patientId || patientName || accessionNumber) {
    return {
      queries: [{
        patientId: patientId ? `*${patientId}*` : undefined,
        patientName: patientName ? `*${patientName}*` : undefined,
        accessionNumber: accessionNumber || undefined,
        modality,
      }],
      reason: '',
    };
  }
  const search = clean(f.search);
  // One box for names and numbers: ask both ways, since a server matches each attribute on its own.
  if (search) return { queries: [{ patientName: `*${search}*`, modality }, { patientId: `*${search}*`, modality }], reason: '' };
  return { queries: [], reason: 'noCriterion' };
}

/** A study that is only on the other server: there is nothing here to report on, print or send yet. */
export const isAway = (row: ExamRow): boolean => !!row.remote && !row.remote.studyId;

/**
 * A worklist row for a study another server holds. One the platform holds too is its exam, with its identifier and
 * report state. Null when the study cannot be asked for again (no UID).
 */
export function toRemoteRow(server: string, s: RemoteStudy): ExamRow | null {
  const uid = s.studyInstanceUid;
  if (!uid) return null;
  const date = s.studyDate && /^\d{8}$/.test(s.studyDate)
    ? `${s.studyDate.slice(0, 4)}-${s.studyDate.slice(4, 6)}-${s.studyDate.slice(6)}`
    : null;
  const [, hh = '00', mm = '00', ss = '00'] = /^(\d{2})(\d{2})?(\d{2})?/.exec(s.studyTime ?? '') ?? [];
  return {
    id: s.studyId ?? `remote:${server}:${uid}`,
    orthancId: '',
    studyInstanceUid: uid,
    patientId: s.patientId,
    patientName: s.patientName,
    studyDate: date,
    description: s.studyDescription,
    modality: s.modalitiesInStudy?.split('\\').filter(Boolean).join('/') || null,
    status: s.status ?? 'RECEIVED',
    priority: s.priority ?? 'ROUTINE',
    seriesCount: s.seriesCount ?? 0,
    imageCount: s.imageCount ?? 0,
    // Local time, as the study was stamped where it was taken; this is what the date column and sorting use.
    receivedAt: date ? `${date}T${hh}:${mm}:${ss}` : '',
    remote: {
      server,
      uid,
      sex: s.patientSex ?? '',
      birthDate: s.patientBirthDate ?? '',
      accession: s.accessionNumber ?? '',
      studyId: s.studyId ?? null,
    },
  };
}

/** The filters applied here to another server's rows. */
export function remoteMatches(row: ExamRow, f: RemoteFilters): boolean {
  const lower = (value: string | null | undefined) => (value ?? '').replace(/\^/g, ' ').toLowerCase();
  const has = (value: string | null | undefined, needle: string) => !needle.trim() || lower(value).includes(needle.trim().toLowerCase());
  const accession = row.remote?.accession;
  return has(row.patientId, f.patientId)
    && has(row.patientName, f.patientName)
    && has(row.description, f.studyDesc)
    && has(accession, f.accession)
    && (!f.modality || (row.modality ?? '').split('/').includes(f.modality))
    && [row.patientName, row.patientId, accession, row.description].some((value) => has(value, f.search));
}

function sortValue(row: ExamRow, field: string): string | number {
  if (field === 'receivedAt') return row.receivedAt ? new Date(row.receivedAt).getTime() : 0;
  if (field === 'seriesCount') return row.seriesCount;
  const value = (row as unknown as Record<string, unknown>)[field];
  return typeof value === 'string' ? value.toLowerCase() : '';
}

/**
 * The platform's exams and the other servers' studies as one list. A study the list already has is shown once, as the
 * platform's exam. Without any other study the platform's own order is left as the server gave it.
 */
export function mergeRows(local: readonly ExamRow[], remote: readonly ExamRow[], sorts: readonly SortSpec[]): ExamRow[] {
  if (!remote.length) return local as ExamRow[];
  const held = new Set(local.map((r) => r.studyInstanceUid));
  const ids = new Set(local.map((r) => r.id));
  const others = remote.filter((r) => !held.has(r.studyInstanceUid) && !ids.has(r.remote?.studyId ?? ''));
  return [...local, ...others].sort((a, b) => {
    for (const { field, dir } of sorts) {
      const x = sortValue(a, field);
      const y = sortValue(b, field);
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      if (order) return dir === 'asc' ? order : -order;
    }
    return 0;
  });
}

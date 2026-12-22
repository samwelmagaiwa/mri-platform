import { I18nError } from './i18n/i18n.service';
import type { DesktopBridge } from './desktop-bridge.service';
import { CdPatient, parseDicomDir } from './dicomdir';
import { isCancelled, scanLooseFiles, ScanOptions } from './dicom-scan';

export { isCancelled };

/** Where the exams of a picked folder came from. */
export interface CdSource {
  patients: CdPatient[];
  origin: 'dicomdir' | 'files';
  /** Files that were read but are not shown (only counted for a scan of loose files). */
  skipped: number;
  /** Files left out because they carry another patient's ID under a study UID already taken. */
  conflicts: number;
  /** The folder held more files than were looked at. */
  truncated: boolean;
}

export type CdReader = Pick<DesktopBridge, 'listFolder' | 'readFile' | 'readFileHead'>;

const isDicomDir = (relPath: string): boolean => /(^|\/)dicomdir$/i.test(relPath);

/**
 * The exams in a folder the user picked: those a DICOMDIR lists (a CD, the usual case), otherwise the ones found by
 * reading the headers of the DICOM files in it. A DICOMDIR that cannot be read, or lists nothing, does not stop the
 * scan: the files next to it may still be fine.
 * @throws I18nError('cdr.errNoExams') when the folder holds nothing that can be shown.
 */
export async function loadCdPatients(bridge: CdReader, handleId: string, opts: ScanOptions = {}): Promise<CdSource> {
  const listing = await bridge.listFolder(handleId);

  const dir = listing.files.filter((f) => isDicomDir(f.relPath)).sort((a, b) => a.relPath.split('/').length - b.relPath.split('/').length)[0];
  if (dir) {
    try {
      const base = dir.relPath.includes('/') ? dir.relPath.slice(0, dir.relPath.lastIndexOf('/')) : '';
      const patients = parseDicomDir(new Uint8Array(await bridge.readFile(handleId, dir.relPath)), base);
      if (patients.length) return { patients, origin: 'dicomdir', skipped: 0, conflicts: 0, truncated: listing.truncated };
    } catch {
      // A damaged DICOMDIR is not the end: the images beside it may still be readable.
    }
  }

  const scan = await scanLooseFiles(listing.files, (rel, n) => bridge.readFileHead(handleId, rel, n), opts);
  if (!scan.patients.length) throw new I18nError('cdr.errNoExams');
  return { patients: scan.patients, origin: 'files', skipped: scan.skipped, conflicts: scan.conflicts, truncated: scan.truncated || listing.truncated };
}

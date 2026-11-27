import { StudySummary } from '../../core/models/study.model';

/**
 * Prior study for side-by-side comparison in the viewer.
 *
 * The MNH Reading layout for brain CT/MR shows the current study beside the patient's previous
 * one when the viewer URL carries both StudyInstanceUIDs (OHIF does not look priors up itself).
 * The rules here mirror that layout (infra/ohif/extensions/mnh/src/hangingProtocols.js), so a prior
 * is only requested where it will actually be shown.
 */

const BRAIN_TERMS = ['brain', 'head', 'cranial', 'cranium', 'skull', 'neuro'];
const COMPARABLE_MODALITIES = ['CT', 'MR'];

type StudyFields = Pick<StudySummary, 'id' | 'studyInstanceUid' | 'patientId' | 'studyDate' | 'description' | 'modality'>;

/** A CT or MR brain study, judged on its description (as the viewer layout does). */
export function isBrainStudy(study: Pick<StudyFields, 'modality' | 'description'>): boolean {
  const modality = (study.modality ?? '').toUpperCase();
  const description = (study.description ?? '').toLowerCase();
  return COMPARABLE_MODALITIES.some(m => modality.includes(m)) && BRAIN_TERMS.some(t => description.includes(t));
}

/**
 * The most recent earlier study of the same patient and modality, or null.
 * Studies without a date or a StudyInstanceUID cannot be placed or opened, so they are skipped.
 */
export function pickPriorStudy(current: StudyFields, candidates: readonly StudyFields[]): StudyFields | null {
  if (!current.patientId || !current.studyDate || !current.studyInstanceUid) return null;
  const modality = (current.modality ?? '').toUpperCase();
  return candidates
    .filter(c =>
      c.id !== current.id &&
      !!c.studyInstanceUid &&
      c.studyInstanceUid !== current.studyInstanceUid &&
      c.patientId === current.patientId &&
      (c.modality ?? '').toUpperCase() === modality &&
      !!c.studyDate &&
      c.studyDate < current.studyDate!)
    .sort((a, b) => b.studyDate!.localeCompare(a.studyDate!))[0] ?? null;
}

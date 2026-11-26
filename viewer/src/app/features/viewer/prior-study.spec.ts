import { isBrainStudy, pickPriorStudy } from './prior-study';

describe('prior study', () => {
  const current = {
    id: 'cur', studyInstanceUid: '1.2.3', patientId: 'MRN-1', studyDate: '2026-11-20',
    description: 'MRI Brain w/ Contrast', modality: 'MR',
  };
  const study = (over: Partial<typeof current>) => ({ ...current, id: 'x', studyInstanceUid: '9.9.9', ...over });

  it('recognises CT and MR brain studies only', () => {
    expect(isBrainStudy({ modality: 'MR', description: 'MRI Brain w/ Contrast' })).toBeTrue();
    expect(isBrainStudy({ modality: 'CT', description: 'CT HEAD without contrast' })).toBeTrue();
    expect(isBrainStudy({ modality: 'CT', description: 'CT CHEST/ABD/PELVIC' })).toBeFalse();
    expect(isBrainStudy({ modality: 'CR', description: 'Skull X-ray' })).toBeFalse();
    expect(isBrainStudy({ modality: null, description: null })).toBeFalse();
  });

  it('picks the most recent earlier study of the same patient and modality', () => {
    const older = study({ id: 'a', studyInstanceUid: '1.1', studyDate: '2025-01-10' });
    const newest = study({ id: 'b', studyInstanceUid: '1.2', studyDate: '2026-05-02' });
    expect(pickPriorStudy(current, [older, newest])?.id).toBe('b');
  });

  it('ignores the study itself, later studies, other patients and other modalities', () => {
    const candidates = [
      { ...current },
      study({ id: 'later', studyDate: '2026-11-25' }),
      study({ id: 'sameDay', studyDate: '2026-11-20' }),
      study({ id: 'otherPatient', patientId: 'MRN-2', studyDate: '2026-01-01' }),
      study({ id: 'otherModality', modality: 'CT', studyDate: '2026-01-01' }),
      study({ id: 'noUid', studyInstanceUid: null as unknown as string, studyDate: '2026-01-01' }),
      study({ id: 'noDate', studyDate: null as unknown as string }),
    ];
    expect(pickPriorStudy(current, candidates)).toBeNull();
  });

  it('needs the current study to have a patient, date and UID', () => {
    const prior = study({ id: 'a', studyDate: '2025-01-10' });
    expect(pickPriorStudy({ ...current, patientId: null as unknown as string }, [prior])).toBeNull();
    expect(pickPriorStudy({ ...current, studyDate: null as unknown as string }, [prior])).toBeNull();
  });
});

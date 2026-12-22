import { ViewExam, ViewSeries } from './exam.model';
import { chooseOpening } from './hanging-protocol';

function series(modality: string, description: string, images: number): ViewSeries {
  return {
    key: `e/${description}`, examKey: 'e', seriesUid: description, number: 1, modality, description,
    images: Array.from({ length: images }, (_, i) => ({ imageId: `i${i}` }) as never),
    frameOfReferenceUid: '', orientation: null, rows: 512, columns: 512, pixelSpacing: null,
  };
}

function exam(modality: string, description: string, list: ViewSeries[]): ViewExam {
  return {
    key: 'e', studyId: '1', studyUid: '1.2', patientId: 'P', patientName: 'N', sex: 'O', birthDate: '', studyDate: '',
    studyTime: '', description, accession: '', institution: '', modality, series: list, local: false,
  };
}

describe('chooseOpening', () => {
  it('opens a chest CT in a 2x2 grid, the lung series first and the others after it, at the middle image', () => {
    const o = chooseOpening(exam('CT', 'CT CHEST', [series('CT', 'Scout', 2), series('CT', 'Mediastinum 5mm', 80), series('CT', 'Lung 1.25mm', 40)]));
    expect(o?.protocol).toBe('chest-ct');
    expect(o?.layout).toEqual({ seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 });
    expect(o?.slots.map((s) => s.series.description)).toEqual(['Lung 1.25mm', 'Scout', 'Mediastinum 5mm']);
    expect(o?.slots[0].first).toBe(20);
    expect(o?.lungWindow).toBeTrue();
  });

  it('shows at most four series in the 2x2 grid and only series that have images', () => {
    const many = ['A', 'B', 'C', 'D', 'E'].map((d) => series('MR', `Ax ${d}`, 10));
    const o = chooseOpening(exam('MR', 'BRAIN', [series('MR', 'Empty', 0), ...many]));
    expect(o?.slots.length).toBe(4);
    expect(o?.slots.every((s) => s.series.images.length > 0)).toBeTrue();
    expect(new Set(o?.slots.map((s) => s.series)).size).toBe(4);
  });

  it('keeps other modalities out of a CT chest grid', () => {
    const o = chooseOpening(exam('CT', 'CT CHEST', [series('CT', 'Lung', 40), series('SR', 'Report', 3), series('OT', 'Dose', 1)]));
    expect(o?.slots.map((s) => s.series.description)).toEqual(['Lung']);
    expect(o?.layout).toEqual({ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }); // one series fills the stage
  });

  it('falls back to the biggest CT series when no series is a lung series', () => {
    const o = chooseOpening(exam('CT', 'Thorax', [series('CT', 'Scout', 2), series('CT', 'Body 3mm', 90)]));
    expect(o?.slots[0].series.description).toBe('Body 3mm');
  });

  it('leaves other CT and MR studies to the default (null)', () => {
    expect(chooseOpening(exam('CT', 'ABDOMEN PELVIS', [series('CT', 'Portal', 100)]))).toBeNull();
    expect(chooseOpening(exam('MR', 'KNEE', [series('MR', 'PD fs', 30), series('MR', 'T1', 30)]))).toBeNull();
  });

  it('opens a brain study on its axial series, not on a longer sagittal one', () => {
    const o = chooseOpening(exam('MR', 'MRI BRAIN', [series('MR', 'Sag T1', 40), series('MR', 'Ax T2 FLAIR', 24)]));
    expect(o?.protocol).toBe('brain');
    expect(o?.layout).toEqual({ seriesRows: 1, seriesCols: 2, imageRows: 1, imageCols: 1 }); // two series sit side by side
    expect(o?.slots.map((s) => s.series.description)).toEqual(['Ax T2 FLAIR', 'Sag T1']);
  });

  it('does not mistake "max" or "relax" for an axial series', () => {
    const o = chooseOpening(exam('MR', 'HEAD', [series('MR', 'Sag MAX', 40), series('MR', 'Cor relax', 30)]));
    expect(o?.slots[0].series.description).toBe('Sag MAX'); // none axial → the largest
  });

  it('shows two X-ray views side by side and a single view alone', () => {
    const two = chooseOpening(exam('DX', 'CHEST PA LAT', [series('DX', 'PA', 1), series('DX', 'LAT', 1)]));
    expect(two?.layout.seriesCols).toBe(2);
    expect(two?.slots.length).toBe(2);
    const one = chooseOpening(exam('CR', 'HAND', [series('CR', 'AP', 1)]));
    expect(one?.layout.seriesCols).toBe(1);
  });

  it('treats a chest X-ray as an X-ray, not as a chest CT', () => {
    expect(chooseOpening(exam('DX', 'CHEST', [series('DX', 'PA', 1)]))?.protocol).toBe('xray');
  });

  it('hangs the four mammography views as RCC LCC RMLO LMLO in a 2x2 grid', () => {
    const o = chooseOpening(exam('MG', 'MAMMO SCREENING', [series('MG', 'L MLO', 1), series('MG', 'R CC', 1), series('MG', 'L CC', 1), series('MG', 'R MLO', 1)]));
    expect(o?.protocol).toBe('mammo');
    expect(o?.layout).toEqual({ seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 });
    expect(o?.slots.map((s) => s.series.description)).toEqual(['R CC', 'L CC', 'R MLO', 'L MLO']);
  });

  it('opens one or two mammography views in one or two viewports', () => {
    expect(chooseOpening(exam('MG', 'MAMMO', [series('MG', 'R CC', 1)]))?.layout).toEqual({ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 });
    expect(chooseOpening(exam('MG', 'MAMMO', [series('MG', 'L CC', 1), series('MG', 'R CC', 1)]))?.slots.map((s) => s.series.description)).toEqual(['R CC', 'L CC']);
  });

  it('opens ultrasound on one viewport at the first image', () => {
    const o = chooseOpening(exam('US', 'ABDOMEN', [series('US', 'cine', 120)]));
    expect(o?.protocol).toBe('cine');
    expect(o?.slots[0].first).toBe(0);
  });

  it('puts CT beside the corrected PET for a PET/CT', () => {
    const o = chooseOpening(exam('PT\\CT', 'WHOLE BODY', [series('CT', 'CT 3mm', 300), series('PT', 'Uncorrected', 300), series('PT', 'AC PET', 280)]));
    expect(o?.protocol).toBe('pet-ct');
    expect(o?.slots.map((s) => s.series.description)).toEqual(['CT 3mm', 'AC PET']);
  });

  it('prefers the PET that shares the CT frame of reference and flags fusion as available', () => {
    const ct = series('CT', 'CT 3mm', 300);
    const other = series('PT', 'AC PET other', 400);
    const mine = series('PT', 'AC PET', 280);
    ct.frameOfReferenceUid = 'F1';
    mine.frameOfReferenceUid = 'F1';
    other.frameOfReferenceUid = 'F2';
    const o = chooseOpening(exam('PT\\CT', 'WHOLE BODY', [ct, other, mine]));
    expect(o?.slots.map((s) => s.series.description)).toEqual(['CT 3mm', 'AC PET']);
    expect(o?.fusion).toBeTrue();
    expect(chooseOpening(exam('PT\\CT', 'WHOLE BODY', [series('CT', 'CT', 300), series('PT', 'PET', 280)]))?.fusion).toBeFalse();
  });

  it('ignores series without images and exams without a matching series', () => {
    expect(chooseOpening(exam('CT', 'CHEST', [series('CT', 'Lung', 0)]))).toBeNull();
    expect(chooseOpening(exam('', '', []))).toBeNull();
  });
});

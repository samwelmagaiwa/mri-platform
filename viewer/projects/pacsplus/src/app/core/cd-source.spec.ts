import { CdReader, loadCdPatients } from './cd-source';
import { I18nError } from './i18n/i18n.service';
import { isCancelled } from './dicom-scan';
import { dicomDir, dicomImage, FakeFolder, IMAGE_DEFAULTS, toBuffer } from './testing/dicom-fixture';

function reader(f: FakeFolder, truncated = false): CdReader & { listCalls: number } {
  const r = {
    listCalls: 0,
    listFolder: async () => { r.listCalls++; return { files: f.listing(), truncated }; },
    readFile: async (_h: string, rel: string) => f.whole(rel),
    readFileHead: async (_h: string, rel: string, n: number) => f.head(rel, n),
  };
  return r as unknown as CdReader & { listCalls: number };
}
const folder = (entries: Record<string, Uint8Array>) => new FakeFolder(new Map(Object.entries(entries)));
const discDir = (files: string[]) => dicomDir([{
  id: 'CD-PATIENT', name: 'DISC^PERSON',
  studies: [{ uid: '1.5.5', date: '20260101', series: [{ uid: '1.5.5.1', number: '1', modality: 'MR', images: files.map((file, i) => ({ file: file.split('/'), sop: `1.5.5.1.${i + 1}`, instance: `${i + 1}` })) }] }],
}]);

describe('loadCdPatients', () => {
  it('uses the DICOMDIR of a disc and reads no image files', async () => {
    const f = folder({ DICOMDIR: discDir(['DICOM/I1', 'DICOM/I2']), 'DICOM/I1': dicomImage(), 'DICOM/I2': dicomImage({ sop: '1.2' }) });
    const src = await loadCdPatients(reader(f), 'h1');
    expect(src.origin).toBe('dicomdir');
    expect(src.patients[0].name).toBe('DISC^PERSON');
    expect(src.patients[0].studies[0].series[0].images.map((i) => i.relPath)).toEqual(['DICOM/I1', 'DICOM/I2']);
    expect(f.reads.length).toBe(0);
  });

  it('finds the exams of loose files when there is no DICOMDIR', async () => {
    const f = folder({ 'a/IM1': dicomImage(), 'a/IM2': dicomImage({ sop: '1.2', instanceNumber: '2' }), 'readme.txt': new Uint8Array(600).fill(65) });
    const src = await loadCdPatients(reader(f), 'h1');
    expect(src.origin).toBe('files');
    expect(src.patients[0].studies[0].uid).toBe(IMAGE_DEFAULTS.study);
    expect(src.patients[0].studies[0].series[0].images.length).toBe(2);
    expect(src.skipped).toBe(0);
  });

  it('falls back to the files when the DICOMDIR is damaged', async () => {
    const f = folder({ DICOMDIR: new Uint8Array(400).fill(3), 'IM1': dicomImage() });
    const src = await loadCdPatients(reader(f), 'h1');
    expect(src.origin).toBe('files');
    expect(src.patients.length).toBe(1);
  });

  it('falls back to the files when the DICOMDIR lists nothing', async () => {
    const f = folder({ DICOMDIR: dicomDir([]), 'IM1': dicomImage() });
    expect((await loadCdPatients(reader(f), 'h1')).origin).toBe('files');
  });

  it('prefers the DICOMDIR closest to the root and resolves paths against its folder', async () => {
    const f = folder({ 'disc/DICOMDIR': discDir(['DICOM/I1']), 'disc/DICOM/I1': dicomImage(), 'other/sub/DICOMDIR': discDir(['X']) });
    const src = await loadCdPatients(reader(f), 'h1');
    expect(src.patients[0].studies[0].series[0].images[0].relPath).toBe('disc/DICOM/I1');
  });

  it('matches the DICOMDIR name in any letter case', async () => {
    const f = folder({ dicomdir: discDir(['I1']), I1: dicomImage() });
    expect((await loadCdPatients(reader(f), 'h1')).origin).toBe('dicomdir');
  });

  it('says there is nothing to show for an empty folder and for a folder without DICOM images', async () => {
    const cases: Record<string, Uint8Array>[] = [{}, { 'a.txt': new Uint8Array(700).fill(65) }, { 'report.dcm': dicomImage({ pixels: false }) }];
    for (const entries of cases) {
      const err = await loadCdPatients(reader(folder(entries)), 'h1').then(() => null, (e: unknown) => e);
      expect(err instanceof I18nError && err.key).toBe('cdr.errNoExams');
    }
  });

  it('passes on the counts of what was left out and whether the folder was cut short', async () => {
    const f = folder({ 'a': dicomImage(), 'b': dicomImage({ sop: '1.2', patientId: 'X', patientName: 'OTHER^ONE' }), 'c': new Uint8Array(500).fill(9) });
    const src = await loadCdPatients(reader(f, true), 'h1');
    expect(src.conflicts).toBe(1);
    expect(src.skipped).toBe(2);
    expect(src.truncated).toBeTrue();
  });

  it('can be cancelled while the files are read', async () => {
    const entries: Record<string, Uint8Array> = {};
    for (let i = 0; i < 100; i++) entries[`f${i}`] = dicomImage({ sop: `1.${i}` });
    const f = folder(entries);
    f.delay = 3;
    const ctl = new AbortController();
    const pending = loadCdPatients(reader(f), 'h1', { signal: ctl.signal });
    setTimeout(() => ctl.abort(), 10);
    expect(isCancelled(await pending.then(() => null, (e: unknown) => e))).toBeTrue();
  });

  it('only hands the bridge the handle it was given, never a path of its own', async () => {
    const f = folder({ a: dicomImage() });
    const seen: unknown[][] = [];
    const r = reader(f);
    const spy: CdReader = {
      listFolder: (h) => { seen.push(['list', h]); return r.listFolder(h); },
      readFile: (h, p) => { seen.push(['read', h, p]); return r.readFile(h, p); },
      readFileHead: (h, p, n) => { seen.push(['head', h, p, n]); return r.readFileHead(h, p, n); },
    };
    await loadCdPatients(spy, 'only-handle');
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((c) => c[1] === 'only-handle')).toBeTrue();
    expect(toBuffer(new Uint8Array(1)).byteLength).toBe(1);
  });
});

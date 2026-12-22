import {
  groupInstances, HEAD_STEPS, InstanceInfo, isCancelled, MAX_FRAMES, MAX_SCAN_FILES, parseInstanceHeader, readInstance, SCAN_CONCURRENCY, scanLooseFiles,
} from './dicom-scan';
import { dicomImage, FakeFolder, IMAGE_DEFAULTS, ImageFixture } from './testing/dicom-fixture';

const image = (over: Partial<ImageFixture> = {}) => dicomImage(over);
const info = (over: Partial<InstanceInfo> = {}): InstanceInfo => ({
  sopUid: '1.1', studyUid: '1.2', seriesUid: '1.3', patientId: 'P1', patientName: 'DOE^JANE', sex: 'F', birthDate: '19800102',
  studyDate: '20261201', studyTime: '101500', studyDescription: 'CT', accession: 'A1', seriesNumber: 1, seriesDescription: 'S',
  modality: 'CT', instanceNumber: 1, frames: 1, ...over,
});
const folder = (entries: Record<string, Uint8Array>) => new FakeFolder(new Map(Object.entries(entries)));

describe('parseInstanceHeader', () => {
  it('reads the attributes of an image', () => {
    const r = parseInstanceHeader(image(), true);
    expect(r.kind).toBe('image');
    if (r.kind !== 'image') return;
    expect(r.info).toEqual({
      sopUid: IMAGE_DEFAULTS.sop, studyUid: IMAGE_DEFAULTS.study, seriesUid: IMAGE_DEFAULTS.series, patientId: 'MRN-1001', patientName: 'DOE^JANE',
      sex: 'F', birthDate: '19800102', studyDate: '20261201', studyTime: '101500', studyDescription: 'CT CHEST', accession: 'ACC1',
      seriesNumber: 2, seriesDescription: 'LUNG', modality: 'CT', instanceNumber: 1, frames: 1,
    });
  });

  it('reads the number of frames of a multi-frame file', () => {
    const r = parseInstanceHeader(image({ frames: '12' }), true);
    expect(r.kind === 'image' && r.info.frames).toBe(12);
  });

  it('drops control characters and caps the length of text', () => {
    const r = parseInstanceHeader(image({ patientName: `DOE\u0007^\u001bJANE${'X'.repeat(300)}`, studyDescription: `A\u0007B\tC` }), true);
    expect(r.kind).toBe('image');
    if (r.kind !== 'image') return;
    expect(r.info.patientName.length).toBe(128);
    expect(r.info.patientName).toMatch(/^DOE\^JANE/);
    // eslint-disable-next-line no-control-regex
    expect(r.info.patientName + r.info.studyDescription).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(r.info.studyDescription).toBe('ABC');
  });

  it('keeps no dates, times or sex that are not in the DICOM format', () => {
    const r = parseInstanceHeader(image({ birthDate: '1980-01-02', studyDate: '2026/12/01', studyTime: '10:15', sex: 'X' }), true);
    expect(r.kind).toBe('image');
    if (r.kind !== 'image') return;
    expect([r.info.birthDate, r.info.studyDate, r.info.studyTime, r.info.sex]).toEqual(['', '', '', '']);
  });

  it('falls back to OT for a modality that is not a code', () => {
    const r = parseInstanceHeader(image({ modality: '<b>x</b>' }), true);
    expect(r.kind === 'image' && r.info.modality).toBe('OT');
  });

  it('refuses what is not a DICOM file', () => {
    const noPrefix = image();
    noPrefix[128] = 0x58;
    const cases: Uint8Array[] = [new Uint8Array(0), new Uint8Array(100), new Uint8Array(500).fill(0x41), noPrefix, new TextEncoder().encode('%PDF-1.7 '.repeat(100))];
    for (const bytes of cases) expect(parseInstanceHeader(bytes, true).kind).toBe('invalid');
  });

  it('refuses an image whose UIDs are missing or malformed', () => {
    const bad = ['', 'abc', '1.2..3', '1.2.3.', '.1.2', '1.2.3 4', `1.${'2'.repeat(70)}`, '1.2.3<script>', '१.२'];
    for (const uid of bad) {
      for (const field of ['sop', 'study', 'series'] as const) {
        expect(parseInstanceHeader(image({ [field]: uid }), true).kind).withContext(`${field}=${uid}`).toBe('invalid');
      }
    }
  });

  it('refuses an image without a size', () => {
    expect(parseInstanceHeader(image({ rows: null }), true).kind).toBe('invalid');
    expect(parseInstanceHeader(image({ columns: null }), true).kind).toBe('invalid');
    expect(parseInstanceHeader(image({ rows: 0 }), true).kind).toBe('invalid');
  });

  it('refuses a number of frames that is not a sensible whole number', () => {
    for (const frames of ['abc', '0', '-3', `${MAX_FRAMES + 1}`]) {
      expect(parseInstanceHeader(image({ frames }), true).kind).withContext(frames).toBe('invalid');
    }
    expect(parseInstanceHeader(image({ frames: `${MAX_FRAMES}` }), true).kind).toBe('image');
  });

  it('does not offer a report, a key object or a segmentation as an image', () => {
    for (const modality of ['SR', 'KO', 'PR', 'SEG', 'RTSTRUCT', 'DOC']) {
      expect(parseInstanceHeader(image({ modality }), true).kind).withContext(modality).toBe('not-image');
    }
  });

  it('calls a file without pixel data a non-image only when the whole header was seen', () => {
    expect(parseInstanceHeader(image({ pixels: false }), true).kind).toBe('not-image');
    expect(parseInstanceHeader(image({ pixels: false }), false).kind).toBe('incomplete');
  });

  it('asks for more bytes when the header is cut off, and gives up when no more can be had', () => {
    const whole = image({ padding: 5000 });
    const cut = whole.subarray(0, 2000);
    expect(parseInstanceHeader(cut, false).kind).toBe('incomplete');
    expect(parseInstanceHeader(cut, true).kind).toBe('invalid');
    expect(parseInstanceHeader(whole, true).kind).toBe('image');
  });
});

describe('readInstance', () => {
  it('reads a small file once, whole', async () => {
    const f = folder({ 'a.dcm': image() });
    const r = await readInstance('a.dcm', f.head);
    expect(r.kind).toBe('image');
    expect(f.reads).toEqual([{ rel: 'a.dcm', n: HEAD_STEPS[0] }]);
  });

  it('takes a larger head only when the header does not fit in the first', async () => {
    const f = folder({ 'big.dcm': image({ padding: 100_000 }) });
    const r = await readInstance('big.dcm', f.head);
    expect(r.kind).toBe('image');
    expect(f.reads.map((x) => x.n)).toEqual([HEAD_STEPS[0], HEAD_STEPS[1]]);
  });

  it('gives up on a header larger than the largest head, without reading more than that', async () => {
    const f = folder({ 'huge.dcm': image({ padding: HEAD_STEPS[2] + 10_000 }) });
    const r = await readInstance('huge.dcm', f.head);
    expect(r.kind).toBe('invalid');
    expect(Math.max(...f.reads.map((x) => x.n))).toBe(HEAD_STEPS[2]);
    expect(f.reads.length).toBe(HEAD_STEPS.length);
  });

  it('does not re-read a short file that is not an image', async () => {
    const f = folder({ 'sr.dcm': image({ pixels: false }) });
    expect((await readInstance('sr.dcm', f.head)).kind).toBe('not-image');
    expect(f.reads.length).toBe(1);
  });
});

describe('groupInstances', () => {
  const item = (relPath: string, over: Partial<InstanceInfo> = {}) => ({ relPath, info: info(over) });

  it('groups images into patient, study and series, in instance order', () => {
    const { patients, dropped } = groupInstances([
      item('c.dcm', { sopUid: '1.c', instanceNumber: 3 }), item('a.dcm', { sopUid: '1.a', instanceNumber: 1 }), item('b.dcm', { sopUid: '1.b', instanceNumber: 2 }),
    ]);
    expect(dropped).toBe(0);
    expect(patients.length).toBe(1);
    expect(patients[0].studies.length).toBe(1);
    const series = patients[0].studies[0].series;
    expect(series.length).toBe(1);
    expect(series[0].images.map((i) => i.relPath)).toEqual(['a.dcm', 'b.dcm', 'c.dcm']);
  });

  it('breaks instance-number ties by path, so the order never depends on read order', () => {
    const a = groupInstances([item('z.dcm', { sopUid: '1.z', instanceNumber: 0 }), item('m.dcm', { sopUid: '1.m', instanceNumber: 0 })]);
    const b = groupInstances([item('m.dcm', { sopUid: '1.m', instanceNumber: 0 }), item('z.dcm', { sopUid: '1.z', instanceNumber: 0 })]);
    expect(a.patients[0].studies[0].series[0].images.map((i) => i.relPath)).toEqual(['m.dcm', 'z.dcm']);
    expect(b.patients).toEqual(a.patients);
  });

  it('keeps separate patients, studies and series apart, newest study first, series by number', () => {
    const { patients } = groupInstances([
      item('1.dcm', { sopUid: '1.1', studyUid: '9.1', studyDate: '20250101', seriesUid: '9.1.2', seriesNumber: 2 }),
      item('2.dcm', { sopUid: '1.2', studyUid: '9.1', studyDate: '20250101', seriesUid: '9.1.1', seriesNumber: 1 }),
      item('3.dcm', { sopUid: '1.3', studyUid: '9.2', studyDate: '20261201', seriesUid: '9.2.1' }),
      item('4.dcm', { sopUid: '1.4', studyUid: '9.3', patientId: 'P2', patientName: 'ABEL^ZED', seriesUid: '9.3.1' }),
    ]);
    expect(patients.map((p) => p.id)).toEqual(['P2', 'P1']);
    const p1 = patients[1];
    expect(p1.studies.map((s) => s.uid)).toEqual(['9.2', '9.1']);
    expect(p1.studies[1].series.map((s) => s.number)).toEqual([1, 2]);
  });

  it('drops a repeated SOP instance in a series', () => {
    const { patients, dropped } = groupInstances([item('a.dcm', { sopUid: '1.a' }), item('a-copy.dcm', { sopUid: '1.a' })]);
    expect(dropped).toBe(1);
    expect(patients[0].studies[0].series[0].images.length).toBe(1);
  });

  it('never mixes another patient’s images into a study', () => {
    const { patients, dropped, conflicts } = groupInstances([
      item('a.dcm', { sopUid: '1.a' }), item('b.dcm', { sopUid: '1.b', patientId: 'OTHER', patientName: 'ELSE^PERSON' }),
    ]);
    expect(conflicts).toBe(1);
    expect(dropped).toBe(1);
    expect(patients.length).toBe(1);
    expect(patients[0].id).toBe('P1');
    expect(patients[0].studies[0].series[0].images.map((i) => i.relPath)).toEqual(['a.dcm']);
  });

  it('tolerates a different spelling of the name when the patient ID is the same', () => {
    const { patients, conflicts } = groupInstances([item('a.dcm', { sopUid: '1.a' }), item('b.dcm', { sopUid: '1.b', patientName: 'DOE^JANE^^^' })]);
    expect(conflicts).toBe(0);
    expect(patients[0].studies[0].series[0].images.length).toBe(2);
  });

  it('identifies a patient by name when the ID is empty', () => {
    const { patients } = groupInstances([item('a.dcm', { sopUid: '1.a', patientId: '', patientName: 'NO^ID' }), item('b.dcm', { sopUid: '1.b', patientId: '', patientName: 'NO^ID' })]);
    expect(patients.length).toBe(1);
  });

  it('carries the frame count of multi-frame files and nothing for single-frame ones', () => {
    const { patients } = groupInstances([item('a.dcm', { sopUid: '1.a', frames: 30 }), item('b.dcm', { sopUid: '1.b', instanceNumber: 2 })]);
    const images = patients[0].studies[0].series[0].images;
    expect(images[0].frames).toBe(30);
    expect(images[1].frames).toBeUndefined();
  });

  it('returns nothing for nothing', () => {
    expect(groupInstances([])).toEqual({ patients: [], dropped: 0, conflicts: 0 });
  });
});

describe('scanLooseFiles', () => {
  const run = (f: FakeFolder, opts = {}) => scanLooseFiles(f.listing(), f.head, opts);

  it('finds the exams in a folder without a DICOMDIR', async () => {
    const f = folder({
      'CT/IM0001': image({ sop: '1.1', instanceNumber: '1' }), 'CT/IM0002': image({ sop: '1.2', instanceNumber: '2' }),
      'MR/a.dcm': image({ sop: '1.3', study: '1.9', series: '1.9.1', patientId: 'P2', patientName: 'ROE^RICHARD', modality: 'MR' }),
    });
    const r = await run(f);
    expect(r.scanned).toBe(3);
    expect(r.skipped).toBe(0);
    expect(r.truncated).toBeFalse();
    expect(r.patients.map((p) => p.name)).toEqual(['DOE^JANE', 'ROE^RICHARD']);
    expect(r.patients[0].studies[0].series[0].images.map((i) => i.relPath)).toEqual(['CT/IM0001', 'CT/IM0002']);
  });

  it('counts what is not an image, damaged, or not DICOM at all, and shows the rest', async () => {
    const f = folder({
      'good.dcm': image(), 'report.dcm': image({ sop: '1.2', pixels: false }), 'notes.txt': new Uint8Array(500).fill(65), 'scan.jpg': new Uint8Array(900),
      'broken.dcm': image({ sop: '1.3', study: 'not-a-uid' }), 'random.bin': new Uint8Array(400).fill(7), 'tiny.dcm': new Uint8Array(20),
    });
    const r = await run(f);
    expect(r.patients[0].studies[0].series[0].images.map((i) => i.relPath)).toEqual(['good.dcm']);
    // notes.txt, scan.jpg and tiny.dcm are filtered by name or size before any read; report, broken and random are read and refused.
    expect(r.scanned).toBe(3 + 1);
    expect(r.skipped).toBe(3);
    expect(f.reads.some((x) => x.rel === 'notes.txt' || x.rel === 'scan.jpg' || x.rel === 'tiny.dcm')).toBeFalse();
  });

  it('does not treat the DICOMDIR itself as an image', async () => {
    const f = folder({ DICOMDIR: image(), 'sub/DICOMDIR': image(), 'a.dcm': image({ sop: '1.9' }) });
    await run(f);
    expect(f.reads.map((x) => x.rel)).toEqual(['a.dcm']);
  });

  it('reports one patient’s images under another patient’s study as left out', async () => {
    const f = folder({ 'a.dcm': image(), 'b.dcm': image({ sop: '1.2', patientId: 'X9', patientName: 'EVIL^TWIN' }) });
    const r = await run(f);
    expect(r.conflicts).toBe(1);
    expect(r.skipped).toBe(1);
    expect(r.patients.length).toBe(1);
  });

  it('keeps going when some files cannot be read and counts them', async () => {
    const f = folder({ 'a.dcm': image(), 'b.dcm': image({ sop: '1.2' }), 'c.dcm': image({ sop: '1.3' }) });
    f.failing.add('b.dcm');
    const r = await run(f);
    expect(r.patients[0].studies[0].series[0].images.length).toBe(2);
    expect(r.skipped).toBe(1);
  });

  it('fails, rather than report an empty folder, when every read fails', async () => {
    const f = folder({ 'a.dcm': image(), 'b.dcm': image({ sop: '1.2' }) });
    f.failing.add('a.dcm').add('b.dcm');
    await expectAsync(run(f)).toBeRejectedWithError(/could not be found/);
  });

  it('finds nothing in an empty folder or one with only other files', async () => {
    expect((await run(folder({}))).patients).toEqual([]);
    expect((await run(folder({ 'a.txt': new Uint8Array(900) }))).patients).toEqual([]);
  });

  it('never has more than the allowed number of reads in flight', async () => {
    const entries: Record<string, Uint8Array> = {};
    for (let i = 0; i < 60; i++) entries[`f${String(i).padStart(3, '0')}.dcm`] = image({ sop: `1.${i}`, instanceNumber: `${i}` });
    const f = folder(entries);
    f.delay = 2;
    const r = await run(f);
    expect(r.patients[0].studies[0].series[0].images.length).toBe(60);
    expect(f.maxInFlight).toBeLessThanOrEqual(SCAN_CONCURRENCY);
    expect(f.maxInFlight).toBeGreaterThan(1);
  });

  it('reports progress that never goes back and ends at the total', async () => {
    const entries: Record<string, Uint8Array> = {};
    for (let i = 0; i < 80; i++) entries[`f${i}.dcm`] = image({ sop: `1.${i}` });
    const calls: [number, number][] = [];
    await run(folder(entries), { onProgress: (d: number, t: number) => calls.push([d, t]) });
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.every(([, t]) => t === 80)).toBeTrue();
    expect(calls.map(([d]) => d)).toEqual([...calls.map(([d]) => d)].sort((a, b) => a - b));
    expect(calls[calls.length - 1]).toEqual([80, 80]);
  });

  it('stops reading once it is cancelled', async () => {
    const entries: Record<string, Uint8Array> = {};
    for (let i = 0; i < 200; i++) entries[`f${String(i).padStart(3, '0')}.dcm`] = image({ sop: `1.${i}` });
    const f = folder(entries);
    f.delay = 2;
    const ctl = new AbortController();
    const pending = run(f, { signal: ctl.signal });
    setTimeout(() => ctl.abort(), 15);
    const err = await pending.then(() => null, (e: unknown) => e);
    expect(isCancelled(err)).toBeTrue();
    const readSoFar = f.reads.length;
    await new Promise((r) => setTimeout(r, 40));
    expect(f.reads.length).toBe(readSoFar);
    expect(readSoFar).toBeLessThan(200);
  });

  it('refuses to start when already cancelled', async () => {
    const ctl = new AbortController();
    ctl.abort();
    const f = folder({ 'a.dcm': image() });
    const err = await run(f, { signal: ctl.signal }).then(() => null, (e: unknown) => e);
    expect(isCancelled(err)).toBeTrue();
    expect(f.reads.length).toBe(0);
  });

  it('reads at most MAX_SCAN_FILES files and says so', async () => {
    const files = Array.from({ length: MAX_SCAN_FILES + 5 }, (_, i) => ({ relPath: `f${String(i).padStart(6, '0')}.dcm`, size: 300 }));
    let reads = 0;
    const r = await scanLooseFiles(files, async () => { reads++; return new ArrayBuffer(10); });
    expect(r.truncated).toBeTrue();
    expect(r.scanned).toBe(MAX_SCAN_FILES);
    expect(reads).toBe(MAX_SCAN_FILES);
  });

  it('shows a multi-frame file once, with its frame count', async () => {
    const r = await run(folder({ 'cine.dcm': image({ frames: '40' }) }));
    expect(r.patients[0].studies[0].series[0].images).toEqual([{ relPath: 'cine.dcm', sopUid: IMAGE_DEFAULTS.sop, instanceNumber: 1, frames: 40 }]);
  });
});

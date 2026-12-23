import {
  FolderFileInfo, ImportPorts, ImportRow, MAX_BATCH_BYTES, MAX_BATCH_FILES, MAX_FAILED_BATCHES_IN_A_ROW, MAX_FILE_BYTES,
  UPLOAD_ATTEMPTS, UploadPart, UploadResult, classifyBatch, hasDicomMagic, isCandidate, partName, planBatches, runBatchImport, selectFiles, shortReason,
} from './batch-import';

const dicom = (): ArrayBuffer => {
  const b = new Uint8Array(200);
  b.set([0x44, 0x49, 0x43, 0x4d], 128);
  return b.buffer;
};
const notDicom = (): ArrayBuffer => new Uint8Array(200).buffer;
const f = (relPath: string, size = 1000): FolderFileInfo => ({ relPath, size });
const ok = (uploaded: number, duplicates = 0, invalid = 0, errors: string[] = []): UploadResult => ({ uploaded, duplicates, invalid, errors });

describe('isCandidate', () => {
  it('keeps files with no extension and DICOM-like names', () => {
    for (const n of ['IM0001', 'a/b/IM0002', 'x.dcm', 'x.DCM', 'x.dicom', 'x.ima', 'x.zip']) expect(isCandidate(n)).withContext(n).toBeTrue();
  });

  it('skips obvious non-images and the directory record', () => {
    for (const n of ['a.jpg', 'a.PNG', 'notes.txt', 'index.html', 'viewer.exe', 'x.dll', 'AUTORUN.INF', 'DICOMDIR', 'sub/dicomdir', 'Thumbs.db', 'a/.DS_Store', 'desktop.ini'])
      expect(isCandidate(n)).withContext(n).toBeFalse();
  });
});

describe('hasDicomMagic', () => {
  it('needs DICM at byte 128', () => {
    expect(hasDicomMagic(dicom())).toBeTrue();
    expect(hasDicomMagic(notDicom())).toBeFalse();
    expect(hasDicomMagic(new ArrayBuffer(10))).toBeFalse();
    const shifted = new Uint8Array(200);
    shifted.set([0x44, 0x49, 0x43, 0x4d], 100);
    expect(hasDicomMagic(shifted.buffer)).toBeFalse();
  });
});

describe('selectFiles', () => {
  const files = [f('a'), f('sub/b'), f('sub/deep/c'), f('pic.jpg'), f('sub/DICOMDIR')];

  it('takes every level when sub-folders count', () => {
    expect(selectFiles(files, { recursive: true }).map((x) => x.relPath)).toEqual(['a', 'sub/b', 'sub/deep/c']);
  });

  it('takes the top level only otherwise', () => {
    expect(selectFiles(files, { recursive: false }).map((x) => x.relPath)).toEqual(['a']);
  });
});

describe('planBatches', () => {
  it('keeps the order and stays inside the file-count limit', () => {
    const items = Array.from({ length: MAX_BATCH_FILES * 2 + 5 }, (_, i) => ({ size: 10, i }));
    const batches = planBatches(items);
    expect(batches.map((b) => b.length)).toEqual([MAX_BATCH_FILES, MAX_BATCH_FILES, 5]);
    expect(batches.flat().map((x) => x.i)).toEqual(items.map((x) => x.i));
  });

  it('stays inside the byte limit and gives an oversize file its own batch', () => {
    const half = MAX_BATCH_BYTES / 2;
    const batches = planBatches([{ size: half }, { size: half }, { size: 1 }, { size: MAX_BATCH_BYTES + 5 }, { size: 1 }]);
    expect(batches.map((b) => b.map((x) => x.size))).toEqual([[half, half], [1], [MAX_BATCH_BYTES + 5], [1]]);
  });

  it('gives nothing for nothing', () => {
    expect(planBatches([])).toEqual([]);
  });
});

describe('classifyBatch', () => {
  it('marks new files as imported', () => {
    expect(classifyBatch(3, ok(3)).map((v) => v.status)).toEqual(['imported', 'imported', 'imported']);
  });

  it('marks files the server already had as duplicates', () => {
    expect(classifyBatch(2, ok(0, 2)).map((v) => v.status)).toEqual(['duplicate', 'duplicate']);
  });

  it('cannot tell new from stored per file, and says so', () => {
    expect(classifyBatch(3, ok(1, 2)).map((v) => v.status)).toEqual(['mixed', 'mixed', 'mixed']);
  });

  it('names the rejected files from the server errors and judges the rest', () => {
    const v = classifyBatch(3, ok(2, 0, 1, ['f1.dcm: not a valid DICOM file']));
    expect(v.map((x) => x.status)).toEqual(['imported', 'rejected', 'imported']);
    expect(v[1].detail).toBe('not a valid DICOM file');
  });

  it('ignores errors that do not name a file of this batch', () => {
    const v = classifyBatch(2, ok(2, 0, 0, ['f9.dcm: nope', 'weird', 'f-1.dcm: x']));
    expect(v.map((x) => x.status)).toEqual(['imported', 'imported']);
  });

  it('calls it failed when the server stored nothing and rejected nothing', () => {
    const v = classifyBatch(2, ok(0, 0, 0));
    expect(v.map((x) => x.status)).toEqual(['failed', 'failed']);
  });

  it('everything rejected is rejected, not failed', () => {
    const v = classifyBatch(1, ok(0, 0, 1, ['f0.dcm: bad']));
    expect(v[0]).toEqual({ status: 'rejected', detail: 'bad' });
  });

  it('keeps a rejection reason short', () => {
    const v = classifyBatch(1, ok(0, 0, 1, ['f0.dcm: ' + 'x'.repeat(1000)]));
    expect(v[0].detail!.length).toBe(160);
  });
});

describe('shortReason', () => {
  it("takes the reason out of Orthanc's JSON error as the server relays it", () => {
    const relayed = 'PACS error: 400 Bad Request: "{<EOL>?"Details" : "Unsupported value representation encountered: ag",<EOL>?"HttpError" : "Bad Request",<EOL>?"Message" : "Parameter out of range"}"';
    expect(shortReason(relayed)).toBe('Unsupported value representation encountered: ag');
  });

  it('tidies a plain message', () => {
    expect(shortReason('PACS error:   Cannot reach\n  Orthanc<EOL>?  ')).toBe('Cannot reach Orthanc');
    expect(shortReason('not a valid DICOM file (missing DICM magic bytes at offset 128)')).toContain('missing DICM');
  });
});

describe('runBatchImport', () => {
  /** A folder whose files are given by name: those starting "bad" are not DICOM, "gone" cannot be read. */
  function setup(opts: { uploads?: (parts: UploadPart[], call: number) => UploadResult | Error } = {}) {
    const calls: UploadPart[][] = [];
    const sleeps: number[] = [];
    const ports: ImportPorts = {
      head: async (rel) => { if (rel.startsWith('gone')) throw new Error('EACCES'); return rel.includes('bad') ? notDicom() : dicom(); },
      read: async (rel) => { if (rel.includes('unreadable')) throw new Error('EBUSY'); return dicom(); },
      upload: async (parts) => {
        calls.push(parts);
        const r = opts.uploads ? opts.uploads(parts, calls.length) : ok(parts.length);
        if (r instanceof Error) throw r;
        return r;
      },
      sleep: async (ms) => { sleeps.push(ms); },
    };
    return { ports, calls, sleeps };
  }
  const run = (files: FolderFileInfo[], ports: ImportPorts, recursive = true, signal = new AbortController().signal) => {
    const updates: { rows: number; summary: string }[] = [];
    const p = runBatchImport(files, { recursive }, ports, signal, (changes, s) => updates.push({ rows: changes.length, summary: JSON.stringify(s) }));
    return { p, updates };
  };
  const statuses = (rows: ImportRow[]) => rows.map((r) => r.status);

  it('sends the DICOM files and reports each one', async () => {
    const { ports, calls } = setup();
    const { rows, summary } = await run([f('a'), f('b'), f('c')], ports).p;

    expect(statuses(rows)).toEqual(['imported', 'imported', 'imported']);
    expect(summary).toEqual({ imported: 3, duplicate: 0, skipped: 0, failed: 0, stopped: false, gaveUp: null });
    expect(calls.length).toBe(1);
    expect(calls[0].map((p) => p.name)).toEqual([partName(0), partName(1), partName(2)]);
  });

  it('sends files under neutral names, never their paths', async () => {
    const { ports, calls } = setup();
    await run([f('PATIENT DOE JOHN/CT/IM1')], ports).p;
    expect(calls[0].map((p) => p.name)).toEqual(['f0.dcm']);
  });

  it('leaves non-DICOM, oversize and unreadable files out of the upload', async () => {
    const { ports, calls } = setup();
    const { rows, summary } = await run([f('a'), f('bad1'), f('huge', MAX_FILE_BYTES + 1), f('gone1'), f('unreadable1'), f('z')], ports).p;

    expect(statuses(rows)).toEqual(['imported', 'notDicom', 'tooLarge', 'unreadable', 'unreadable', 'imported']);
    expect(summary.skipped).toBe(4);
    expect(calls.flatMap((c) => c).length).toBe(2);
  });

  it('numbers the parts of a batch with no gaps even when a file cannot be read', async () => {
    const { ports, calls } = setup();
    await run([f('a'), f('unreadable1'), f('c')], ports).p;
    expect(calls[0].map((p) => p.name)).toEqual(['f0.dcm', 'f1.dcm']);
  });

  it('works through a big folder in batches within the limits', async () => {
    const { ports, calls } = setup();
    const files = Array.from({ length: 100 }, (_, i) => f(`IM${i}`));
    const { summary } = await run(files, ports).p;

    expect(calls.map((c) => c.length)).toEqual([MAX_BATCH_FILES, MAX_BATCH_FILES, 20]);
    expect(summary.imported).toBe(100);
  });

  it('uses the server answer: duplicates and rejections', async () => {
    const { ports } = setup({ uploads: () => ok(1, 0, 1, ['f1.dcm: damaged']) });
    const { rows } = await run([f('a'), f('b')], ports).p;
    expect(statuses(rows)).toEqual(['imported', 'rejected']);
    expect(rows[1].detail).toBe('damaged');
  });

  it('retries a busy server and then succeeds', async () => {
    const { ports, calls, sleeps } = setup({ uploads: (parts, n) => (n < 3 ? Object.assign(new Error('busy'), { status: 429 }) : ok(parts.length)) });
    const { rows, summary } = await run([f('a')], ports).p;

    expect(calls.length).toBe(3);
    expect(sleeps).toEqual([2000, 4000]);
    expect(statuses(rows)).toEqual(['imported']);
    expect(summary.failed).toBe(0);
  });

  it('does not retry a refusal that will not change, and goes on with the next batch', async () => {
    const { ports, calls } = setup({ uploads: (parts, n) => (n === 1 ? Object.assign(new Error('no'), { status: 403 }) : ok(parts.length)) });
    const files = Array.from({ length: MAX_BATCH_FILES + 1 }, (_, i) => f(`IM${i}`));
    const { rows, summary } = await run(files, ports).p;

    expect(calls.length).toBe(2);
    expect(summary).toEqual(jasmine.objectContaining({ failed: MAX_BATCH_FILES, imported: 1, gaveUp: null }));
    expect(rows[0].detail).toContain('HTTP 403');
  });

  it('gives up after several refused batches in a row', async () => {
    const { ports, calls } = setup({ uploads: () => Object.assign(new Error('down'), { status: 403 }) });
    const files = Array.from({ length: MAX_BATCH_FILES * 6 }, (_, i) => f(`IM${i}`));
    const { rows, summary } = await run(files, ports).p;

    expect(calls.length).toBe(MAX_FAILED_BATCHES_IN_A_ROW);
    expect(summary.gaveUp).toContain('HTTP 403');
    expect(rows.filter((r) => r.status === 'queued').length).toBe(MAX_BATCH_FILES * 3);
  });

  it('stops after the transient-retry budget when the server stays busy', async () => {
    const { ports, calls } = setup({ uploads: () => Object.assign(new Error('busy'), { status: 503 }) });
    const { summary } = await run([f('a')], ports).p;
    expect(calls.length).toBe(UPLOAD_ATTEMPTS);
    expect(summary.failed).toBe(1);
  });

  it('stops on request, leaving the rest queued, and says it was stopped', async () => {
    const ctl = new AbortController();
    const { ports, calls } = setup({ uploads: (parts) => { ctl.abort(); return ok(parts.length); } });
    const files = Array.from({ length: MAX_BATCH_FILES * 3 }, (_, i) => f(`IM${i}`));
    const { rows, summary } = await run(files, ports, true, ctl.signal).p;

    expect(calls.length).toBe(1);
    expect(summary.stopped).toBeTrue();
    expect(rows.filter((r) => r.status === 'imported').length).toBe(MAX_BATCH_FILES);
    expect(rows.filter((r) => r.status === 'queued').length).toBe(MAX_BATCH_FILES * 2);
  });

  it('does nothing when it is stopped before it starts', async () => {
    const ctl = new AbortController();
    ctl.abort();
    const { ports, calls } = setup();
    const { summary } = await run([f('a')], ports, true, ctl.signal).p;
    expect(calls.length).toBe(0);
    expect(summary.stopped).toBeTrue();
  });

  it('leaves sub-folders alone when asked', async () => {
    const { ports, calls } = setup();
    const { rows } = await run([f('top'), f('sub/inner')], ports, false).p;
    expect(rows.map((r) => r.relPath)).toEqual(['top']);
    expect(calls.flatMap((c) => c).length).toBe(1);
  });

  it('reports progress in groups, not per file', async () => {
    const { ports } = setup();
    const files = Array.from({ length: 250 }, (_, i) => f(`bad${i}`));
    const { p, updates } = run(files, ports);
    await p;
    expect(updates.length).toBeLessThanOrEqual(5);
    expect(updates.reduce((n, u) => n + u.rows, 0)).toBe(250);
  });

  it('hands out a copy of the totals, not the live object', async () => {
    const { ports } = setup();
    const { p, updates } = run([f('a'), f('b')], ports);
    await p;
    expect(JSON.parse(updates[updates.length - 1].summary).imported).toBe(2);
  });
});

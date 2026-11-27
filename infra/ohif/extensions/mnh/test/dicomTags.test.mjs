// Tests for the DICOM Tags panel's pure logic. Run: node --test infra/ohif/extensions/mnh/test/dicomTags.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTagRows, filterRows, patientInfoRows, rowMatches, tagDigits } from '../src/dicomTags/tagRows.js';
import { currentUser, loadFavorites, saveFavorites, storageKey, toggleFavorite } from '../src/dicomTags/favorites.js';

// The slice of the DICOM dictionary (dcmjs nameMap shape) the tests use.
const nameMap = {
  PatientName: { tag: '(0010,0010)', vr: 'PN' },
  PatientID: { tag: '(0010,0020)', vr: 'LO' },
  PatientBirthDate: { tag: '(0010,0030)', vr: 'DA' },
  StudyDate: { tag: '(0008,0020)', vr: 'DA' },
  StudyTime: { tag: '(0008,0030)', vr: 'TM' },
  Modality: { tag: '(0008,0060)', vr: 'CS' },
  ImageType: { tag: '(0008,0008)', vr: 'CS' },
  PixelSpacing: { tag: '(0028,0030)', vr: 'DS' },
  WindowCenter: { tag: '(0028,1050)', vr: 'DS' },
  ReferencedImageSequence: { tag: '(0008,1140)', vr: 'SQ' },
  ReferencedSOPInstanceUID: { tag: '(0008,1155)', vr: 'UI' },
  PixelData: { tag: '(7FE0,0010)', vr: 'OW' },
  RETIRED_Unused: { tag: '(0008,0010)', vr: 'SH' },
};

const instance = {
  Modality: 'CT',
  PatientName: [{ Alphabetic: 'DOE^JOHN' }],
  PatientID: 'MRN-1',
  PatientBirthDate: '19800115',
  StudyDate: '20261120',
  StudyTime: '093005.123',
  ImageType: ['ORIGINAL', 'PRIMARY', 'AXIAL'],
  PixelSpacing: [0.7, 0.7],
  WindowCenter: 40,
  PixelData: { BulkDataURI: 'http://x/bulk' },
  RETIRED_Unused: 'old',
  ReferencedImageSequence: [{ ReferencedSOPInstanceUID: '1.2.3' }, { ReferencedSOPInstanceUID: '1.2.4' }],
  '00291010': 'private',
  imageId: 'wadors:http://x', // OHIF's own field, not a tag
  _vrMap: {},
};

test('lists tags in tag order with readable values, skipping non-DICOM fields', () => {
  const rows = buildTagRows(instance, nameMap).filter(r => r.depth === 0);
  assert.deepEqual(rows.map(r => r.tag), [
    '(0008,0008)', '(0008,0010)', '(0008,0020)', '(0008,0030)', '(0008,0060)', '(0008,1140)',
    '(0010,0010)', '(0010,0020)', '(0010,0030)', '(0028,0030)', '(0028,1050)', '(0029,1010)', '(7FE0,0010)',
  ]);
  const value = keyword => rows.find(r => r.keyword === keyword).value;
  assert.equal(value('ImageType'), 'ORIGINAL\\PRIMARY\\AXIAL');
  assert.equal(value('PatientName'), 'DOE^JOHN');
  assert.equal(value('WindowCenter'), '40');
  assert.equal(value('PixelData'), '[bulk data]');
  assert.equal(value('Unused'), 'old', 'retired prefix dropped');
  assert.equal(rows.find(r => r.tag === '(0029,1010)').keyword, 'Private tag');
});

test('expands sequences item by item, one level deeper each', () => {
  const rows = buildTagRows(instance, nameMap);
  const start = rows.findIndex(r => r.kind === 'sequence');
  const nested = rows.slice(start, start + 5).map(r => [r.kind, r.depth, r.keyword, r.value]);
  assert.deepEqual(nested, [
    ['sequence', 0, 'ReferencedImageSequence', '2 items'],
    ['item', 1, 'Item #1', ''],
    ['element', 2, 'ReferencedSOPInstanceUID', '1.2.3'],
    ['item', 1, 'Item #2', ''],
    ['element', 2, 'ReferencedSOPInstanceUID', '1.2.4'],
  ]);
});

test('an empty (type 2) sequence is listed with no items', () => {
  const rows = buildTagRows({ ReferencedImageSequence: null }, nameMap);
  assert.deepEqual(rows.map(r => [r.kind, r.value]), [['sequence', '0 items']]);
});

test('search matches keyword, value and tag number in any form', () => {
  const row = { keyword: 'PatientName', value: 'DOE^JOHN', tag: '(0010,0010)' };
  for (const query of ['patientname', 'john', '0010,0010', '(0010,0010)', '00100010', '0010']) {
    assert.ok(rowMatches(row, query), query);
  }
  for (const query of ['0020,0010', 'smith', '001']) {
    assert.ok(!rowMatches(row, query), query);
  }
  assert.equal(tagDigits('(7fe0, 0010)'), '7FE00010');
});

test('a search keeps the sequences and items a match sits in', () => {
  const rows = filterRows(buildTagRows(instance, nameMap), '1.2.4');
  assert.deepEqual(rows.map(r => r.keyword), ['ReferencedImageSequence', 'Item #2', 'ReferencedSOPInstanceUID']);
  assert.equal(filterRows(rows, '  ').length, rows.length);
});

test('patient info shows the curated fields present, made readable', () => {
  const rows = patientInfoRows(instance, nameMap);
  const value = label => rows.find(r => r.label === label)?.value;
  assert.equal(value('Name'), 'DOE, JOHN');
  assert.equal(value('Birth date'), '1980-01-15');
  assert.equal(value('Study date'), '2026-11-20');
  assert.equal(value('Study time'), '09:30:05');
  assert.equal(value('Pixel spacing (mm)'), '0.7\\0.7');
  assert.equal(value('Sex'), undefined, 'absent fields are left out');
  assert.deepEqual(patientInfoRows(null, nameMap), []);
});

test('favourites are per user and survive a broken or missing storage', () => {
  const store = new Map();
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };

  assert.ok(loadFavorites(storage, 'alice').includes('(0010,0010)'), 'defaults before any star');
  saveFavorites(storage, 'alice', toggleFavorite([], '(0028,0030)'));
  assert.deepEqual(loadFavorites(storage, 'alice'), ['(0028,0030)']);
  assert.notDeepEqual(loadFavorites(storage, 'bob'), ['(0028,0030)']);
  assert.deepEqual(toggleFavorite(['(0028,0030)'], '(0028,0030)'), []);

  store.set(storageKey('carol'), 'not json');
  assert.ok(loadFavorites(storage, 'carol').length > 0);

  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.ok(loadFavorites(throwing, 'alice').length > 0);
  assert.doesNotThrow(() => saveFavorites(throwing, 'alice', []));
  assert.ok(loadFavorites(null, 'alice').length > 0);
});

test('the user comes from the viewer login cookie', () => {
  const jwt = payload => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
  assert.equal(currentUser(`a=1; mri_viewer_token=${jwt({ sub: 'radiologist1' })}`), 'radiologist1');
  assert.equal(currentUser('a=1'), 'anonymous');
  assert.equal(currentUser('mri_viewer_token=garbage'), 'anonymous');
  assert.equal(currentUser(`mri_viewer_token=${jwt({})}`), 'anonymous');
});

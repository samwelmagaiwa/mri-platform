import type { ServerNode } from './dicom-servers.api';
import { dicomDateRange, emptyServer, formOf, toQuery, toSaveRequest, validateServer } from './server-form';

const clv = { name: 'CLV', host: '192.168.30.230', location: 'MLG', aet: 'SERVERAE', port: 104, autoSearch: true };
const blank = { patientId: '', patientName: '', accession: '', modality: '', from: '', to: '' };

describe('server form', () => {
  it('accepts a ClearCanvas server as entered in its own dialog', () => {
    expect(validateServer(clv, [])).toEqual({});
  });

  it('points at each field that is wrong', () => {
    const errors = validateServer({ ...clv, name: 'my server', host: 'http://x/y', aet: 'A_TITLE_FAR_TOO_LONG', port: 70000 }, []);
    expect(errors).toEqual({ name: 'ds.nameRule', host: 'ds.hostRule', aet: 'ds.aetRule', port: 'ds.portRule' });
    expect(validateServer({ ...clv, port: null }, []).port).toBe('ds.portRule');
    expect(validateServer(clv, ['CLV']).name).toBe('ds.nameTaken');
  });

  it('gives a new server no right over our archive beyond sending images', () => {
    const body = toSaveRequest({ ...clv, host: ' 192.168.30.230 ' }, null);
    expect(body).toEqual(jasmine.objectContaining({
      nodeType: 'REMOTE_PACS', host: '192.168.30.230', location: 'MLG', autoSearch: true,
      allowStore: true, allowFind: false, allowMove: false, allowGet: false, allowWorklist: false, allowStorageCommitment: false,
    }));
  });

  it('keeps the type and permissions of a server that is edited', () => {
    const existing: ServerNode = {
      name: 'WS', aet: 'WS', host: 'ws', port: 104, manufacturer: 'GE HealthCare', nodeType: 'WORKSTATION', autoSearch: false,
      permissions: { store: true, worklist: false, find: true, move: true, get: false, storageCommitment: false },
    };
    const body = toSaveRequest(formOf(existing), existing);
    expect(body).toEqual(jasmine.objectContaining({ nodeType: 'WORKSTATION', manufacturer: 'GE HealthCare', allowFind: true, allowMove: true, autoSearch: false }));
  });

  it('starts a new server on the standard DICOM port', () => {
    expect(emptyServer().port).toBe(104);
  });
});

describe('remote search', () => {
  it('builds DICOM dates and ranges', () => {
    expect(dicomDateRange('', '')).toBe('');
    expect(dicomDateRange('2026-12-01', '2026-12-01')).toBe('20261201');
    expect(dicomDateRange('2026-12-01', '2026-12-28')).toBe('20261201-20261228');
    expect(dicomDateRange('2026-12-01', '')).toBe('20261201-');
    expect(dicomDateRange('', '2026-12-28')).toBe('-20261228');
  });

  it('refuses a search with no criteria, also a bare wildcard', () => {
    expect(toQuery(blank)).toBeNull();
    expect(toQuery({ ...blank, patientName: ' ** ' })).toBeNull();
    expect(toQuery({ ...blank, modality: ' mr ' })).toEqual(jasmine.objectContaining({ modality: 'MR' }));
  });
});

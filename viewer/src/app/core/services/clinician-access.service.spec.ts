import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ClinicianAccessService, MAX_PATIENT_ID, PatientAccess, cleanPatientId } from './clinician-access.service';

const grant = (id: string, clinicianId: string, patientId: string, grantedAt: string): PatientAccess =>
  ({ id, clinicianId, patientId, grantedBy: 'admin', grantedAt });

describe('cleanPatientId', () => {
  it('trims and keeps an ordinary patient id', () => {
    expect(cleanPatientId('  A836344 ')).toBe('A836344');
    expect(cleanPatientId('M66-33-35')).toBe('M66-33-35');
  });

  it('refuses empty, overlong and control-character ids', () => {
    expect(cleanPatientId('')).toBeNull();
    expect(cleanPatientId('   ')).toBeNull();
    expect(cleanPatientId('x'.repeat(MAX_PATIENT_ID + 1))).toBeNull();
    expect(cleanPatientId('x'.repeat(MAX_PATIENT_ID))).not.toBeNull();
    expect(cleanPatientId('A\nB')).toBeNull();
    expect(cleanPatientId('A\u0000B')).toBeNull();
    expect(cleanPatientId('A\\B')).toBeNull();
  });
});

describe('ClinicianAccessService', () => {
  let service: ClinicianAccessService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ClinicianAccessService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it("lists only the chosen doctor's patients, oldest first", () => {
    let result: PatientAccess[] = [];
    service.forClinician('dr1').subscribe((r) => (result = r));
    http.expectOne('/api/v1/admin/clinician-access').flush([
      grant('3', 'dr1', 'C', '2026-12-03T00:00:00Z'),
      grant('1', 'dr2', 'X', '2026-12-01T00:00:00Z'),
      grant('2', 'dr1', 'B', '2026-12-02T00:00:00Z'),
    ]);
    expect(result.map((g) => g.patientId)).toEqual(['B', 'C']);
  });

  it('grants access with the doctor and the patient in the body', () => {
    service.grant('dr1', 'A836344').subscribe();
    const req = http.expectOne('/api/v1/admin/clinician-access');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ clinicianId: 'dr1', patientId: 'A836344' });
    req.flush(grant('1', 'dr1', 'A836344', '2026-12-01T00:00:00Z'));
  });

  it('revokes by the access id, encoded in the path', () => {
    service.revoke('a/b c').subscribe();
    const req = http.expectOne('/api/v1/admin/clinician-access/a%2Fb%20c');
    expect(req.request.method).toBe('DELETE');
    req.flush(null);
  });
});

import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { DicomUploadService } from './dicom-upload.service';

describe('DicomUploadService', () => {
  let service: DicomUploadService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    service = TestBed.inject(DicomUploadService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const parts = [{ name: 'f0.dcm', bytes: new Uint8Array([1, 2, 3]).buffer }, { name: 'f1.dcm', bytes: new Uint8Array([4]).buffer }];

  it('posts every file as a part named "files" under its neutral name', async () => {
    const done = service.upload(parts, new AbortController().signal);
    const req = http.expectOne('/api/v1/upload/batch');
    expect(req.request.method).toBe('POST');
    const form = req.request.body as FormData;
    expect(form.getAll('files').map((f) => (f as File).name)).toEqual(['f0.dcm', 'f1.dcm']);
    req.flush({ uploaded: 2, duplicates: 0, invalid: 0, errors: [] });
    expect(await done).toEqual({ uploaded: 2, duplicates: 0, invalid: 0, errors: [] });
  });

  it('leaves the content type to the browser, which adds the multipart boundary', () => {
    void service.upload(parts, new AbortController().signal).catch(() => undefined);
    const req = http.expectOne('/api/v1/upload/batch');
    expect(req.request.headers.has('Content-Type')).toBeFalse();
    req.flush({ uploaded: 0, duplicates: 0, invalid: 0, errors: [] });
  });

  it('cancels the request when the signal aborts', async () => {
    const ctl = new AbortController();
    const done = service.upload(parts, ctl.signal);
    const req = http.expectOne('/api/v1/upload/batch');
    ctl.abort();
    await expectAsync(done).toBeRejected();
    expect(req.cancelled).toBeTrue();
  });

  it('passes an HTTP error on, with its status', async () => {
    const done = service.upload(parts, new AbortController().signal);
    http.expectOne('/api/v1/upload/batch').flush({ error: 'no' }, { status: 403, statusText: 'Forbidden' });
    await expectAsync(done).toBeRejectedWith(jasmine.objectContaining({ status: 403 }));
  });
});

import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { StudyService } from '../../core/services/study.service';
import { ShareLinkOpenComponent, shareLinkProblem } from './share-link-open.component';

describe('ShareLinkOpenComponent', () => {
  let studies: jasmine.SpyObj<StudyService>;
  let router: jasmine.SpyObj<Router>;

  function open(token: string): ComponentFixture<ShareLinkOpenComponent> {
    TestBed.configureTestingModule({
      providers: [
        { provide: StudyService, useValue: studies },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => token } } } },
      ],
    });
    const fixture = TestBed.createComponent(ShareLinkOpenComponent);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(() => {
    studies = jasmine.createSpyObj('StudyService', ['resolveShareLink']);
    router = jasmine.createSpyObj('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
  });

  it('opens the study the token was issued for, without keeping the token in history', () => {
    studies.resolveShareLink.and.returnValue(of({ studyId: 'study-1' }));
    open('tok_en-1');
    expect(studies.resolveShareLink).toHaveBeenCalledWith('tok_en-1');
    expect(router.navigate).toHaveBeenCalledWith(['/study', 'study-1'], { replaceUrl: true });
  });

  it('says so when the link has expired and goes nowhere', () => {
    studies.resolveShareLink.and.returnValue(throwError(() => new HttpErrorResponse({ status: 410 })));
    const fixture = open('old');
    expect(router.navigate).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('expired');
  });

  it('gives a plain reason for each failure', () => {
    const msg = (status: number) => shareLinkProblem(new HttpErrorResponse({ status }));
    expect(msg(404)).toContain('not valid');
    expect(msg(400)).toContain('not valid');
    expect(msg(410)).toContain('expired');
    expect(msg(403)).toContain('not allowed');
    expect(msg(429)).toContain('Too many');
    expect(msg(0)).toContain('Cannot reach');
    expect(msg(500)).toContain('could not be opened');
  });
});

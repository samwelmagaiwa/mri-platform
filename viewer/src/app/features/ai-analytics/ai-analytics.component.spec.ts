import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { AiAnalyticsComponent } from './ai-analytics.component';

describe('AiAnalyticsComponent', () => {
  let fixture: ComponentFixture<AiAnalyticsComponent>;
  let http: HttpTestingController;
  let page: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    });
    fixture = TestBed.createComponent(AiAnalyticsComponent);
    http = TestBed.inject(HttpTestingController);
    page = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  function show(total: number, reviewed: number, accepted: number): void {
    http.expectOne('/api/v1/analysis-jobs/analytics').flush({
      overallTotal: total,
      overallReviewed: reviewed,
      overallAccepted: accepted,
      avgTurnaroundMs: 2000,
      byModel: [{ model: 'lung', total, reviewed, accepted, avgTurnaroundMs: 2000 }],
    });
    fixture.detectChanges();
  }

  const text = (selector: string) => page.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();

  it('rates acceptance over the reviewed jobs, not over every job', () => {
    show(10, 4, 3);

    expect(text('.ai-tile--teal .ai-tile__value')).toBe('75%');
    expect(text('.ai-tile--green .ai-tile__value')).toBe('3 / 4');
    expect(text('.ai-model-pct')).toBe('75%');
    expect(text('.ai-model-meta')).toBe('3/4 accepted · 10 jobs · 2.0s avg');
    expect(page.querySelector('.ai-note')).toBeNull();
  });

  it('shows no rate, and says why, while no job has been fully reviewed', () => {
    show(5, 0, 0);

    expect(text('.ai-tile--teal .ai-tile__value')).toBe('—');
    expect(text('.ai-model-pct')).toBe('—');
    expect(text('.ai-note')).toContain('No AI job has had all its regions reviewed');
  });

  it('shows 0% when jobs were reviewed and none was accepted', () => {
    show(5, 2, 0);

    expect(text('.ai-tile--teal .ai-tile__value')).toBe('0%');
  });

  it('does not ask for reviews when there is no job at all', () => {
    show(0, 0, 0);

    expect(page.querySelector('.ai-note')).toBeNull();
  });
});

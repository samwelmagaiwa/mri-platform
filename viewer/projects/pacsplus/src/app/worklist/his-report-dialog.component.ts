import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import type { HisReportAnswer, HisWorklistItem } from '@mri/core/models/study.model';
import { StudyService } from '@mri/core/services/study.service';
import { apiError } from '../core/api-error';
import { I18nService } from '../core/i18n/i18n.service';
import type { TranslationKey } from '../core/i18n/en';
import { TPipe } from '../core/i18n/t.pipe';
import { DialogFrameComponent } from '../ui/dialog-frame.component';
import { displayDateTime } from './exam.model';

export interface HisReportDialogData {
  order: HisWorklistItem;
}

const NO_REPORT: Readonly<Record<Exclude<HisReportAnswer['state'], 'AVAILABLE'>, TranslationKey>> = {
  NOT_CONNECTED: 'hisrep.notConnected',
  NOT_FOUND: 'hisrep.notFound',
  NOT_VERIFIED: 'hisrep.notVerified',
  UNREACHABLE: 'hisrep.unreachable',
};

/** Read-only view of the report the HIS holds for one order. */
@Component({
  selector: 'pp-his-report-dialog',
  standalone: true,
  imports: [DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-dialog-frame [title]="'hisrep.title' | t" (closed)="ref.close()">
      <div class="sheet">
        <div class="who">{{ order.patientName }} · {{ order.medicalRecordNumber }}</div>
        <div class="what">{{ order.serviceName }} · {{ order.orderNumber }} · {{ order.orderDate }}</div>
        @if (loading()) { <div role="status">{{ 'hisrep.loading' | t }}</div> }
        @if (problem()) { <div class="problem" role="alert">{{ problem() }}</div> }
        @if (report(); as r) {
          @if (!r.verified) { <div class="draft" role="note">{{ 'hisrep.preliminary' | t }}</div> }
          <h4>{{ 'hisrep.findings' | t }}</h4>
          <div class="rtext">{{ r.findings || '—' }}</div>
          <h4>{{ 'hisrep.impression' | t }}</h4>
          <div class="rtext">{{ r.impression || '—' }}</div>
          @if (r.reportedBy) { <div class="by">{{ 'hisrep.reportedBy' | t: { name: r.reportedBy, when: when(r.reportedAt) } }}</div> }
          @if (r.verifiedBy) { <div class="by">{{ 'hisrep.verifiedBy' | t: { name: r.verifiedBy, when: when(r.verifiedAt) } }}</div> }
        }
      </div>
      <ng-container footer>
        @if (retry()) { <button type="button" class="pp-btn" (click)="load()">{{ 'hisrep.retry' | t }}</button> }
        <button type="button" class="pp-btn primary" (click)="ref.close()">{{ 'common.close' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`.sheet { width: 520px; max-width: 80vw; line-height: 1.45; } .who { font-weight: 600; } .what, .by { color: var(--pp-text-dim); }
            .what { margin-bottom: 10px; } .by { margin-top: 8px; } h4 { margin: 10px 0 3px; font-size: 12px; }
            .rtext { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; max-height: 34vh; overflow: auto;
                    background: var(--pp-bg-input); border: 1px solid #1c1c1e; padding: 6px 8px; }
            .problem { color: var(--pp-warn); } .draft { color: var(--pp-warn); font-weight: 600; }`],
})
export class HisReportDialogComponent implements OnInit {
  readonly order = inject<HisReportDialogData>(DIALOG_DATA).order;
  readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly studies = inject(StudyService);
  private readonly i18n = inject(I18nService);

  readonly loading = signal(true);
  readonly report = signal<HisReportAnswer['report']>(null);
  readonly problem = signal('');
  /** Asking again can help only when the HIS or the server did not answer. */
  readonly retry = signal(false);

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.problem.set('');
    this.retry.set(false);
    try {
      const { orderNumber, testCode, orderDate } = this.order;
      const answer = await firstValueFrom(this.studies.getHisReport(orderNumber, testCode, orderDate));
      if (answer.state === 'AVAILABLE' && answer.report) {
        this.report.set(answer.report);
      } else {
        this.problem.set(this.i18n.t(NO_REPORT[answer.state as keyof typeof NO_REPORT] ?? 'hisrep.notFound'));
        this.retry.set(answer.state === 'UNREACHABLE');
      }
    } catch (e) {
      // A server from before this endpoint existed answers 404: the same as a report service not being there.
      const missing = (e as { status?: number } | undefined)?.status === 404;
      this.problem.set(missing ? this.i18n.t('hisrep.oldServer') : apiError(e, this.i18n, 'hisrep.failed'));
      this.retry.set(!missing);
    } finally {
      this.loading.set(false);
    }
  }

  when(iso: string | null): string {
    return iso ? displayDateTime(iso) : '—';
  }
}

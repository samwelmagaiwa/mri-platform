import { Injectable, inject } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import type { StudyPriority, StudySummary } from '@mri/core/models/study.model';
import { StudyService } from '@mri/core/services/study.service';
import { ReportService } from '@mri/core/services/report.service';
import { apiError } from '../core/api-error';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { MessageService } from '../ui/messages.service';
import { I18nService } from '../core/i18n/i18n.service';
import type { TranslationKey } from '../core/i18n/en';
import { MenuItem, SEP } from '../ui/menu.model';
import {
  ExamDialogData, MatchingExamDialogComponent, MergeExamDialogComponent, MergePatientDialogComponent,
  ModifyExamDialogComponent, ReferDialogComponent, SendScpDialogComponent, SplitExamDialogComponent,
} from './exam-dialogs.component';
import { BatchImportDialogComponent, BatchImportResult } from './batch-import-dialog.component';
import { displayName } from './exam.model';
import type { ViewerMode } from '@desktop/desktop-api';

const READ_ROLES = ['ADMIN', 'RADIOLOGIST', 'TECHNICIAN', 'CLINICIAN'];
const SEND_ROLES = ['ADMIN', 'TECHNICIAN', 'RADIOLOGIST'];
const FIX_ROLES = ['ADMIN', 'TECHNICIAN'];
const SIGN_ROLES = ['ADMIN', 'RADIOLOGIST'];
/** Who may send DICOM files to the PACS (the API's upload endpoint is for these two). */
export const IMPORT_ROLES = ['ADMIN', 'TECHNICIAN'];

/** Callbacks the worklist gives the commands so they can refresh or drive its panels. */
export interface ExamMenuContext {
  selection: StudySummary[];
  reload: () => void;
  focusReport: () => void;
  /** Report templates, already loaded by the worklist. */
  templates: () => { name: string; body: string }[];
  applyTemplate: (body: string) => void;
  rememberOpened: (ids: string[]) => void;
  /** Drops exams from the 'This computer' list (the recently opened ones), which would otherwise keep showing a deleted exam. */
  forget: (ids: string[]) => void;
}

/** Everything the worklist can do to an exam; shared by the right-click menu, toolbar and shortcuts. */
@Injectable({ providedIn: 'root' })
export class ExamCommands {
  private readonly studies = inject(StudyService);
  private readonly reports = inject(ReportService);
  private readonly bridge = inject(DesktopBridge);
  private readonly auth = inject(PpAuthService);
  private readonly messages = inject(MessageService);
  private readonly i18n = inject(I18nService);
  private readonly dialog = inject(Dialog);

  /** Conference / export folder picked earlier in this run (never persisted: a folder handle is per session). */
  private conferenceFolder: string | null = null;

  openExam(selection: StudySummary[], mode: ViewerMode = 'normal', ctx?: Pick<ExamMenuContext, 'rememberOpened'>): Promise<void> {
    if (!this.auth.hasRole(...READ_ROLES) || selection.length === 0) return Promise.resolve();
    const ids = selection.slice(0, 4).map((s) => s.id);
    ctx?.rememberOpened(ids);
    return this.bridge.openViewer({ studyIds: ids, mode });
  }

  async setPriority(exam: StudySummary, priority: StudyPriority, ctx: ExamMenuContext): Promise<void> {
    try {
      await firstValueFrom(this.studies.setPriority(exam.id, priority));
      ctx.reload();
    } catch {
      await this.messages.alert(this.i18n.t('ec.priorityFail'));
    }
  }

  /** @param baseRevision the revision on screen, when the report is shown: a newer one is not signed */
  async confirmReport(exam: StudySummary, ctx: ExamMenuContext, baseRevision?: number): Promise<void> {
    const ok = await this.messages.confirm(
      this.i18n.t('ec.confirmQ', { name: displayName(exam) }), this.i18n.t('ec.confirmTitle'), this.i18n.t('common.confirm'));
    if (!ok) return;
    try {
      await firstValueFrom(this.reports.signReport(exam.id, baseRevision));
      ctx.reload();
    } catch (e) {
      await this.messages.alert(apiError(e, this.i18n, 'ec.confirmFail'));
    }
  }

  async savePdf(exam: StudySummary): Promise<void> {
    try {
      const blob = await firstValueFrom(this.studies.downloadReportPdf(exam.id, true));
      await this.bridge.saveFile(`report-${exam.patientId ?? exam.id}.pdf`, blob, [{ name: 'PDF', extensions: ['pdf'] }]);
    } catch {
      await this.messages.alert(this.i18n.t('ec.noSigned'));
    }
  }

  async sendToFolder(exam: StudySummary, conference: boolean): Promise<void> {
    if (!this.bridge.isDesktop) { await this.messages.alert(this.i18n.t('ec.needsDesktop')); return; }
    try {
      let handle: string | undefined;
      if (conference) {
        if (!this.conferenceFolder) {
          const picked = await this.bridge.pickFolder('conference');
          if (!picked) return;
          this.conferenceFolder = picked.handleId;
        }
        handle = this.conferenceFolder;
      }
      const ticket = await firstValueFrom(this.studies.studyDownloadTicket(exam.id, 'DICOMDIR'));
      const path = ticket.url.startsWith('/') ? ticket.url : new URL(ticket.url).pathname + new URL(ticket.url).search;
      const name = `${(exam.patientId ?? 'study').replace(/[^\w.-]/g, '_')}-${exam.id.slice(0, 8)}.zip`;
      const saved = await this.bridge.downloadApiFile(path, name, handle);
      if (saved) await this.messages.alert(this.i18n.t('ec.saved'));
    } catch {
      await this.messages.alert(this.i18n.t('ec.saveFail'));
    }
  }

  async softDelete(exam: StudySummary, ctx: ExamMenuContext): Promise<void> {
    const ok = await this.messages.confirm(
      this.i18n.t('ec.deleteQ', { name: displayName(exam), description: exam.description ?? '' }),
      this.i18n.t('ec.deleteTitle'), this.i18n.t('common.delete'), true);
    if (!ok) return;
    try {
      await firstValueFrom(this.studies.softDelete(exam.id));
      ctx.forget([exam.id]);
      ctx.reload();
    } catch {
      await this.messages.alert(this.i18n.t('ec.deleteFail'));
    }
  }

  /** Batch Import: the folder icon. Reloads the list when files reached the PACS. */
  openBatchImport(ctx: Pick<ExamMenuContext, 'reload'>): void {
    if (!this.auth.hasRole(...IMPORT_ROLES)) return;
    const ref = this.dialog.open<BatchImportResult>(BatchImportDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop', autoFocus: 'first-tabbable' });
    ref.closed.subscribe((imported) => { if (imported && imported > 0) ctx.reload(); });
  }

  private open<T>(component: new (...a: never[]) => T, exam: StudySummary, ctx: ExamMenuContext, reloadOn: boolean): void {
    const data: ExamDialogData = { exam, serverUrl: this.bridge.info()?.serverUrl };
    const ref = this.dialog.open<boolean | void>(component as never, { data, hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop', autoFocus: 'first-tabbable' });
    ref.closed.subscribe((r) => { if (reloadOn && r) ctx.reload(); });
  }

  /**
   * The right-click menu, in the same order as the reference client. Entries carry a stable `id` (the toolbar runs
   * them by id, never by their translated label); the label is looked up in the current language.
   */
  menuFor(exam: StudySummary, ctx: ExamMenuContext): MenuItem[] {
    const t = this.i18n.t;
    const can = (...roles: string[]) => this.auth.hasRole(...roles);
    const none = (hint: TranslationKey): Partial<MenuItem> => ({ disabled: true, hint: t(hint) });
    const canRead = can(...READ_ROLES);
    const sel = ctx.selection.length ? ctx.selection : [exam];
    const adminOnly = t('cm.hintAdminTech');
    const fixHint = can(...FIX_ROLES) ? undefined : adminOnly;
    const readers = ['ADMIN', 'RADIOLOGIST', 'TECHNICIAN'];
    return [
      { id: 'open', label: t('cm.open'), disabled: !canRead, run: () => void this.openExam(sel, 'normal', ctx) },
      { id: 'compare', label: t('cm.openCompare'), disabled: !canRead, run: () => void this.openExam(sel, 'compare', ctx) },
      { id: 'key-image', label: t('cm.openKey'), disabled: !canRead, run: () => void this.openExam(sel, 'key-image', ctx) },
      { id: 'new-old', label: t('cm.openNewOld'), disabled: !canRead, run: () => void this.openExam(sel, 'new-old', ctx) },
      SEP,
      {
        id: 'direct-reading',
        label: t('cm.directReading'),
        disabled: !can(...SIGN_ROLES),
        hint: can(...SIGN_ROLES) ? undefined : t('cm.hintRadiologist'),
        children: [
          { label: t('cm.openEditor'), run: () => ctx.focusReport() },
          SEP,
          ...this.templateItems(ctx),
        ],
      },
      SEP,
      { id: 'report', label: t('cm.report'), run: () => ctx.focusReport() },
      { id: 'pdf', label: t('cm.reportPrint'), run: () => void this.savePdf(exam), hint: t('cm.hintPdf') },
      { id: 'urgent', label: t('cm.urgent'), disabled: !can(...readers), checked: exam.priority === 'URGENT', run: () => void this.setPriority(exam, 'URGENT', ctx) },
      { id: 'routine', label: t('cm.normal'), disabled: !can(...readers), checked: exam.priority === 'ROUTINE', run: () => void this.setPriority(exam, 'ROUTINE', ctx) },
      SEP,
      { label: t('cm.verify'), ...none('cm.hintWorkflow') },
      { label: t('cm.unread'), ...none('cm.hintWorkflow') },
      { label: t('cm.dictated'), ...none('cm.hintWorkflow') },
      { label: t('cm.transcribed'), ...none('cm.hintWorkflow') },
      { id: 'confirmed', label: t('cm.confirmed'), disabled: !can(...SIGN_ROLES), checked: exam.status === 'REPORTED', run: () => void this.confirmReport(exam, ctx) },
      { label: t('cm.reference'), ...none('cm.hintWorkflow') },
      SEP,
      { id: 'folder', label: t('cm.sendFolder'), disabled: !can(...readers), run: () => void this.sendToFolder(exam, true) },
      { id: 'scp', label: t('cm.sendScp'), disabled: !can(...SEND_ROLES), run: () => this.open(SendScpDialogComponent, exam, ctx, false) },
      SEP,
      { label: t('cm.resend'), ...none('cm.hintResend') },
      SEP,
      { id: 'modify', label: t('cm.modify'), disabled: !can(...FIX_ROLES), hint: fixHint, run: () => this.open(ModifyExamDialogComponent, exam, ctx, true) },
      { id: 'refer', label: t('cm.refer'), disabled: !can(...SEND_ROLES), run: () => this.open(ReferDialogComponent, exam, ctx, false) },
      { id: 'matching', label: t('cm.matching'), disabled: !can(...FIX_ROLES), hint: fixHint, run: () => this.open(MatchingExamDialogComponent, exam, ctx, true) },
      SEP,
      { id: 'merge-patient', label: t('cm.mergePatient'), disabled: !can(...FIX_ROLES), hint: fixHint, run: () => this.open(MergePatientDialogComponent, exam, ctx, true) },
      { id: 'merge', label: t('cm.mergeExam'), disabled: !can(...FIX_ROLES), hint: fixHint, run: () => this.open(MergeExamDialogComponent, exam, ctx, true) },
      { label: t('cm.mergeSeries'), ...none('cm.hintUnsupported') },
      { id: 'split', label: t('cm.splitExam'), disabled: !can(...FIX_ROLES), hint: fixHint, run: () => this.open(SplitExamDialogComponent, exam, ctx, true) },
      { label: t('cm.splitSeries'), ...none('cm.hintUnsupported') },
      // Administration: not offered at all to anyone else.
      ...(can('ADMIN') ? [SEP, { id: 'delete', label: t('cm.delete'), run: () => void this.softDelete(exam, ctx) }] : []),
    ];
  }

  private templateItems(ctx: ExamMenuContext): MenuItem[] {
    const list = ctx.templates();
    if (!list.length) return [{ label: this.i18n.t('cm.noTemplates'), disabled: true }];
    return list.slice(0, 20).map((tpl) => ({ label: tpl.name, run: () => ctx.applyTemplate(tpl.body) }));
  }
}

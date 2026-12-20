import { Injectable, inject } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import type { StudyPriority, StudySummary } from '@mri/core/models/study.model';
import { StudyService } from '@mri/core/services/study.service';
import { ReportService } from '@mri/core/services/report.service';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { MessageService } from '../ui/messages.service';
import { MenuItem, SEP } from '../ui/menu.model';
import {
  ExamDialogData, MatchingExamDialogComponent, MergeExamDialogComponent, MergePatientDialogComponent,
  ModifyExamDialogComponent, ReferDialogComponent, SendScpDialogComponent, SplitExamDialogComponent,
} from './exam-dialogs.component';
import { displayName } from './exam.model';
import type { ViewerMode } from '@desktop/desktop-api';

const READ_ROLES = ['ADMIN', 'RADIOLOGIST', 'TECHNICIAN', 'CLINICIAN'];
const SEND_ROLES = ['ADMIN', 'TECHNICIAN', 'RADIOLOGIST'];
const FIX_ROLES = ['ADMIN', 'TECHNICIAN'];
const SIGN_ROLES = ['ADMIN', 'RADIOLOGIST'];

/** Callbacks the worklist gives the commands so they can refresh or drive its panels. */
export interface ExamMenuContext {
  selection: StudySummary[];
  reload: () => void;
  focusReport: () => void;
  /** Report templates, already loaded by the worklist. */
  templates: () => { name: string; body: string }[];
  applyTemplate: (body: string) => void;
  rememberOpened: (ids: string[]) => void;
}

/** Everything the worklist can do to an exam; shared by the right-click menu, toolbar and shortcuts. */
@Injectable({ providedIn: 'root' })
export class ExamCommands {
  private readonly studies = inject(StudyService);
  private readonly reports = inject(ReportService);
  private readonly bridge = inject(DesktopBridge);
  private readonly auth = inject(PpAuthService);
  private readonly messages = inject(MessageService);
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
      await this.messages.alert('The priority could not be changed.');
    }
  }

  async confirmReport(exam: StudySummary, ctx: ExamMenuContext): Promise<void> {
    const ok = await this.messages.confirm(
      `Confirm and sign the report for ${displayName(exam)}?\nA signed report can only be amended with an addendum.`,
      'Confirm report', 'Confirm');
    if (!ok) return;
    try {
      await firstValueFrom(this.reports.signReport(exam.id));
      ctx.reload();
    } catch {
      await this.messages.alert('The report could not be confirmed. Save a draft first, and check you have the radiologist role.');
    }
  }

  async savePdf(exam: StudySummary): Promise<void> {
    try {
      const blob = await firstValueFrom(this.studies.downloadReportPdf(exam.id, true));
      await this.bridge.saveFile(`report-${exam.patientId ?? exam.id}.pdf`, blob, [{ name: 'PDF', extensions: ['pdf'] }]);
    } catch {
      await this.messages.alert('There is no signed report to print for this exam yet.');
    }
  }

  async sendToFolder(exam: StudySummary, conference: boolean): Promise<void> {
    if (!this.bridge.isDesktop) { await this.messages.alert('Saving to a local folder needs the desktop app.'); return; }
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
      if (saved) await this.messages.alert('The exam was saved.');
    } catch {
      await this.messages.alert('The exam could not be saved. You may not have permission to download images.');
    }
  }

  async softDelete(exam: StudySummary, ctx: ExamMenuContext): Promise<void> {
    const ok = await this.messages.confirm(
      `Delete the exam of ${displayName(exam)} (${exam.description ?? ''})?\nIt moves to the recycle bin and an administrator can restore it.`,
      'Delete Exam', 'Delete', true);
    if (!ok) return;
    try {
      await firstValueFrom(this.studies.softDelete(exam.id));
      ctx.reload();
    } catch {
      await this.messages.alert('The exam could not be deleted.');
    }
  }

  private open<T>(component: new (...a: never[]) => T, exam: StudySummary, ctx: ExamMenuContext, reloadOn: boolean): void {
    const data: ExamDialogData = { exam, serverUrl: this.bridge.info()?.serverUrl };
    const ref = this.dialog.open<boolean | void>(component as never, { data, hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop', autoFocus: 'first-tabbable' });
    ref.closed.subscribe((r) => { if (reloadOn && r) ctx.reload(); });
  }

  /** The right-click menu, in the same order and wording as the reference client. */
  menuFor(exam: StudySummary, ctx: ExamMenuContext): MenuItem[] {
    const can = (...roles: string[]) => this.auth.hasRole(...roles);
    const none = (hint: string): Partial<MenuItem> => ({ disabled: true, hint });
    const canRead = can(...READ_ROLES);
    const sel = ctx.selection.length ? ctx.selection : [exam];
    const adminOnly = 'Needs the administrator or technician role.';
    const workflow = 'Set automatically by the reporting workflow.';
    return [
      { label: 'Open Exam', disabled: !canRead, run: () => void this.openExam(sel, 'normal', ctx) },
      { label: 'Open Exam ( Compare Exams )', disabled: !canRead, run: () => void this.openExam(sel, 'compare', ctx) },
      { label: 'Open Exam ( KeyImage )', disabled: !canRead, run: () => void this.openExam(sel, 'key-image', ctx) },
      { label: 'Open Exam ( New-Old )', disabled: !canRead, run: () => void this.openExam(sel, 'new-old', ctx) },
      SEP,
      {
        label: 'Direct Reading',
        disabled: !can(...SIGN_ROLES),
        hint: can(...SIGN_ROLES) ? undefined : 'Needs the radiologist role.',
        children: [
          { label: 'Open report editor', run: () => ctx.focusReport() },
          SEP,
          ...this.templateItems(ctx),
        ],
      },
      SEP,
      { label: 'Report...', run: () => ctx.focusReport() },
      { label: 'Report Print', run: () => void this.savePdf(exam), hint: 'Saves the signed report as a PDF to print' },
      { label: 'Urgent Reading', disabled: !can('ADMIN', 'RADIOLOGIST', 'TECHNICIAN'), checked: exam.priority === 'URGENT', run: () => void this.setPriority(exam, 'URGENT', ctx) },
      { label: 'Normal Reading', disabled: !can('ADMIN', 'RADIOLOGIST', 'TECHNICIAN'), checked: exam.priority === 'ROUTINE', run: () => void this.setPriority(exam, 'ROUTINE', ctx) },
      SEP,
      { label: 'Verify', ...none(workflow) },
      { label: 'Unread', ...none(workflow) },
      { label: 'Dictated', ...none(workflow) },
      { label: 'Transcribed', ...none(workflow) },
      { label: 'Confirmed', disabled: !can(...SIGN_ROLES), checked: exam.status === 'REPORTED', run: () => void this.confirmReport(exam, ctx) },
      { label: 'Reference', ...none(workflow) },
      SEP,
      { label: 'Send To Local/Conference Folder...', disabled: !can('ADMIN', 'RADIOLOGIST', 'TECHNICIAN'), run: () => void this.sendToFolder(exam, true) },
      { label: 'Send To DICOM Storage SCP...', disabled: !can(...SEND_ROLES), run: () => this.open(SendScpDialogComponent, exam, ctx, false) },
      SEP,
      { label: 'Resend To Report', ...none('Signed reports reach the HIS automatically.') },
      SEP,
      { label: 'Modify Exam...', disabled: !can(...FIX_ROLES), hint: can(...FIX_ROLES) ? undefined : adminOnly, run: () => this.open(ModifyExamDialogComponent, exam, ctx, true) },
      { label: 'Refer To...', disabled: !can(...SEND_ROLES), run: () => this.open(ReferDialogComponent, exam, ctx, false) },
      { label: 'Matching Exam...', disabled: !can(...FIX_ROLES), hint: can(...FIX_ROLES) ? undefined : adminOnly, run: () => this.open(MatchingExamDialogComponent, exam, ctx, true) },
      SEP,
      { label: 'Merge Patient...', disabled: !can(...FIX_ROLES), hint: can(...FIX_ROLES) ? undefined : adminOnly, run: () => this.open(MergePatientDialogComponent, exam, ctx, true) },
      { label: 'Merge Exam...', disabled: !can(...FIX_ROLES), hint: can(...FIX_ROLES) ? undefined : adminOnly, run: () => this.open(MergeExamDialogComponent, exam, ctx, true) },
      { label: 'Merge To One Series...', ...none('Not supported by the PACS server.') },
      { label: 'Split Exam...', disabled: !can(...FIX_ROLES), hint: can(...FIX_ROLES) ? undefined : adminOnly, run: () => this.open(SplitExamDialogComponent, exam, ctx, true) },
      { label: 'Split Series...', ...none('Not supported by the PACS server.') },
      SEP,
      { label: 'Delete Exam', disabled: !can('ADMIN'), hint: can('ADMIN') ? undefined : 'Needs the administrator role.', run: () => void this.softDelete(exam, ctx) },
    ];
  }

  private templateItems(ctx: ExamMenuContext): MenuItem[] {
    const list = ctx.templates();
    if (!list.length) return [{ label: 'No report templates', disabled: true }];
    return list.slice(0, 20).map((t) => ({ label: t.name, run: () => ctx.applyTemplate(t.body) }));
  }
}

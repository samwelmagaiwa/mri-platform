import { Routes } from '@angular/router';
import { authGuard, roleGuard } from './core/auth/auth.guard';
import { SLICER_ROLES } from './core/services/dicomweb-token.service';

/** Shorthand: roles that can open/work on a study record. */
const STUDY_ROLES = ['ADMIN', 'RADIOLOGIST', 'TECHNICIAN', 'CLINICIAN'] as const;

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () =>
      import('./features/login/login.component').then((m) => m.LoginComponent),
  },
  {
    // Public: the clinician opens this from the emailed link (no login; the token is the authorisation)
    path: 'critical-result/acknowledge',
    loadComponent: () =>
      import('./features/critical-results/acknowledge-critical.component').then((m) => m.AcknowledgeCriticalComponent),
  },
  {
    // Public: opened by scanning the QR code on a printed report (no login)
    path: 'verify/report/:reportId',
    loadComponent: () =>
      import('./features/verify-report/verify-report.component').then((m) => m.VerifyReportComponent),
  },
  {
    // A study share link. Signing in is required (the guard keeps the link through the sign-in page); the page then
    // looks up which study the token is for and opens it.
    path: 'share/:token',
    loadComponent: () =>
      import('./features/share-links/share-link-open.component').then((m) => m.ShareLinkOpenComponent),
    canActivate: [authGuard],
  },
  {
    path: 'change-password',
    loadComponent: () =>
      import('./features/change-password/change-password.component').then(
        (m) => m.ChangePasswordComponent,
      ),
    canActivate: [authGuard],
  },
  {
    path: '',
    loadComponent: () =>
      import('./shared/components/shell/shell.component').then((m) => m.ShellComponent),
    canActivate: [authGuard],
    children: [
      {
        path: 'dashboard',
        loadComponent: () =>
          import('./features/dashboard/dashboard.component').then((m) => m.DashboardComponent),
        canActivate: [roleGuard('ADMIN')],
      },
      {
        path: 'monitoring',
        loadComponent: () =>
          import('./features/monitoring/monitoring.component').then((m) => m.MonitoringComponent),
        canActivate: [roleGuard('ADMIN')],
      },
      // ── Worklist: all authenticated users ──────────────────────────────────
      {
        path: 'worklist',
        loadComponent: () =>
          import('./features/worklist/worklist.component').then((m) => m.WorklistComponent),
      },
      // ── Study-level pages ──────────────────────────────────────────────────
      {
        path: 'study/:studyId',
        loadComponent: () =>
          import('./features/study-details/study-details.component').then((m) => m.StudyDetailsComponent),
        canActivate: [roleGuard(...STUDY_ROLES)],
      },
      {
        path: 'study/:studyId/tags',
        loadComponent: () =>
          import('./features/dicom-tags/dicom-tags.component').then((m) => m.DicomTagsComponent),
        canActivate: [roleGuard(...STUDY_ROLES)],
      },
      {
        path: 'viewer/:studyId',
        loadComponent: () =>
          import('./features/viewer/viewer.component').then((m) => m.ViewerComponent),
        canActivate: [roleGuard(...STUDY_ROLES)],
      },
      {
        path: 'report/:studyId',
        loadComponent: () =>
          import('./features/report-editor/report-editor.component').then(
            (m) => m.ReportEditorComponent,
          ),
        canActivate: [roleGuard('ADMIN', 'RADIOLOGIST')],
      },
      {
        path: 'ai-findings/:studyId',
        loadComponent: () =>
          import('./features/ai-findings/ai-findings.component').then((m) => m.AiFindingsComponent),
        canActivate: [roleGuard('ADMIN', 'RADIOLOGIST', 'ML_ENGINEER', 'CLINICIAN')],
      },
      // ── Clinician portal ─────────────────────────────────────────────────
      {
        path: 'clinician-portal',
        loadComponent: () =>
          import('./features/clinician-portal/clinician-portal.component').then((m) => m.ClinicianPortalComponent),
        canActivate: [roleGuard('CLINICIAN', 'ADMIN')],
      },
      // ── Peer review (double-read) ─────────────────────────────────────────
      {
        path: 'peer-reviews',
        loadComponent: () =>
          import('./features/peer-review/peer-review.component').then((m) => m.PeerReviewComponent),
        canActivate: [roleGuard('RADIOLOGIST', 'RADIOLOGY_HOD', 'ADMIN')],
      },
      // ── Clinical workflow ─────────────────────────────────────────────────
      {
        path: 'critical-results',
        loadComponent: () =>
          import('./features/critical-results/critical-results.component').then((m) => m.CriticalResultsComponent),
        canActivate: [roleGuard('ADMIN', 'RADIOLOGIST')],
      },
      {
        path: 'scanner-worklist',
        loadComponent: () =>
          import('./features/scanner-worklist/scanner-worklist.component').then((m) => m.ScannerWorklistComponent),
        canActivate: [roleGuard('ADMIN', 'TECHNICIAN', 'RADIOLOGIST')],
      },
      {
        path: 'intake',
        loadComponent: () =>
          import('./features/intake/intake.component').then((m) => m.IntakeComponent),
        canActivate: [roleGuard('ADMIN', 'TECHNICIAN')],
      },
      {
        path: 'fhir-orders',
        loadComponent: () =>
          import('./features/fhir-orders/fhir-orders.component').then((m) => m.FhirOrdersComponent),
        canActivate: [roleGuard('ADMIN', 'RADIOLOGIST', 'TECHNICIAN')],
      },
      {
        path: 'report-templates',
        loadComponent: () =>
          import('./features/report-templates/report-templates.component').then((m) => m.ReportTemplatesComponent),
        canActivate: [roleGuard('ADMIN', 'RADIOLOGIST')],
      },
      {
        path: 'upload',
        loadComponent: () =>
          import('./features/upload/upload.component').then((m) => m.UploadComponent),
        canActivate: [roleGuard('ADMIN', 'TECHNICIAN')],
      },
      // ── AI & Research ─────────────────────────────────────────────────────
      {
        path: 'models',
        loadComponent: () =>
          import('./features/models/model-versions.component').then(
            (m) => m.ModelVersionsComponent,
          ),
        canActivate: [roleGuard('ADMIN', 'ML_ENGINEER', 'RADIOLOGIST')],
      },
      {
        path: 'ai-analytics',
        loadComponent: () =>
          import('./features/ai-analytics/ai-analytics.component').then((m) => m.AiAnalyticsComponent),
        canActivate: [roleGuard('ADMIN', 'ML_ENGINEER')],
      },
      {
        path: 'research-exports',
        loadComponent: () =>
          import('./features/research-export/research-export.component').then((m) => m.ResearchExportComponent),
        canActivate: [roleGuard('ADMIN', 'ML_ENGINEER', 'RADIOLOGIST')],
      },
      {
        path: 'slicer-access',
        loadComponent: () =>
          import('./features/slicer-access/slicer-access.component').then(
            (m) => m.SlicerAccessComponent,
          ),
        canActivate: [roleGuard(...SLICER_ROLES)],
      },
      // ── Administration ────────────────────────────────────────────────────
      {
        path: 'admin',
        loadComponent: () =>
          import('./features/admin/admin.component').then((m) => m.AdminComponent),
        canActivate: [roleGuard('ADMIN')],
      },
      {
        path: 'departments',
        loadComponent: () =>
          import('./features/departments/departments.component').then((m) => m.DepartmentsComponent),
        canActivate: [roleGuard('ADMIN')],
      },
      {
        path: 'dicom-nodes',
        loadComponent: () =>
          import('./features/dicom-nodes/dicom-nodes.component').then((m) => m.DicomNodesComponent),
        canActivate: [roleGuard('ADMIN')],
      },
      {
        path: 'audit',
        loadComponent: () =>
          import('./features/audit/audit.component').then((m) => m.AuditComponent),
        canActivate: [roleGuard('ADMIN')],
      },
      {
        path: 'system-settings',
        loadComponent: () =>
          import('./features/system-settings/system-settings.component').then((m) => m.SystemSettingsComponent),
        canActivate: [roleGuard('ADMIN')],
      },
      // ── Personal ──────────────────────────────────────────────────────────
      {
        path: 'notifications',
        loadComponent: () =>
          import('./features/notification-prefs/notification-prefs.component').then((m) => m.NotificationPrefsComponent),
      },
      { path: '', redirectTo: 'worklist', pathMatch: 'full' },
    ],
  },
  {
    path: 'unauthorized',
    loadComponent: () =>
      import('./features/unauthorized/unauthorized.component').then((m) => m.UnauthorizedComponent),
  },
  { path: '**', redirectTo: '/worklist' },
];

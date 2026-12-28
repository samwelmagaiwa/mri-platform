import { Routes } from '@angular/router';
import { authGuard, roleGuard } from './core/auth/auth.guard';
import { Feature, rolesFor } from './core/auth/feature-access';

/** A page is open to exactly the roles the access table gives its feature. */
const featureGuard = (feature: Feature) => roleGuard(...rolesFor(feature));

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
        canActivate: [featureGuard('statistics_dashboard')],
      },
      {
        path: 'monitoring',
        loadComponent: () =>
          import('./features/monitoring/monitoring.component').then((m) => m.MonitoringComponent),
        canActivate: [featureGuard('platform_monitoring')],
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
        canActivate: [featureGuard('study_viewer')],
      },
      {
        path: 'study/:studyId/tags',
        loadComponent: () =>
          import('./features/dicom-tags/dicom-tags.component').then((m) => m.DicomTagsComponent),
        canActivate: [featureGuard('study_viewer')],
      },
      {
        path: 'viewer/:studyId',
        loadComponent: () =>
          import('./features/viewer/viewer.component').then((m) => m.ViewerComponent),
        canActivate: [featureGuard('study_viewer')],
      },
      {
        path: 'report/:studyId',
        loadComponent: () =>
          import('./features/report-editor/report-editor.component').then(
            (m) => m.ReportEditorComponent,
          ),
        canActivate: [featureGuard('report_editor')],
      },
      {
        path: 'ai-findings/:studyId',
        loadComponent: () =>
          import('./features/ai-findings/ai-findings.component').then((m) => m.AiFindingsComponent),
        canActivate: [featureGuard('ai_findings')],
      },
      // ── Clinician portal ─────────────────────────────────────────────────
      {
        path: 'clinician-portal',
        loadComponent: () =>
          import('./features/clinician-portal/clinician-portal.component').then((m) => m.ClinicianPortalComponent),
        canActivate: [featureGuard('clinician_portal')],
      },
      // ── Peer review (double-read) ─────────────────────────────────────────
      {
        path: 'peer-reviews',
        loadComponent: () =>
          import('./features/peer-review/peer-review.component').then((m) => m.PeerReviewComponent),
        canActivate: [featureGuard('peer_review')],
      },
      // ── Clinical workflow ─────────────────────────────────────────────────
      {
        path: 'critical-results',
        loadComponent: () =>
          import('./features/critical-results/critical-results.component').then((m) => m.CriticalResultsComponent),
        canActivate: [featureGuard('critical_results')],
      },
      {
        path: 'scanner-worklist',
        loadComponent: () =>
          import('./features/scanner-worklist/scanner-worklist.component').then((m) => m.ScannerWorklistComponent),
        canActivate: [featureGuard('scanner_worklist')],
      },
      {
        path: 'intake',
        loadComponent: () =>
          import('./features/intake/intake.component').then((m) => m.IntakeComponent),
        canActivate: [featureGuard('intake')],
      },
      {
        path: 'fhir-orders',
        loadComponent: () =>
          import('./features/fhir-orders/fhir-orders.component').then((m) => m.FhirOrdersComponent),
        canActivate: [featureGuard('fhir_orders')],
      },
      {
        path: 'report-templates',
        loadComponent: () =>
          import('./features/report-templates/report-templates.component').then((m) => m.ReportTemplatesComponent),
        canActivate: [featureGuard('report_templates')],
      },
      {
        path: 'upload',
        loadComponent: () =>
          import('./features/upload/upload.component').then((m) => m.UploadComponent),
        canActivate: [featureGuard('upload_studies')],
      },
      // ── AI & Research ─────────────────────────────────────────────────────
      {
        path: 'models',
        loadComponent: () =>
          import('./features/models/model-versions.component').then(
            (m) => m.ModelVersionsComponent,
          ),
        canActivate: [featureGuard('ai_models')],
      },
      {
        path: 'ai-analytics',
        loadComponent: () =>
          import('./features/ai-analytics/ai-analytics.component').then((m) => m.AiAnalyticsComponent),
        canActivate: [featureGuard('ai_analytics')],
      },
      {
        path: 'research-exports',
        loadComponent: () =>
          import('./features/research-export/research-export.component').then((m) => m.ResearchExportComponent),
        canActivate: [featureGuard('research_export')],
      },
      {
        path: 'slicer-access',
        loadComponent: () =>
          import('./features/slicer-access/slicer-access.component').then(
            (m) => m.SlicerAccessComponent,
          ),
        canActivate: [featureGuard('slicer_access')],
      },
      // ── Administration ────────────────────────────────────────────────────
      {
        path: 'admin',
        loadComponent: () =>
          import('./features/admin/admin.component').then((m) => m.AdminComponent),
        canActivate: [featureGuard('user_management')],
      },
      {
        path: 'departments',
        loadComponent: () =>
          import('./features/departments/departments.component').then((m) => m.DepartmentsComponent),
        canActivate: [featureGuard('departments')],
      },
      {
        path: 'dicom-nodes',
        loadComponent: () =>
          import('./features/dicom-nodes/dicom-nodes.component').then((m) => m.DicomNodesComponent),
        canActivate: [featureGuard('dicom_nodes')],
      },
      {
        path: 'audit',
        loadComponent: () =>
          import('./features/audit/audit.component').then((m) => m.AuditComponent),
        canActivate: [featureGuard('audit_log')],
      },
      {
        path: 'system-settings',
        loadComponent: () =>
          import('./features/system-settings/system-settings.component').then((m) => m.SystemSettingsComponent),
        canActivate: [featureGuard('system_settings')],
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

import { Routes } from '@angular/router';
import { authGuard, roleGuard } from './core/auth/auth.guard';
import { SLICER_ROLES } from './core/services/dicomweb-token.service';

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
      {
        path: 'worklist',
        loadComponent: () =>
          import('./features/worklist/worklist.component').then((m) => m.WorklistComponent),
      },
      {
        path: 'report/:studyId',
        loadComponent: () =>
          import('./features/report-editor/report-editor.component').then(
            (m) => m.ReportEditorComponent,
          ),
      },
      {
        path: 'study/:studyId',
        loadComponent: () =>
          import('./features/study-details/study-details.component').then((m) => m.StudyDetailsComponent),
      },
      {
        path: 'ai-findings/:studyId',
        loadComponent: () =>
          import('./features/ai-findings/ai-findings.component').then((m) => m.AiFindingsComponent),
      },
      {
        path: 'viewer/:studyId',
        loadComponent: () =>
          import('./features/viewer/viewer.component').then((m) => m.ViewerComponent),
      },
      {
        path: 'admin',
        loadComponent: () =>
          import('./features/admin/admin.component').then((m) => m.AdminComponent),
      },
      {
        path: 'scanner-worklist',
        loadComponent: () =>
          import('./features/scanner-worklist/scanner-worklist.component').then((m) => m.ScannerWorklistComponent),
      },
      {
        path: 'critical-results',
        loadComponent: () =>
          import('./features/critical-results/critical-results.component').then((m) => m.CriticalResultsComponent),
      },
      {
        path: 'dicom-nodes',
        loadComponent: () =>
          import('./features/dicom-nodes/dicom-nodes.component').then((m) => m.DicomNodesComponent),
      },
      {
        path: 'audit',
        loadComponent: () =>
          import('./features/audit/audit.component').then((m) => m.AuditComponent),
      },
      {
        path: 'models',
        loadComponent: () =>
          import('./features/models/model-versions.component').then(
            (m) => m.ModelVersionsComponent,
          ),
      },
      {
        path: 'upload',
        loadComponent: () =>
          import('./features/upload/upload.component').then((m) => m.UploadComponent),
      },
      {
        path: 'study/:studyId/tags',
        loadComponent: () =>
          import('./features/dicom-tags/dicom-tags.component').then((m) => m.DicomTagsComponent),
      },
      {
        path: 'slicer-access',
        loadComponent: () =>
          import('./features/slicer-access/slicer-access.component').then(
            (m) => m.SlicerAccessComponent,
          ),
        canActivate: [roleGuard(...SLICER_ROLES)],
      },
      {
        path: 'report-templates',
        loadComponent: () =>
          import('./features/report-templates/report-templates.component').then((m) => m.ReportTemplatesComponent),
      },
      {
        path: 'departments',
        loadComponent: () =>
          import('./features/departments/departments.component').then((m) => m.DepartmentsComponent),
        canActivate: [roleGuard('ADMIN')],
      },
      {
        path: 'fhir-orders',
        loadComponent: () =>
          import('./features/fhir-orders/fhir-orders.component').then((m) => m.FhirOrdersComponent),
      },
      {
        path: 'research-exports',
        loadComponent: () =>
          import('./features/research-export/research-export.component').then((m) => m.ResearchExportComponent),
      },
      {
        path: 'ai-analytics',
        loadComponent: () =>
          import('./features/ai-analytics/ai-analytics.component').then((m) => m.AiAnalyticsComponent),
      },
      {
        path: 'notifications',
        loadComponent: () =>
          import('./features/notification-prefs/notification-prefs.component').then((m) => m.NotificationPrefsComponent),
      },
      { path: '', redirectTo: 'worklist', pathMatch: 'full' },
    ],
  },
  { path: '**', redirectTo: '/worklist' },
];

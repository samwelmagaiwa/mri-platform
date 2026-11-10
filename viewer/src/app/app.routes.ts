import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () =>
      import('./features/login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: '',
    loadComponent: () =>
      import('./shared/components/shell/shell.component').then((m) => m.ShellComponent),
    canActivate: [authGuard],
    children: [
      {
        path: 'worklist',
        loadComponent: () =>
          import('./features/worklist/worklist.component').then((m) => m.WorklistComponent),
      },
      {
        path: 'report/:studyId',
        loadComponent: () =>
          import('./features/report-editor/report-editor.component').then(
            (m) => m.ReportEditorComponent
          ),
      },
      {
        path: 'admin',
        loadComponent: () =>
          import('./features/admin/admin.component').then((m) => m.AdminComponent),
      },
      { path: '', redirectTo: 'worklist', pathMatch: 'full' },
    ],
  },
  { path: '**', redirectTo: '/worklist' },
];

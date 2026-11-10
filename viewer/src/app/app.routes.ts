import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () =>
      import('./features/login/login.component').then(m => m.LoginComponent),
  },
  {
    path: 'worklist',
    loadComponent: () =>
      import('./features/worklist/worklist.component').then(m => m.WorklistComponent),
    // canActivate: [AuthGuard]  — added in Phase 1 (T1-07)
  },
  {
    path: '',
    redirectTo: 'login',
    pathMatch: 'full',
  },
  {
    path: '**',
    redirectTo: 'login',
  },
];

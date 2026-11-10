import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () =>
      import('./features/login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: 'worklist',
    loadComponent: () =>
      import('./features/worklist/worklist.component').then((m) => m.WorklistComponent),
    canActivate: [authGuard],
  },
  { path: '', redirectTo: 'worklist', pathMatch: 'full' },
  { path: '**', redirectTo: 'worklist' },
];

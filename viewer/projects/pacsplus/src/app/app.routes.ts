import { Routes } from '@angular/router';
import { ppAuthGuard, ppSignedInGuard } from './core/auth/pp-auth.guard';

export const routes: Routes = [
  { path: 'login', loadComponent: () => import('./login/login.component').then((m) => m.LoginComponent) },
  { path: 'change-password', canActivate: [ppSignedInGuard], loadComponent: () => import('./login/change-password.component').then((m) => m.ChangePasswordComponent) },
  { path: 'worklist', canActivate: [ppAuthGuard], loadComponent: () => import('./worklist/worklist.component').then((m) => m.WorklistComponent) },
  { path: 'viewer', canActivate: [ppAuthGuard], loadComponent: () => import('./viewer/viewer.component').then((m) => m.ViewerComponent) },
  { path: '', pathMatch: 'full', redirectTo: 'worklist' },
  { path: '**', redirectTo: 'worklist' },
];

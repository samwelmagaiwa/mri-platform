import { Routes } from '@angular/router';
import { ppAuthGuard } from './core/auth/pp-auth.guard';

export const routes: Routes = [
  { path: 'login', loadComponent: () => import('./login/login.component').then((m) => m.LoginComponent) },
  { path: 'worklist', canActivate: [ppAuthGuard], loadComponent: () => import('./worklist/worklist.component').then((m) => m.WorklistComponent) },
  { path: 'viewer', canActivate: [ppAuthGuard], loadComponent: () => import('./viewer/viewer.component').then((m) => m.ViewerComponent) },
  { path: '', pathMatch: 'full', redirectTo: 'worklist' },
  { path: '**', redirectTo: 'worklist' },
];

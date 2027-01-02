import { CanDeactivateFn, Routes } from '@angular/router';
import { ppAuthGuard, ppSignedInGuard } from './core/auth/pp-auth.guard';
import type { ViewerComponent } from './viewer/viewer.component';

/** Leaving the viewer offers to save first. A forced sign-out is a lock: it never waits on a question. */
export const leaveViewerGuard: CanDeactivateFn<ViewerComponent> = (viewer, _route, _state, next) =>
  /^\/(login|change-password)/.test(next.url) || viewer.mayLeave();

export const routes: Routes = [
  { path: 'login', loadComponent: () => import('./login/login.component').then((m) => m.LoginComponent) },
  { path: 'change-password', canActivate: [ppSignedInGuard], loadComponent: () => import('./login/change-password.component').then((m) => m.ChangePasswordComponent) },
  { path: 'worklist', canActivate: [ppAuthGuard], loadComponent: () => import('./worklist/worklist.component').then((m) => m.WorklistComponent) },
  { path: 'viewer', canActivate: [ppAuthGuard], canDeactivate: [leaveViewerGuard], loadComponent: () => import('./viewer/viewer.component').then((m) => m.ViewerComponent) },
  { path: '', pathMatch: 'full', redirectTo: 'worklist' },
  { path: '**', redirectTo: 'worklist' },
];

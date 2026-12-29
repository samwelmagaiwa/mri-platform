import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { AuthService } from './auth.service';
import { safeReturnUrl } from './return-url';

export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (auth.isLoggedIn()) {
    return true;
  }
  // Remember where the user was heading (e.g. an emailed or shared link) so signing in lands them there.
  const returnUrl = safeReturnUrl(state?.url);
  return router.createUrlTree(['/login'], returnUrl && returnUrl !== '/' ? { queryParams: { returnUrl } } : undefined);
};

/** A role guard says which roles it admits, so the menu and the access matrix can ask it. */
export type RoleGuard = CanActivateFn & { readonly roles: readonly string[] };

/** Allows the route when the user holds any of the given roles. */
export const roleGuard = (...requiredRoles: string[]): RoleGuard => {
  const guard: CanActivateFn = () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const user = auth.currentUser();

    if (!user) return router.createUrlTree(['/login']);
    if (requiredRoles.some(r => user.roles.includes(r))) return true;
    return router.createUrlTree(['/unauthorized']);
  };
  return Object.assign(guard, { roles: requiredRoles });
};

/** The roles the guard of the page at `path` admits; null when every signed-in user may open it. */
export function pageRoles(routes: Routes, path: string): readonly string[] | null {
  const page = routes.flatMap((route) => route.children ?? []).find((child) => `/${child.path}` === path);
  const guard = page?.canActivate?.find((g): g is RoleGuard => typeof g === 'function' && 'roles' in g);
  return guard?.roles ?? null;
}

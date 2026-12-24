import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { PpAuthService } from './pp-auth.service';

/** Signed in, and not still owing a password change. */
export const ppAuthGuard: CanActivateFn = () => {
  const auth = inject(PpAuthService);
  const router = inject(Router);
  if (!auth.isLoggedIn()) return router.createUrlTree(['/login']);
  return auth.user()?.mustChangePassword ? router.createUrlTree(['/change-password']) : true;
};

/** For the password screen itself: any signed-in user. */
export const ppSignedInGuard: CanActivateFn = () =>
  inject(PpAuthService).isLoggedIn() ? true : inject(Router).createUrlTree(['/login']);

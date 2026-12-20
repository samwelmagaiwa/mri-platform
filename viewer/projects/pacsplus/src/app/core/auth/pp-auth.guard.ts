import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { PpAuthService } from './pp-auth.service';

export const ppAuthGuard: CanActivateFn = () => {
  const auth = inject(PpAuthService);
  return auth.isLoggedIn() ? true : inject(Router).createUrlTree(['/login']);
};

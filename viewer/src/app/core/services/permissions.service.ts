import { Injectable, computed, inject } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { Feature, hasAccess } from '../auth/feature-access';

/** What the signed-in user may use, from the roles they hold. */
@Injectable({ providedIn: 'root' })
export class PermissionsService {
  private readonly auth = inject(AuthService);

  /** `canAccess()(feature)`: whether the current user's roles allow the feature (reactive). */
  readonly canAccess = computed(() => {
    const roles = this.auth.currentUser()?.roles;
    return (feature: Feature): boolean => hasAccess(roles, feature);
  });
}

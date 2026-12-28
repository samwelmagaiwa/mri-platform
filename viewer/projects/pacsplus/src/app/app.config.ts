import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideRouter, withHashLocation } from '@angular/router';
import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { routes } from './app.routes';
import { ppAuthInterceptor } from './core/auth/pp-auth.interceptor';
import { overlayStacking } from './core/overlay-stacking';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    overlayStacking,
    // Hash routing: the Electron protocol handler and every window deep-link (#/viewer?...) need no server rewrites.
    provideRouter(routes, withHashLocation()),
    provideHttpClient(withXhr(), withInterceptors([ppAuthInterceptor])),
  ],
};

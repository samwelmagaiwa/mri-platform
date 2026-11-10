import { Injectable } from '@angular/core';

const ACCESS_KEY = 'mri_access';
const REFRESH_KEY = 'mri_refresh';

/**
 * Stores tokens in sessionStorage (tab-scoped, cleared on tab close).
 * Never use localStorage — it persists indefinitely and is XSS-accessible.
 */
@Injectable({ providedIn: 'root' })
export class TokenService {
  private accessToken: string | null = null;

  storeTokens(access: string, refresh: string): void {
    this.accessToken = access;
    try {
      sessionStorage.setItem(REFRESH_KEY, refresh);
    } catch {
      // sessionStorage blocked (private mode) — tokens live only in memory
    }
  }

  getAccessToken(): string | null {
    return this.accessToken;
  }

  getRefreshToken(): string | null {
    try {
      return sessionStorage.getItem(REFRESH_KEY);
    } catch {
      return null;
    }
  }

  clearTokens(): void {
    this.accessToken = null;
    try {
      sessionStorage.removeItem(REFRESH_KEY);
    } catch {}
  }

  hasTokens(): boolean {
    return this.accessToken !== null;
  }
}

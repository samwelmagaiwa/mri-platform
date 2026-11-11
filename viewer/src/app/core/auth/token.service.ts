import { Injectable } from '@angular/core';

const ACCESS_KEY = 'mri_access';
const REFRESH_KEY = 'mri_refresh';
const USER_KEY = 'mri_user';

export interface StoredUser {
  username: string;
  roles: string[];
}

/**
 * Stores tokens and user session in sessionStorage so that
 * refreshing the page (F5) maintains the session across tab lifecycles.
 */
@Injectable({ providedIn: 'root' })
export class TokenService {
  storeTokens(access: string, refresh: string): void {
    try {
      sessionStorage.setItem(ACCESS_KEY, access);
      sessionStorage.setItem(REFRESH_KEY, refresh);
    } catch {
      // sessionStorage blocked (private mode)
    }
  }

  storeUser(user: StoredUser): void {
    try {
      sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    } catch {}
  }

  getStoredUser(): StoredUser | null {
    try {
      const data = sessionStorage.getItem(USER_KEY);
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  }

  getAccessToken(): string | null {
    try {
      return sessionStorage.getItem(ACCESS_KEY);
    } catch {
      return null;
    }
  }

  getRefreshToken(): string | null {
    try {
      return sessionStorage.getItem(REFRESH_KEY);
    } catch {
      return null;
    }
  }

  clearTokens(): void {
    try {
      sessionStorage.removeItem(ACCESS_KEY);
      sessionStorage.removeItem(REFRESH_KEY);
      sessionStorage.removeItem(USER_KEY);
    } catch {}
  }

  hasTokens(): boolean {
    return this.getAccessToken() !== null || this.getRefreshToken() !== null;
  }
}


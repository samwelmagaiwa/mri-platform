import { TestBed } from '@angular/core/testing';
import { TokenService, StoredUser } from './token.service';

describe('TokenService', () => {
  let svc: TokenService;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({});
    svc = TestBed.inject(TokenService);
  });

  afterEach(() => sessionStorage.clear());

  it('stores and retrieves access + refresh tokens', () => {
    svc.storeTokens('access-abc', 'refresh-xyz');
    expect(svc.getAccessToken()).toBe('access-abc');
    expect(svc.getRefreshToken()).toBe('refresh-xyz');
  });

  it('stores and retrieves a user', () => {
    const user: StoredUser = { username: 'rad1', roles: ['RADIOLOGIST'] };
    svc.storeUser(user);
    expect(svc.getStoredUser()).toEqual(user);
  });

  it('clearTokens removes all keys', () => {
    svc.storeTokens('a', 'r');
    svc.storeUser({ username: 'u', roles: [] });
    svc.clearTokens();
    expect(svc.getAccessToken()).toBeNull();
    expect(svc.getRefreshToken()).toBeNull();
    expect(svc.getStoredUser()).toBeNull();
  });

  it('hasTokens returns false when nothing is stored', () => {
    expect(svc.hasTokens()).toBeFalse();
  });

  it('hasTokens returns true when access token is present', () => {
    svc.storeTokens('a', 'r');
    expect(svc.hasTokens()).toBeTrue();
  });

  it('getStoredUser returns null when nothing stored', () => {
    expect(svc.getStoredUser()).toBeNull();
  });
});

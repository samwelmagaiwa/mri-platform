package mnh.mri.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.jsonwebtoken.Claims;
import java.time.Instant;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.dto.ChangePasswordRequest;
import mnh.mri.auth.dto.LoginRequest;
import mnh.mri.auth.dto.LoginResponse;
import mnh.mri.auth.dto.RefreshRequest;
import mnh.mri.auth.entity.RefreshToken;
import mnh.mri.auth.entity.Role;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.RefreshTokenRepository;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.security.JwtTokenProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

class AuthServiceTest {

  private static final String IP = "10.0.0.7";
  private static final String UA = "JUnit";

  private UserRepository users;
  private RefreshTokenRepository tokens;
  private PasswordEncoder encoder;
  private JwtTokenProvider jwt;
  private AuditService audit;
  private AuthService service;
  private User user;

  @BeforeEach
  void setUp() {
    users = mock(UserRepository.class);
    tokens = mock(RefreshTokenRepository.class);
    encoder = mock(PasswordEncoder.class);
    jwt = mock(JwtTokenProvider.class);
    audit = mock(AuditService.class);
    when(encoder.encode(anyString())).thenReturn("no-account-hash");
    service = new AuthService(users, tokens, encoder, jwt, audit, new PasswordPolicy(encoder));
    ReflectionTestUtils.setField(service, "accessExpiryMinutes", 30L);
    ReflectionTestUtils.setField(service, "refreshExpiryHours", 8L);

    user = new User();
    user.setId(UUID.randomUUID());
    user.setUsername("radiologist");
    user.setEmail("rad@mnh.example");
    user.setPasswordHash("hash");
    user.setRoles(Set.of(new Role("RADIOLOGIST")));
    when(jwt.generateAccessToken(any(), anyString(), any(), anyBoolean())).thenReturn("access-jwt");
    when(jwt.generateRefreshToken(any())).thenReturn("refresh-jwt");
  }

  private static void assertUnauthorized(Runnable call) {
    assertThatThrownBy(call::run).isInstanceOf(ResponseStatusException.class)
        .satisfies(e -> assertThat(((ResponseStatusException) e).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED));
  }

  // ── Login ─────────────────────────────────────────────────────────────────

  @Test
  void loginByUsernameIssuesTokensStoresOnlyTheRefreshHashAndAudits() {
    when(users.findByUsernameCaseInsensitive("radiologist")).thenReturn(Optional.of(user));
    when(encoder.matches("correct-password", "hash")).thenReturn(true);

    LoginResponse r = service.login(new LoginRequest("radiologist", "correct-password"), IP, UA);

    assertThat(r.accessToken()).isEqualTo("access-jwt");
    assertThat(r.refreshToken()).isEqualTo("refresh-jwt");
    assertThat(r.tokenType()).isEqualTo("Bearer");
    assertThat(r.expiresIn()).isEqualTo(30 * 60);
    assertThat(r.roles()).containsExactly("RADIOLOGIST");
    ArgumentCaptor<RefreshToken> stored = ArgumentCaptor.forClass(RefreshToken.class);
    verify(tokens).save(stored.capture());
    assertThat(stored.getValue().getTokenHash()).hasSize(64).isNotEqualTo("refresh-jwt");
    assertThat(stored.getValue().getExpiresAt()).isAfter(Instant.now().plusSeconds(7 * 3600));
    verify(audit).log("LOGIN_SUCCESS", "SUCCESS", user.getId(), "auth", null, IP, UA);
  }

  @Test
  void loginByEmailLooksUpTheEmail() {
    when(users.findByEmailCaseInsensitive("rad@mnh.example")).thenReturn(Optional.of(user));
    when(encoder.matches(any(), any())).thenReturn(true);

    service.login(new LoginRequest("rad@mnh.example", "correct-password"), IP, UA);

    verify(users, never()).findByUsernameCaseInsensitive(any());
  }

  @Test
  void unknownUserStillRunsThePasswordCheckSoTimingRevealsNothing() {
    when(users.findByUsernameCaseInsensitive("ghost")).thenReturn(Optional.empty());

    assertUnauthorized(() -> service.login(new LoginRequest("ghost", "whatever-pw"), IP, UA));
    verify(encoder).matches(eq("whatever-pw"), anyString());
    verify(audit).log("LOGIN_FAILURE", "FAILURE", null, "auth", null, IP, UA);
  }

  @Test
  void inactiveAccountIsRefusedWithoutCheckingItsPassword() {
    user.setActive(false);
    when(users.findByUsernameCaseInsensitive("radiologist")).thenReturn(Optional.of(user));

    assertUnauthorized(() -> service.login(new LoginRequest("radiologist", "correct-password"), IP, UA));
    verify(encoder, never()).matches(any(), eq("hash"));
    verify(encoder).matches("correct-password", "no-account-hash"); // takes as long as a wrong password
    verify(tokens, never()).save(any());
  }

  @Test
  void lockedAccountIsRefusedEvenWithTheRightPassword() {
    user.setLockedUntil(Instant.now().plusSeconds(600));
    when(users.findByUsernameCaseInsensitive("radiologist")).thenReturn(Optional.of(user));
    when(encoder.matches(any(), any())).thenReturn(true);

    assertUnauthorized(() -> service.login(new LoginRequest("radiologist", "correct-password"), IP, UA));
    verify(audit).log("LOGIN_LOCKED", "FAILURE", user.getId(), "auth", null, IP, UA);
    verify(tokens, never()).save(any());
  }

  @Test
  void fiveWrongPasswordsLockTheAccountAndASuccessResetsTheCounter() {
    when(users.findByUsernameCaseInsensitive("radiologist")).thenReturn(Optional.of(user));
    when(encoder.matches("wrong-password", "hash")).thenReturn(false);
    for (int i = 0; i < 4; i++) {
      assertUnauthorized(() -> service.login(new LoginRequest("radiologist", "wrong-password"), IP, UA));
    }
    assertThat(user.isLocked()).isFalse();
    assertThat(user.getFailedLoginAttempts()).isEqualTo((short) 4);

    assertUnauthorized(() -> service.login(new LoginRequest("radiologist", "wrong-password"), IP, UA));
    assertThat(user.isLocked()).isTrue();

    user.setLockedUntil(null); // lock expired
    when(encoder.matches("correct-password", "hash")).thenReturn(true);
    service.login(new LoginRequest("radiologist", "correct-password"), IP, UA);
    assertThat(user.getFailedLoginAttempts()).isZero();
  }

  @Test
  void mustChangePasswordIsPassedToTheClientAndSealedIntoTheToken() {
    user.setMustChangePassword(true);
    when(users.findByUsernameCaseInsensitive("radiologist")).thenReturn(Optional.of(user));
    when(encoder.matches(any(), any())).thenReturn(true);

    assertThat(service.login(new LoginRequest("radiologist", "correct-password"), IP, UA).mustChangePassword()).isTrue();
    verify(jwt).generateAccessToken(eq(user.getId()), eq("radiologist"), any(), eq(true));
  }

  @Test
  void anUnknownUserCostsARealBcryptComparison() {
    // A malformed stand-in hash is rejected at once, which tells an attacker the account does not exist.
    PasswordEncoder bcrypt = spy(new BCryptPasswordEncoder(4));
    AuthService real = new AuthService(users, tokens, bcrypt, jwt, audit, new PasswordPolicy(bcrypt));
    when(users.findByUsernameCaseInsensitive("ghost")).thenReturn(Optional.empty());

    assertUnauthorized(() -> real.login(new LoginRequest("ghost", "whatever-pw"), IP, UA));
    ArgumentCaptor<String> hash = ArgumentCaptor.forClass(String.class);
    verify(bcrypt).matches(eq("whatever-pw"), hash.capture());
    assertThat(hash.getValue()).matches("\\$2a\\$04\\$[./0-9A-Za-z]{53}");
  }

  // ── Refresh ───────────────────────────────────────────────────────────────

  private Claims refreshClaims() {
    Claims claims = mock(Claims.class);
    when(claims.getSubject()).thenReturn(user.getId().toString());
    when(jwt.tryParse("old-refresh")).thenReturn(claims);
    when(jwt.isRefreshToken(claims)).thenReturn(true);
    return claims;
  }

  private RefreshToken storedToken() {
    RefreshToken t = new RefreshToken(user.getId(), "h", Instant.now().plusSeconds(3600));
    ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
    when(tokens.findByTokenHash(anyString())).thenReturn(Optional.of(t));
    return t;
  }

  @Test
  void refreshRotatesTheTokenAndIssuesNewOnes() {
    refreshClaims();
    RefreshToken old = storedToken();
    when(users.findById(user.getId())).thenReturn(Optional.of(user));

    LoginResponse r = service.refresh(new RefreshRequest("old-refresh"), IP, UA);

    verify(tokens).deleteById(old.getId());
    verify(tokens).flush();
    verify(tokens).save(any(RefreshToken.class));
    assertThat(r.accessToken()).isEqualTo("access-jwt");
    verify(audit).log("TOKEN_REFRESH", "SUCCESS", user.getId(), "auth", null, IP, UA);
  }

  @Test
  void refreshRejectsAnInvalidOrNonRefreshToken() {
    when(jwt.tryParse("garbage")).thenReturn(null);
    assertUnauthorized(() -> service.refresh(new RefreshRequest("garbage"), IP, UA));

    Claims access = mock(Claims.class);
    when(jwt.tryParse("access-token")).thenReturn(access);
    when(jwt.isRefreshToken(access)).thenReturn(false);
    assertUnauthorized(() -> service.refresh(new RefreshRequest("access-token"), IP, UA));
    verify(tokens, never()).deleteById(any());
  }

  @Test
  void reusedOrRevokedRefreshTokenIsRefused() {
    refreshClaims();
    when(tokens.findByTokenHash(anyString())).thenReturn(Optional.empty());

    assertUnauthorized(() -> service.refresh(new RefreshRequest("old-refresh"), IP, UA));
    verify(audit).log("TOKEN_REFRESH_REVOKED", "FAILURE", null, "auth", null, IP, UA);
    verify(tokens, never()).save(any());
  }

  @Test
  void refreshForADeactivatedOrLockedUserIsRefusedAfterRevokingTheToken() {
    refreshClaims();
    RefreshToken old = storedToken();
    user.setActive(false);
    when(users.findById(user.getId())).thenReturn(Optional.of(user));

    assertUnauthorized(() -> service.refresh(new RefreshRequest("old-refresh"), IP, UA));
    verify(tokens).deleteById(old.getId());
    verify(tokens, never()).save(any());
  }

  // ── Logout / password ─────────────────────────────────────────────────────

  @Test
  void logoutRevokesAKnownTokenAndIgnoresAnUnknownOne() {
    RefreshToken t = storedToken();
    service.logout("refresh-jwt", IP, UA);
    verify(tokens).deleteById(t.getId());
    verify(audit).log("LOGOUT", "SUCCESS", user.getId(), "auth", null, IP, UA);

    when(tokens.findByTokenHash(anyString())).thenReturn(Optional.empty());
    service.logout("unknown", IP, UA); // no exception
  }

  @Test
  void changePasswordStoresTheNewHashClearsTheFlagAndEndsAllSessions() {
    user.setMustChangePassword(true);
    when(users.findById(user.getId())).thenReturn(Optional.of(user));
    when(encoder.matches("old-password", "hash")).thenReturn(true);
    when(encoder.encode("new-password-1")).thenReturn("new-hash");

    service.changePassword(user.getId(), new ChangePasswordRequest("old-password", "new-password-1"), IP, UA);

    assertThat(user.getPasswordHash()).isEqualTo("new-hash");
    assertThat(user.isMustChangePassword()).isFalse();
    verify(tokens).deleteAllByUserId(user.getId());
    verify(audit).log(eq("PASSWORD_CHANGED"), eq("SUCCESS"), eq(user.getId()), eq("user"), any(), eq(IP), eq(UA));
  }

  @Test
  void changePasswordWithAWrongCurrentPasswordChangesNothingAndCountsTheAttempt() {
    when(users.findById(user.getId())).thenReturn(Optional.of(user));
    when(encoder.matches("bad-password", "hash")).thenReturn(false);

    for (int i = 0; i < 5; i++) {
      assertRefused(HttpStatus.BAD_REQUEST, "bad-password", "new-password-1");
    }
    assertThat(user.isLocked()).isTrue();
    assertThat(user.getPasswordHash()).isEqualTo("hash");
    verify(tokens, never()).deleteAllByUserId(any());
  }

  @Test
  void aLockedAccountCannotChangeItsPasswordEvenWithTheRightOne() {
    user.setLockedUntil(Instant.now().plusSeconds(600));
    when(users.findById(user.getId())).thenReturn(Optional.of(user));
    when(encoder.matches("old-password", "hash")).thenReturn(true);

    assertRefused(HttpStatus.TOO_MANY_REQUESTS, "old-password", "new-password-1");
    assertThat(user.getPasswordHash()).isEqualTo("hash");
  }

  @Test
  void theNewPasswordMustDifferAndBeLongEnough() {
    user.setMustChangePassword(true);
    when(users.findById(user.getId())).thenReturn(Optional.of(user));
    when(encoder.matches("old-password-1", "hash")).thenReturn(true);

    assertRefused(HttpStatus.BAD_REQUEST, "old-password-1", "old-password-1");
    assertRefused(HttpStatus.BAD_REQUEST, "old-password-1", "too-short");
    assertThat(user.isMustChangePassword()).isTrue();
    verify(tokens, never()).deleteAllByUserId(any());
  }

  private void assertRefused(HttpStatus status, String current, String next) {
    assertThatThrownBy(
            () -> service.changePassword(user.getId(), new ChangePasswordRequest(current, next), IP, UA))
        .isInstanceOf(ResponseStatusException.class)
        .satisfies(e -> assertThat(((ResponseStatusException) e).getStatusCode()).isEqualTo(status));
  }

  @Test
  void changePasswordForAnUnknownUserIsNotFound() {
    UUID id = UUID.randomUUID();
    when(users.findById(id)).thenReturn(Optional.empty());
    assertThatThrownBy(() -> service.changePassword(id, new ChangePasswordRequest("a-password", "b-password"), IP, UA))
        .isInstanceOf(ResponseStatusException.class)
        .satisfies(e -> assertThat(((ResponseStatusException) e).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
  }

  @Test
  void revokeAllRefreshTokensDeletesEveryTokenOfTheUser() {
    service.revokeAllRefreshTokens(user.getId());
    verify(tokens).deleteAllByUserId(user.getId());
  }
}

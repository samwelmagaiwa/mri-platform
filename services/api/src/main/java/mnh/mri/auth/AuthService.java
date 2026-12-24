package mnh.mri.auth;

import io.jsonwebtoken.Claims;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.dto.ChangePasswordRequest;
import mnh.mri.auth.dto.LoginRequest;
import mnh.mri.auth.dto.LoginResponse;
import mnh.mri.auth.dto.RefreshRequest;
import mnh.mri.auth.entity.RefreshToken;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.RefreshTokenRepository;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.security.JwtTokenProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AuthService {

  private static final int MAX_FAILED_ATTEMPTS = 5;
  private static final int LOCK_MINUTES = 15;
  private static final String INVALID_CREDENTIALS = "Invalid credentials";

  private final UserRepository userRepo;
  private final RefreshTokenRepository refreshTokenRepo;
  private final PasswordEncoder passwordEncoder;
  private final JwtTokenProvider jwtProvider;
  private final AuditService auditService;
  private final PasswordPolicy passwordPolicy;

  /** Compared against when there is no account to check, so that a refusal takes as long as a wrong password. */
  private final String noAccountHash;

  @Value("${jwt.access-expiry-minutes:30}")
  private long accessExpiryMinutes;

  @Value("${jwt.refresh-expiry-hours:8}")
  private long refreshExpiryHours;

  public AuthService(
      UserRepository userRepo,
      RefreshTokenRepository refreshTokenRepo,
      PasswordEncoder passwordEncoder,
      JwtTokenProvider jwtProvider,
      AuditService auditService,
      PasswordPolicy passwordPolicy) {
    this.userRepo = userRepo;
    this.refreshTokenRepo = refreshTokenRepo;
    this.passwordEncoder = passwordEncoder;
    this.jwtProvider = jwtProvider;
    this.auditService = auditService;
    this.passwordPolicy = passwordPolicy;
    this.noAccountHash = passwordEncoder.encode(UUID.randomUUID().toString());
  }

  @Transactional(noRollbackFor = ResponseStatusException.class)
  public LoginResponse login(LoginRequest request, String ipAddress, String userAgent) {
    User user = request.login().contains("@")
        ? userRepo.findByEmailCaseInsensitive(request.login()).orElse(null)
        : userRepo.findByUsernameCaseInsensitive(request.login()).orElse(null);

    if (user == null) {
      passwordEncoder.matches(request.password(), noAccountHash);
      auditService.log("LOGIN_FAILURE", "FAILURE", null, "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    if (!user.isActive()) {
      passwordEncoder.matches(request.password(), noAccountHash);
      auditService.log("LOGIN_FAILURE", "FAILURE", user.getId(), "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    if (user.isLocked()) {
      passwordEncoder.matches(request.password(), noAccountHash);
      auditService.log("LOGIN_LOCKED", "FAILURE", user.getId(), "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    if (!passwordEncoder.matches(request.password(), user.getPasswordHash())) {
      user.incrementFailedAttempts(MAX_FAILED_ATTEMPTS, LOCK_MINUTES);
      userRepo.save(user);
      auditService.log("LOGIN_FAILURE", "FAILURE", user.getId(), "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    user.resetFailedAttempts();
    userRepo.save(user);

    List<String> roles = user.getRoles().stream().map(r -> r.getName()).toList();
    String accessToken  = jwtProvider.generateAccessToken(
        user.getId(), user.getUsername(), roles, user.isMustChangePassword());
    String refreshToken = jwtProvider.generateRefreshToken(user.getId());

    storeRefreshToken(user.getId(), refreshToken);
    auditService.log("LOGIN_SUCCESS", "SUCCESS", user.getId(), "auth", null, ipAddress, userAgent);

    return LoginResponse.of(
        accessToken, refreshToken, accessExpiryMinutes * 60,
        user.getUsername(), roles, user.isMustChangePassword());
  }

  @Transactional
  public LoginResponse refresh(RefreshRequest request, String ipAddress, String userAgent) {
    Claims claims = jwtProvider.tryParse(request.refreshToken());

    if (claims == null || !jwtProvider.isRefreshToken(claims)) {
      auditService.log("TOKEN_REFRESH_FAILURE", "FAILURE", null, "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    String hash = sha256(request.refreshToken());
    RefreshToken stored = refreshTokenRepo.findByTokenHash(hash).orElse(null);
    if (stored == null) {
      // Token was already used or revoked — potential replay; fail fast
      auditService.log("TOKEN_REFRESH_REVOKED", "FAILURE", null, "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    // Rotate: delete the used token before issuing a new one.
    // deleteById flushes immediately (avoids Hibernate INSERT-before-DELETE reordering
    // which could trigger the unique constraint on token_hash).
    refreshTokenRepo.deleteById(stored.getId());
    refreshTokenRepo.flush();

    UUID userId = UUID.fromString(claims.getSubject());
    User user = userRepo.findById(userId).orElse(null);

    if (user == null || !user.isActive() || user.isLocked()) {
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    List<String> roles = user.getRoles().stream().map(r -> r.getName()).toList();
    String newAccess  = jwtProvider.generateAccessToken(
        user.getId(), user.getUsername(), roles, user.isMustChangePassword());
    String newRefresh = jwtProvider.generateRefreshToken(user.getId());

    storeRefreshToken(user.getId(), newRefresh);
    auditService.log("TOKEN_REFRESH", "SUCCESS", userId, "auth", null, ipAddress, userAgent);

    return LoginResponse.of(
        newAccess, newRefresh, accessExpiryMinutes * 60,
        user.getUsername(), roles, user.isMustChangePassword());
  }

  /** Revokes the refresh token identified by {@code rawToken}. Silently ignores unknown tokens. */
  @Transactional
  public void logout(String rawToken, String ipAddress, String userAgent) {
    String hash = sha256(rawToken);
    refreshTokenRepo.findByTokenHash(hash).ifPresent(t -> {
      refreshTokenRepo.deleteById(t.getId());
      auditService.log("LOGOUT", "SUCCESS", t.getUserId(), "auth", null, ipAddress, userAgent);
    });
  }

  @Transactional(noRollbackFor = ResponseStatusException.class) // keeps the failed-attempt count
  public void changePassword(UUID userId, ChangePasswordRequest request, String ipAddress, String userAgent) {
    User user = userRepo.findById(userId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

    if (user.isLocked()) {
      throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Too many attempts; try again later");
    }

    if (!passwordEncoder.matches(request.currentPassword(), user.getPasswordHash())) {
      // Same lockout as sign-in: a stolen session must not allow unlimited guesses of the password.
      user.incrementFailedAttempts(MAX_FAILED_ATTEMPTS, LOCK_MINUTES);
      userRepo.save(user);
      auditService.log("PASSWORD_CHANGE_FAILURE", "FAILURE", userId, "user", userId.toString(), ipAddress, userAgent);
      // 400, not 401: the session is fine, and clients answer a 401 by refreshing the token or signing out
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Current password is incorrect");
    }

    if (passwordEncoder.matches(request.newPassword(), user.getPasswordHash())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The new password must differ from the current one");
    }
    passwordPolicy.check(request.newPassword());

    user.setPasswordHash(passwordEncoder.encode(request.newPassword()));
    user.setMustChangePassword(false);
    user.resetFailedAttempts();
    userRepo.save(user);

    // Invalidate all sessions — the user must log in again with the new password.
    refreshTokenRepo.deleteAllByUserId(userId);

    auditService.log("PASSWORD_CHANGED", "SUCCESS", userId, "user", userId.toString(), ipAddress, userAgent);
  }

  /** Revoke all active refresh tokens for a user — call when deactivating or deleting an account. */
  @Transactional
  public void revokeAllRefreshTokens(UUID userId) {
    refreshTokenRepo.deleteAllByUserId(userId);
  }

  private void storeRefreshToken(UUID userId, String rawToken) {
    Instant expiresAt = Instant.now().plusSeconds(refreshExpiryHours * 3600L);
    refreshTokenRepo.save(new RefreshToken(userId, sha256(rawToken), expiresAt));
  }

  private static String sha256(String input) {
    try {
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      byte[] hash = digest.digest(input.getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(hash);
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 not available", e);
    }
  }
}

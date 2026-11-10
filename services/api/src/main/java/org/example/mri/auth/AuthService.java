package org.example.mri.auth;

import io.jsonwebtoken.Claims;
import java.util.List;
import java.util.UUID;
import org.example.mri.audit.AuditService;
import org.example.mri.auth.dto.LoginRequest;
import org.example.mri.auth.dto.LoginResponse;
import org.example.mri.auth.dto.RefreshRequest;
import org.example.mri.auth.entity.User;
import org.example.mri.auth.repository.UserRepository;
import org.example.mri.security.JwtTokenProvider;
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
  // Generic message — never reveal whether username or password is wrong
  private static final String INVALID_CREDENTIALS = "Invalid credentials";

  private final UserRepository userRepo;
  private final PasswordEncoder passwordEncoder;
  private final JwtTokenProvider jwtProvider;
  private final AuditService auditService;

  @Value("${jwt.access-expiry-minutes:30}")
  private long accessExpiryMinutes;

  public AuthService(
      UserRepository userRepo,
      PasswordEncoder passwordEncoder,
      JwtTokenProvider jwtProvider,
      AuditService auditService) {
    this.userRepo = userRepo;
    this.passwordEncoder = passwordEncoder;
    this.jwtProvider = jwtProvider;
    this.auditService = auditService;
  }

  // noRollbackFor: ResponseStatusException is thrown on auth failure AFTER saving the failed-attempt
  // increment — without this, Spring rolls back the transaction and the counter never persists.
  @Transactional(noRollbackFor = ResponseStatusException.class)
  public LoginResponse login(LoginRequest request, String ipAddress, String userAgent) {
    // Accept email or username — route to the right lookup based on presence of '@'
    User user = request.login().contains("@")
        ? userRepo.findByEmailCaseInsensitive(request.login()).orElse(null)
        : userRepo.findByUsernameCaseInsensitive(request.login()).orElse(null);

    if (user == null) {
      // Dummy password check to prevent timing-based username enumeration
      passwordEncoder.matches(request.password(), "$2a$12$dummyhashtopreventtimingattack0000000000000");
      auditService.log("LOGIN_FAILURE", "FAILURE", null, "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    if (!user.isActive()) {
      auditService.log("LOGIN_FAILURE", "FAILURE", user.getId(), "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    if (user.isLocked()) {
      auditService.log("LOGIN_LOCKED", "FAILURE", user.getId(), "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    if (!passwordEncoder.matches(request.password(), user.getPasswordHash())) {
      user.incrementFailedAttempts(MAX_FAILED_ATTEMPTS, LOCK_MINUTES);
      userRepo.save(user);
      auditService.log("LOGIN_FAILURE", "FAILURE", user.getId(), "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    // Successful login — reset failure counter
    user.resetFailedAttempts();
    userRepo.save(user);

    List<String> roles = user.getRoles().stream().map(r -> r.getName()).toList();
    String accessToken = jwtProvider.generateAccessToken(user.getId(), user.getUsername(), roles);
    String refreshToken = jwtProvider.generateRefreshToken(user.getId());

    auditService.log("LOGIN_SUCCESS", "SUCCESS", user.getId(), "auth", null, ipAddress, userAgent);

    return LoginResponse.of(accessToken, refreshToken, accessExpiryMinutes * 60, user.getUsername(), roles);
  }

  @Transactional(readOnly = true)
  public LoginResponse refresh(RefreshRequest request, String ipAddress, String userAgent) {
    Claims claims = jwtProvider.tryParse(request.refreshToken());

    if (claims == null || !jwtProvider.isRefreshToken(claims)) {
      auditService.log("TOKEN_REFRESH_FAILURE", "FAILURE", null, "auth", null, ipAddress, userAgent);
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    UUID userId = UUID.fromString(claims.getSubject());
    User user = userRepo.findById(userId).orElse(null);

    if (user == null || !user.isActive() || user.isLocked()) {
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    List<String> roles = user.getRoles().stream().map(r -> r.getName()).toList();
    String newAccess = jwtProvider.generateAccessToken(user.getId(), user.getUsername(), roles);
    String newRefresh = jwtProvider.generateRefreshToken(user.getId());

    auditService.log("TOKEN_REFRESH", "SUCCESS", userId, "auth", null, ipAddress, userAgent);

    return LoginResponse.of(newAccess, newRefresh, accessExpiryMinutes * 60, user.getUsername(), roles);
  }
}

package mnh.mri.security;

import io.jsonwebtoken.*;
import io.jsonwebtoken.security.Keys;
import io.jsonwebtoken.security.SignatureException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.UUID;
import javax.crypto.SecretKey;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class JwtTokenProvider {

  private static final Logger log = LoggerFactory.getLogger(JwtTokenProvider.class);

  private final SecretKey signingKey;
  private final long accessExpiryMs;
  private final long refreshExpiryMs;

  public JwtTokenProvider(
      @Value("${jwt.secret}") String secret,
      @Value("${jwt.access-expiry-minutes:30}") long accessMinutes,
      @Value("${jwt.refresh-expiry-hours:8}") long refreshHours) {
    // Key must be ≥256 bits for HS256
    byte[] keyBytes = secret.getBytes(StandardCharsets.UTF_8);
    if (keyBytes.length < 32) {
      throw new IllegalArgumentException("JWT secret must be at least 32 characters");
    }
    this.signingKey = Keys.hmacShaKeyFor(keyBytes);
    this.accessExpiryMs = accessMinutes * 60 * 1000L;
    this.refreshExpiryMs = refreshHours * 3600 * 1000L;
  }

  /** Claim present only while the user still has to replace their password; {@link JwtAuthFilter} enforces it. */
  private static final String PASSWORD_CHANGE_CLAIM = "pwc";

  public String generateAccessToken(
      UUID userId, String username, List<String> roles, boolean mustChangePassword) {
    Instant now = Instant.now();
    return Jwts.builder()
        .subject(userId.toString())
        .claim("username", username)
        .claim("roles", roles)
        .claim("type", "access")
        .claim(PASSWORD_CHANGE_CLAIM, mustChangePassword ? Boolean.TRUE : null)
        .issuedAt(Date.from(now))
        .expiration(Date.from(now.plusMillis(accessExpiryMs)))
        .signWith(signingKey, Jwts.SIG.HS256)
        .compact();
  }

  public String generateRefreshToken(UUID userId) {
    Instant now = Instant.now();
    return Jwts.builder()
        .subject(userId.toString())
        .id(UUID.randomUUID().toString()) // jti — ensures uniqueness even within the same second
        .claim("type", "refresh")
        .issuedAt(Date.from(now))
        .expiration(Date.from(now.plusMillis(refreshExpiryMs)))
        .signWith(signingKey, Jwts.SIG.HS256)
        .compact();
  }

  public Claims validateAndParseClaims(String token) {
    // JJWT 0.12 rejects `alg: none` and mismatched algorithms by default
    return Jwts.parser()
        .verifyWith(signingKey)
        .build()
        .parseSignedClaims(token)
        .getPayload();
  }

  public boolean isAccessToken(Claims claims) {
    return "access".equals(claims.get("type", String.class));
  }

  public boolean requiresPasswordChange(Claims claims) {
    return Boolean.TRUE.equals(claims.get(PASSWORD_CHANGE_CLAIM, Boolean.class));
  }

  public boolean isRefreshToken(Claims claims) {
    return "refresh".equals(claims.get("type", String.class));
  }

  /**
   * Returns null if token is invalid; never throws — callers should check for null.
   */
  public Claims tryParse(String token) {
    try {
      return validateAndParseClaims(token);
    } catch (ExpiredJwtException | UnsupportedJwtException | MalformedJwtException
        | SignatureException | IllegalArgumentException e) {
      log.debug("JWT validation failed: {}", e.getMessage());
      return null;
    }
  }
}

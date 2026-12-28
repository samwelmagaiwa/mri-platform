package mnh.mri.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import io.jsonwebtoken.security.MacAlgorithm;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.UUID;
import javax.crypto.SecretKey;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.AuthController;
import mnh.mri.auth.AuthService;
import mnh.mri.auth.PasswordPolicy;
import mnh.mri.auth.repository.RefreshTokenRepository;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.common.GlobalExceptionHandler;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** Which tokens are accepted, and that every rejected one is simply "not valid" rather than an error. */
class JwtTokenProviderTest {

  /** 32 bytes: the shortest secret the application accepts, too short for HS384 and HS512. */
  private static final String SHORT_SECRET = "s".repeat(32);

  private final JwtTokenProvider provider = new JwtTokenProvider(SHORT_SECRET, 30, 8);

  private static SecretKey key(String secret) {
    return Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));
  }

  private static String refreshToken(SecretKey key, MacAlgorithm algorithm, Instant expiry) {
    return Jwts.builder()
        .subject(UUID.randomUUID().toString())
        .claim("type", "refresh")
        .expiration(Date.from(expiry))
        .signWith(key, algorithm)
        .compact();
  }

  private static Instant inAnHour() {
    return Instant.now().plusSeconds(3600);
  }

  @Test
  void acceptsATokenItIssued() {
    assertThat(provider.tryParse(provider.generateRefreshToken(UUID.randomUUID()))).isNotNull();
  }

  @Test
  void aTokenSignedWithALongerHmacThanTheKeyAllowsIsInvalid() {
    assertThat(provider.tryParse(refreshToken(key("k".repeat(48)), Jwts.SIG.HS384, inAnHour()))).isNull();
    assertThat(provider.tryParse(refreshToken(key("k".repeat(64)), Jwts.SIG.HS512, inAnHour()))).isNull();
  }

  @Test
  void forgedExpiredUnsignedAndMalformedTokensAreInvalid() {
    List<String> bad = List.of(
        refreshToken(key("k".repeat(32)), Jwts.SIG.HS256, inAnHour()),
        refreshToken(key(SHORT_SECRET), Jwts.SIG.HS256, Instant.now().minusSeconds(60)),
        Jwts.builder().subject(UUID.randomUUID().toString()).compact(),
        "not-a-token",
        "a.b.c",
        "");
    for (String token : bad) {
      assertThat(provider.tryParse(token)).as("token '%s'", token).isNull();
    }
    assertThat(provider.tryParse(null)).isNull();
  }

  @Test
  void refreshingWithATokenOfAnotherHmacSizeAnswers401() throws Exception {
    PasswordEncoder encoder = mock(PasswordEncoder.class);
    when(encoder.encode(any())).thenReturn("no-account-hash");
    AuthService auth = new AuthService(mock(UserRepository.class), mock(RefreshTokenRepository.class), encoder,
        provider, mock(AuditService.class), new PasswordPolicy(encoder));
    String token = refreshToken(key("k".repeat(64)), Jwts.SIG.HS512, inAnHour());

    MockMvcBuilders.standaloneSetup(new AuthController(auth))
        .setControllerAdvice(new GlobalExceptionHandler())
        .build()
        .perform(post("/api/v1/auth/refresh")
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"refreshToken\":\"" + token + "\"}"))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.status").value(401));
  }
}

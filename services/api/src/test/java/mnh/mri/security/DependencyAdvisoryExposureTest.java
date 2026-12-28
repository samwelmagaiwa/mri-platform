package mnh.mri.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.UnsupportedJwtException;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.util.List;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;

/**
 * A dependency advisory without a fixed release is acceptable only while the feature it needs stays unused. These tests
 * keep it that way. If one fails, assess the advisory it names before changing the test.
 */
class DependencyAdvisoryExposureTest {

  // GHSA-j78m-9g88-c867 (JJWT)
  @Test
  void encryptedTokensAreRefusedBecauseThereIsNoDecryptionKey() {
    String secret = "test-only-signing-secret-of-32b!";
    var tokens = new JwtTokenProvider(secret, 30, 8);
    KeyPair rsa = Jwts.SIG.RS256.keyPair().build();
    byte[] content = "{\"sub\":\"someone\"}".getBytes(StandardCharsets.UTF_8);

    String publicKeyToken = Jwts.builder()
        .content(content)
        .compressWith(Jwts.ZIP.DEF)
        .encryptWith(rsa.getPublic(), Jwts.KEY.RSA_OAEP, Jwts.ENC.A256GCM)
        .compact();
    String sharedSecretToken = Jwts.builder()
        .content(content)
        .compressWith(Jwts.ZIP.DEF)
        .encryptWith(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "AES"), Jwts.ENC.A256GCM)
        .compact();

    for (String token : List.of(publicKeyToken, sharedSecretToken)) {
      assertThatThrownBy(() -> tokens.validateAndParseClaims(token))
          .isInstanceOf(UnsupportedJwtException.class)
          .hasMessageContaining("unable to locate key");
      assertThat(tokens.tryParse(token)).isNull();
    }
  }
}

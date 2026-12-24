package mnh.mri.auth;

import java.nio.charset.StandardCharsets;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** The rules every new password must pass, wherever it is set. */
@Component
public class PasswordPolicy {

  public static final int MIN_LENGTH = 12;

  /** BCrypt reads no more than this many bytes of a password. */
  public static final int MAX_BYTES = 72;

  /**
   * The hashes of the passwords this repository once published (seed migrations V7 and V8). They are already public; they
   * are listed so that none of those passwords can ever be chosen again.
   */
  private static final List<String> PUBLISHED_PASSWORD_HASHES = List.of(
      "$2b$12$XQu7a.7YF3tLB0Fkt1Z8OeUWabZCx7owqFmjAGTMXjFW3rx5NzMoO",
      "$2b$12$ecZi5G4xxOixlPveLpDvWuv7RBTDhZh/aZapJrVxneRAK.d20p9tu",
      "$2b$12$S69MOPY5YPoHz/k/XZn4nu4Cpw/2v8BWcKeEGCi/67YV4v4sI8pBu",
      "$2b$12$R0TZWLggNFleHHFwwXySMu.vdiP.jdqcgROjsEHWTrcVy5Pqr40Fq");

  private final PasswordEncoder passwordEncoder;

  public PasswordPolicy(PasswordEncoder passwordEncoder) {
    this.passwordEncoder = passwordEncoder;
  }

  /** @throws ResponseStatusException 400, with the reason, if the password may not be used */
  public void check(String candidate) {
    if (candidate == null || candidate.length() < MIN_LENGTH) {
      throw rejected("Password must be at least " + MIN_LENGTH + " characters long");
    }
    if (candidate.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
      throw rejected("Password is too long (at most " + MAX_BYTES + " bytes)");
    }
    if (PUBLISHED_PASSWORD_HASHES.stream().anyMatch(hash -> passwordEncoder.matches(candidate, hash))) {
      throw rejected("This password is publicly known; choose another one");
    }
  }

  private static ResponseStatusException rejected(String reason) {
    return new ResponseStatusException(HttpStatus.BAD_REQUEST, reason);
  }
}

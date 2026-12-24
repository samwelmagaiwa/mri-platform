package mnh.mri.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.web.server.ResponseStatusException;

class PasswordPolicyTest {

  private final PasswordPolicy policy = new PasswordPolicy(new BCryptPasswordEncoder(4));

  @Test
  void acceptsALongPrivatePassword() {
    assertThatCode(() -> policy.check("a private passphrase 42")).doesNotThrowAnyException();
  }

  @Test
  void refusesShortAndOverlongPasswords() {
    assertRefused(null);
    assertRefused("elevenchars");
    assertRefused("x".repeat(73));
    assertRefused("é".repeat(37)); // 74 bytes: BCrypt would silently ignore the end
  }

  @Test
  void refusesEveryPasswordTheSeedMigrationsPublished() throws IOException {
    // Read from the migrations themselves, so no password is written down a second time.
    List<String> published = new ArrayList<>();
    published.addAll(find("V7__seed_users.sql", "(?m)^-- \\w+\\s*/\\s*(\\S+)\\s*$"));
    published.addAll(find("V8__ml_engineer_role_and_approved_model.sql", "password: ([^\\s)]+)"));

    assertThat(published).hasSize(4);
    published.forEach(this::assertRefused);
  }

  private void assertRefused(String candidate) {
    assertThatThrownBy(() -> policy.check(candidate)).isInstanceOf(ResponseStatusException.class);
  }

  private static List<String> find(String migration, String regex) throws IOException {
    try (InputStream in = PasswordPolicyTest.class.getResourceAsStream("/db/migration/" + migration)) {
      Matcher m = Pattern.compile(regex).matcher(new String(in.readAllBytes(), StandardCharsets.UTF_8));
      List<String> found = new ArrayList<>();
      while (m.find()) {
        found.add(m.group(1));
      }
      return found;
    }
  }
}

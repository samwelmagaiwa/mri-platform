package mnh.mri.config;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * Deterministic PHI pseudonymizer for development/demo environments.
 * Activated by app.dev.anonymize-phi=true. The same real value always
 * maps to the same fake value so relationships between studies remain
 * consistent across sessions without storing or exposing real PHI.
 * Never enable in production.
 */
@Component
@ConditionalOnProperty(name = "app.dev.anonymize-phi", havingValue = "true")
public class PhiMasker {

  private static final String[] FIRST = {
    "Alex", "Sam", "Jordan", "Taylor", "Morgan", "Casey", "Jamie", "Riley",
    "Avery", "Quinn", "Peyton", "Drew", "Reese", "Blake", "Kendall", "Skyler",
    "Rowan", "Logan", "Finley", "Emery", "Parker", "Harper", "Hayden", "Cameron",
    "Charlie", "Sage", "Addison", "Elliot", "River", "Winter"
  };

  private static final String[] LAST = {
    "Okonkwo", "Mwangi", "Kimani", "Njoroge", "Hassan", "Diallo", "Mensah",
    "Kofi", "Traoré", "Banda", "Nkosi", "Dlamini", "Mokoena", "Sithole",
    "Kamau", "Otieno", "Waweru", "Kariuki", "Nguyen", "Patel", "Santos",
    "Ferreira", "Lima", "Cardoso", "Oliveira", "Torres", "Reyes", "Morales",
    "Castro", "Romero"
  };

  public String maskName(String realName) {
    if (realName == null || realName.isBlank()) return realName;
    int hash = Math.abs(sha256Int(realName));
    return FIRST[hash % FIRST.length] + " " + LAST[(hash / FIRST.length) % LAST.length];
  }

  public String maskMrn(String realMrn) {
    if (realMrn == null || realMrn.isBlank()) return realMrn;
    int hash = Math.abs(sha256Int(realMrn));
    return String.format("DEV-%05d", hash % 100_000);
  }

  private int sha256Int(String value) {
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256")
          .digest(value.getBytes(StandardCharsets.UTF_8));
      return (digest[0] & 0xFF) << 24
           | (digest[1] & 0xFF) << 16
           | (digest[2] & 0xFF) << 8
           | (digest[3] & 0xFF);
    } catch (NoSuchAlgorithmException e) {
      return value.hashCode();
    }
  }
}

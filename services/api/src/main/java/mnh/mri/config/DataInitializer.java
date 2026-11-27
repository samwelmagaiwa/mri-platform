package mnh.mri.config;

import java.util.Set;
import mnh.mri.auth.entity.Role;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;

/**
 * Seeds the default admin user on first startup if no users exist.
 * Password is set via ADMIN_DEFAULT_PASSWORD env var (defaults to a dev-only placeholder).
 * Change the password immediately after first login in any real environment.
 */
@Component
@Profile("!test")
public class DataInitializer implements ApplicationRunner {

  private static final Logger log = LoggerFactory.getLogger(DataInitializer.class);

  private final UserRepository userRepo;
  private final PasswordEncoder passwordEncoder;

  @PersistenceContext
  private EntityManager em;

  /** Minimum length of the first admin's password (it must also be changed at first sign-in). */
  static final int MIN_PASSWORD_LENGTH = 12;

  @Value("${admin.default-password:}")
  private String adminDefaultPassword;

  public DataInitializer(UserRepository userRepo, PasswordEncoder passwordEncoder) {
    this.userRepo = userRepo;
    this.passwordEncoder = passwordEncoder;
  }

  @Override
  @Transactional
  public void run(ApplicationArguments args) {
    if (userRepo.count() > 0) return;

    // No weak built-in default: without a deliberately chosen password, create no admin.
    String password = adminDefaultPassword == null ? "" : adminDefaultPassword.trim();
    if (password.length() < MIN_PASSWORD_LENGTH) {
      log.error("The database has no users, but no admin was created: set ADMIN_DEFAULT_PASSWORD in .env "
          + "(at least {} characters) and restart the API. It must be changed at first sign-in.",
          MIN_PASSWORD_LENGTH);
      return;
    }

    Role adminRole = em.createQuery("SELECT r FROM Role r WHERE r.name = 'ADMIN'", Role.class)
        .getSingleResult();

    User admin = new User();
    admin.setUsername("admin");
    admin.setEmail("admin@gmail.com");
    admin.setPasswordHash(passwordEncoder.encode(password));
    admin.setActive(true);
    admin.setMustChangePassword(true);
    admin.setRoles(Set.of(adminRole));
    userRepo.save(admin);

    log.warn("First admin user 'admin' created from ADMIN_DEFAULT_PASSWORD; the password must be changed at "
        + "first sign-in.");
  }
}

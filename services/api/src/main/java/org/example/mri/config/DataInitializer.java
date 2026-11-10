package org.example.mri.config;

import java.util.Set;
import org.example.mri.auth.entity.Role;
import org.example.mri.auth.entity.User;
import org.example.mri.auth.repository.UserRepository;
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

  @Value("${admin.default-password:ChangeMe@MRI2026!}")
  private String adminDefaultPassword;

  public DataInitializer(UserRepository userRepo, PasswordEncoder passwordEncoder) {
    this.userRepo = userRepo;
    this.passwordEncoder = passwordEncoder;
  }

  @Override
  @Transactional
  public void run(ApplicationArguments args) {
    if (userRepo.count() > 0) return;

    Role adminRole = em.createQuery("SELECT r FROM Role r WHERE r.name = 'ADMIN'", Role.class)
        .getSingleResult();

    User admin = new User();
    admin.setUsername("admin");
    admin.setEmail("admin@hospital.local");
    admin.setPasswordHash(passwordEncoder.encode(adminDefaultPassword));
    admin.setActive(true);
    admin.setRoles(Set.of(adminRole));
    userRepo.save(admin);

    log.warn("Default admin user created. Change the password immediately via ADMIN_DEFAULT_PASSWORD.");
  }
}

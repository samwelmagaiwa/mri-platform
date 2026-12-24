package mnh.mri.admin;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import mnh.mri.admin.dto.CreateUserRequest;
import mnh.mri.admin.dto.UpdateUserRequest;
import mnh.mri.admin.dto.UserSummaryDto;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.AuthService;
import mnh.mri.auth.PasswordPolicy;
import mnh.mri.auth.entity.Role;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class UserManagementService {

  private final UserRepository userRepo;
  private final PasswordEncoder passwordEncoder;
  private final AuditService auditService;
  private final AuthService authService;
  private final PasswordPolicy passwordPolicy;

  @PersistenceContext private EntityManager em;

  public UserManagementService(
      UserRepository userRepo,
      PasswordEncoder passwordEncoder,
      AuditService auditService,
      AuthService authService,
      PasswordPolicy passwordPolicy) {
    this.userRepo = userRepo;
    this.passwordEncoder = passwordEncoder;
    this.auditService = auditService;
    this.authService = authService;
    this.passwordPolicy = passwordPolicy;
  }

  @Transactional(readOnly = true)
  public List<UserSummaryDto> listUsers() {
    return userRepo.findAll().stream().map(UserSummaryDto::from).toList();
  }

  @Transactional(readOnly = true)
  public UserSummaryDto getUser(UUID id) {
    return userRepo
        .findById(id)
        .map(UserSummaryDto::from)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
  }

  @Transactional
  public UserSummaryDto createUser(CreateUserRequest request, UUID adminId) {
    if (userRepo.existsByUsernameIgnoreCase(request.username())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Username already exists");
    }
    if (userRepo.existsByEmailIgnoreCase(request.email())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Email already exists");
    }
    passwordPolicy.check(request.password());

    User user = new User();
    user.setUsername(request.username());
    user.setEmail(request.email());
    user.setPasswordHash(passwordEncoder.encode(request.password()));
    user.setActive(true);
    user.setMustChangePassword(true);
    user.setRoles(resolveRoles(request.roles()));

    User saved = userRepo.save(user);
    auditService.log("USER_CREATED", "SUCCESS", adminId, "user", saved.getId().toString(), null, null);
    return UserSummaryDto.from(saved);
  }

  @Transactional
  public UserSummaryDto updateUser(UUID id, UpdateUserRequest request, UUID adminId) {
    User user =
        userRepo
            .findById(id)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

    boolean wasActive = user.isActive();

    if (request.active() != null) {
      if (!request.active() && isLastActiveAdmin(user)) {
        throw new ResponseStatusException(
            HttpStatus.CONFLICT, "Cannot deactivate the last active admin");
      }
      user.setActive(request.active());
    }

    if (request.roles() != null && !request.roles().isEmpty()) {
      user.setRoles(resolveRoles(request.roles()));
    }

    User saved = userRepo.save(user);

    String action = "USER_UPDATED";
    if (request.active() != null && wasActive && !saved.isActive()) {
      action = "USER_DEACTIVATED";
      authService.revokeAllRefreshTokens(id);
    } else if (request.active() != null && !wasActive && saved.isActive()) {
      action = "USER_REACTIVATED";
    }

    auditService.log(action, "SUCCESS", adminId, "user", id.toString(), null, null);
    return UserSummaryDto.from(saved);
  }

  private boolean isLastActiveAdmin(User target) {
    boolean isAdmin = target.getRoles().stream().anyMatch(r -> "ADMIN".equals(r.getName()));
    if (!isAdmin) return false;
    long activeAdmins =
        userRepo.findAll().stream()
            .filter(u ->
                u.isActive()
                    && u.getRoles().stream().anyMatch(r -> "ADMIN".equals(r.getName())))
            .count();
    return activeAdmins <= 1;
  }

  private Set<Role> resolveRoles(Set<String> roleNames) {
    return roleNames.stream()
        .map(name -> {
          List<Role> results =
              em.createQuery("SELECT r FROM Role r WHERE r.name = :name", Role.class)
                  .setParameter("name", name.toUpperCase())
                  .getResultList();
          if (results.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown role: " + name);
          }
          return results.get(0);
        })
        .collect(Collectors.toSet());
  }
}

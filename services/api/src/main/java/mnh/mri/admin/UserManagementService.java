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

  @PersistenceContext private EntityManager em;

  public UserManagementService(UserRepository userRepo, PasswordEncoder passwordEncoder) {
    this.userRepo = userRepo;
    this.passwordEncoder = passwordEncoder;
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
  public UserSummaryDto createUser(CreateUserRequest request) {
    if (userRepo.existsByUsernameIgnoreCase(request.username())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Username already exists");
    }
    if (userRepo.existsByEmailIgnoreCase(request.email())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Email already exists");
    }

    User user = new User();
    user.setUsername(request.username());
    user.setEmail(request.email());
    user.setPasswordHash(passwordEncoder.encode(request.password()));
    user.setActive(true);
    user.setRoles(resolveRoles(request.roles()));
    return UserSummaryDto.from(userRepo.save(user));
  }

  @Transactional
  public UserSummaryDto updateUser(UUID id, UpdateUserRequest request) {
    User user =
        userRepo
            .findById(id)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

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

    return UserSummaryDto.from(userRepo.save(user));
  }

  private boolean isLastActiveAdmin(User target) {
    boolean isAdmin = target.getRoles().stream().anyMatch(r -> "ADMIN".equals(r.getName()));
    if (!isAdmin) return false;
    long activeAdmins =
        userRepo.findAll().stream()
            .filter(
                u ->
                    u.isActive()
                        && u.getRoles().stream().anyMatch(r -> "ADMIN".equals(r.getName())))
            .count();
    return activeAdmins <= 1;
  }

  private Set<Role> resolveRoles(Set<String> roleNames) {
    return roleNames.stream()
        .map(
            name -> {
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

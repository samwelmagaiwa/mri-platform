package mnh.mri.admin;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.util.Set;
import java.util.UUID;
import mnh.mri.admin.dto.CreateUserRequest;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.AuthService;
import mnh.mri.auth.PasswordPolicy;
import mnh.mri.auth.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.server.ResponseStatusException;

class UserManagementServiceTest {

  private final UserRepository users = mock(UserRepository.class);
  private final PasswordEncoder encoder = mock(PasswordEncoder.class);
  private final UserManagementService service = new UserManagementService(
      users, encoder, mock(AuditService.class), mock(AuthService.class), new PasswordPolicy(encoder));

  @Test
  void aNewAccountCannotBeGivenAPasswordThePolicyRefuses() {
    var tooShort = new CreateUserRequest("doc", "doc@example.test", "elevenchars", Set.of("CLINICIAN"));

    assertThatThrownBy(() -> service.createUser(tooShort, UUID.randomUUID()))
        .isInstanceOf(ResponseStatusException.class);
    verify(users, never()).save(any());
  }
}

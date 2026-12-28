package mnh.mri.monitoring;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

class MonitoringAccessControllerTest {

  private final UserRepository users = mock(UserRepository.class);
  private final MonitoringAccessController controller = new MonitoringAccessController(users);
  private final UUID userId = UUID.randomUUID();

  @BeforeEach
  void signIn() {
    SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
        userId, null, List.of(new SimpleGrantedAuthority("ROLE_ADMIN"))));
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private User user(String username, boolean active, Instant lockedUntil) {
    User u = new User();
    u.setId(userId);
    u.setUsername(username);
    u.setActive(active);
    u.setLockedUntil(lockedUntil);
    return u;
  }

  @Test
  void activeAdminIsAllowedAndNamed() {
    when(users.findById(userId)).thenReturn(Optional.of(user("admin", true, null)));
    ResponseEntity<Void> r = controller.check();
    assertThat(r.getStatusCode().value()).isEqualTo(204);
    assertThat(r.getHeaders().getFirst(MonitoringAccessController.USER_HEADER)).isEqualTo("admin");
  }

  @Test
  void deactivatedAccountIsRefusedEvenWithValidToken() {
    when(users.findById(userId)).thenReturn(Optional.of(user("admin", false, null)));
    assertThat(controller.check().getStatusCode().value()).isEqualTo(403);
  }

  @Test
  void lockedAccountIsRefused() {
    when(users.findById(userId)).thenReturn(Optional.of(user("admin", true, Instant.now().plusSeconds(600))));
    assertThat(controller.check().getStatusCode().value()).isEqualTo(403);
  }

  @Test
  void unsafeUsernameNeverReachesAHeader() {
    when(users.findById(userId)).thenReturn(Optional.of(user("ad min\r\nX-Evil: 1", true, null)));
    ResponseEntity<Void> r = controller.check();
    assertThat(r.getStatusCode().value()).isEqualTo(403);
    assertThat(r.getHeaders().containsHeader(MonitoringAccessController.USER_HEADER)).isFalse();
  }

  @Test
  void unknownUserIsRefused() {
    when(users.findById(userId)).thenReturn(Optional.empty());
    assertThat(controller.check().getStatusCode().value()).isEqualTo(403);
  }
}

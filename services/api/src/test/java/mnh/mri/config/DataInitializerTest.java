package mnh.mri.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import jakarta.persistence.EntityManager;
import mnh.mri.auth.entity.Role;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;

class DataInitializerTest {

  private final UserRepository users = mock(UserRepository.class);
  private final PasswordEncoder encoder = mock(PasswordEncoder.class);
  private final EntityManager em = mock(EntityManager.class, RETURNS_DEEP_STUBS);

  private DataInitializer initializer(String password) {
    DataInitializer d = new DataInitializer(users, encoder);
    ReflectionTestUtils.setField(d, "adminDefaultPassword", password);
    ReflectionTestUtils.setField(d, "em", em);
    when(em.createQuery(any(String.class), eq(Role.class)).getSingleResult()).thenReturn(new Role("ADMIN"));
    return d;
  }

  @Test
  void anExistingInstallIsNeverTouched() {
    when(users.count()).thenReturn(4L);
    initializer("a-long-enough-password").run(null);
    verify(users, never()).save(any());
  }

  @Test
  void noAdminWithoutADeliberatelyChosenPassword() {
    when(users.count()).thenReturn(0L);
    for (String weak : new String[] {null, "", "   ", "12345678"}) {
      initializer(weak).run(null);
    }
    verify(users, never()).save(any());
  }

  @Test
  void firstAdminFromTheConfiguredPasswordMustChangeIt() {
    when(users.count()).thenReturn(0L);
    when(encoder.encode("Mloganzila-2026!")).thenReturn("hash");

    initializer("  Mloganzila-2026!  ").run(null);

    ArgumentCaptor<User> saved = ArgumentCaptor.forClass(User.class);
    verify(users).save(saved.capture());
    assertThat(saved.getValue().getUsername()).isEqualTo("admin");
    assertThat(saved.getValue().getPasswordHash()).isEqualTo("hash");
    assertThat(saved.getValue().isMustChangePassword()).isTrue();
  }
}

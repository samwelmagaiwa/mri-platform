package mnh.mri.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import mnh.mri.auth.dto.ChangePasswordRequest;
import mnh.mri.auth.dto.LoginRequest;
import mnh.mri.auth.dto.LoginResponse;
import mnh.mri.auth.dto.LogoutRequest;
import mnh.mri.auth.dto.RefreshRequest;
import mnh.mri.auth.repository.RefreshTokenRepository;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class AuthControllerTest {

  private final AuthService service = mock(AuthService.class);
  private final AuthController controller = new AuthController(service);
  private final LoginResponse tokens =
      LoginResponse.of("access", "refresh", 1800, "admin", List.of("ADMIN"), false);

  private static MockHttpServletRequest request(String realIp, String forwardedFor) {
    MockHttpServletRequest r = new MockHttpServletRequest();
    r.setRemoteAddr("172.18.0.9"); // nginx container
    r.addHeader("User-Agent", "Browser/1.0");
    if (realIp != null) r.addHeader("X-Real-IP", realIp);
    if (forwardedFor != null) r.addHeader("X-Forwarded-For", forwardedFor);
    return r;
  }

  @Test
  void loginPassesTheRealClientIpSetByNginx() {
    when(service.login(any(), anyString(), anyString())).thenReturn(tokens);

    var res = controller.login(new LoginRequest("admin", "password1"), request(" 10.1.2.3 ", "6.6.6.6"));

    assertThat(res.getStatusCode().value()).isEqualTo(200);
    assertThat(res.getBody()).isEqualTo(tokens);
    verify(service).login(any(), eq("10.1.2.3"), eq("Browser/1.0"));
  }

  @Test
  void withoutXRealIpTheLastForwardedHopIsUsedNotTheForgeableFirst() {
    when(service.refresh(any(), anyString(), anyString())).thenReturn(tokens);

    controller.refresh(new RefreshRequest("r"), request(null, "6.6.6.6, 10.1.2.3"));

    verify(service).refresh(any(), eq("10.1.2.3"), eq("Browser/1.0"));
  }

  @Test
  void withoutProxyHeadersTheSocketAddressIsUsed() {
    var res = controller.logout(new LogoutRequest("r"), request(null, null));

    assertThat(res.getStatusCode().value()).isEqualTo(204);
    verify(service).logout("r", "172.18.0.9", "Browser/1.0");
  }

  @Test
  void changePasswordActsForTheSignedInUser() {
    UUID me = UUID.randomUUID();
    var req = new ChangePasswordRequest("old-password", "new-password-1");

    var res = controller.changePassword(req, me, request("10.1.2.3", null));

    assertThat(res.getStatusCode().value()).isEqualTo(204);
    verify(service).changePassword(me, req, "10.1.2.3", "Browser/1.0");
  }

  @Test
  void cleanupJobPurgesTokensThatHaveExpired() {
    RefreshTokenRepository repo = mock(RefreshTokenRepository.class);
    Instant before = Instant.now();

    new RefreshTokenCleanupJob(repo).purgeExpired();

    verify(repo).deleteExpiredBefore(org.mockito.ArgumentMatchers.argThat(t -> !t.isBefore(before)));
  }
}

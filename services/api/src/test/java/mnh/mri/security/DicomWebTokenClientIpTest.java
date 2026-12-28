package mnh.mri.security;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import jakarta.servlet.Servlet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import mnh.mri.dicom.token.DicomWebTokenGrant;
import mnh.mri.dicom.token.DicomWebTokenService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.ForwardedHeaderFilter;

class DicomWebTokenClientIpTest {

  private final DicomWebTokenService tokenService = mock(DicomWebTokenService.class);
  private final DicomWebTokenFilter filter =
      new DicomWebTokenFilter(tokenService, mock(JwtAuthEntryPoint.class));

  @AfterEach
  void clearSecurityContext() {
    SecurityContextHolder.clearContext();
  }

  @Test
  void recordsTheAddressNginxSawNotOneTheRequestClaims() throws Exception {
    String token = DicomWebTokenService.TOKEN_PREFIX + "secret";
    DicomWebTokenGrant grant = new DicomWebTokenGrant(
        UUID.randomUUID(), UUID.randomUUID(), List.of("RADIOLOGIST"), null, Set.of(), null);
    when(tokenService.authenticate(token)).thenReturn(Optional.of(grant));

    MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/dicomweb/studies");
    request.addHeader("Authorization", "Bearer " + token);
    request.addHeader("X-Real-IP", "10.1.2.3");
    request.addHeader("Forwarded", "for=203.0.113.9");
    request.addHeader("X-Forwarded-For", "203.0.113.9");

    // As in production (server.forward-headers-strategy: FRAMEWORK), Spring's filter runs first.
    new MockFilterChain(mock(Servlet.class), new ForwardedHeaderFilter(), filter)
        .doFilter(request, new MockHttpServletResponse());

    verify(tokenService).recordUse(grant, "GET", "/studies", "10.1.2.3", null);
  }
}

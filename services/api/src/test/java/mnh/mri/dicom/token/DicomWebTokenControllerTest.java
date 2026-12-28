package mnh.mri.dicom.token;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class DicomWebTokenControllerTest {

  private final DicomWebTokenService service = mock(DicomWebTokenService.class);
  private final DicomWebTokenController controller = new DicomWebTokenController(service);

  @Test
  void auditsTheAddressNginxSawNotOneTheRequestClaims() {
    UUID user = UUID.randomUUID();
    UUID token = UUID.randomUUID();
    MockHttpServletRequest request = new MockHttpServletRequest();
    request.addHeader("X-Real-IP", "10.1.2.3");
    request.addHeader("X-Forwarded-For", "203.0.113.9, 10.1.2.3");

    controller.revoke(token, user, request);

    verify(service).revoke(user, token, "10.1.2.3", null);
  }
}

package mnh.mri.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.Writer;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;

class AuditControllerTest {

  private final AuditService service = mock(AuditService.class);
  private final AuditCsvExporter exporter = mock(AuditCsvExporter.class);
  private final AuditController controller = new AuditController(service, exporter);

  @Test
  void listPassesEveryFilterThrough() {
    UUID user = UUID.randomUUID();
    Instant from = Instant.parse("2026-11-01T00:00:00Z");
    Instant to = Instant.parse("2026-11-30T00:00:00Z");
    var pageable = PageRequest.of(2, 50);
    Page<mnh.mri.audit.dto.AuditLogDto> page = new PageImpl<>(List.of());
    when(service.query(user, "LOGIN", "auth", from, to, pageable)).thenReturn(page);

    var res = controller.getAuditLog(user, "LOGIN", "auth", from, to, pageable);

    assertThat(res.getStatusCode().value()).isEqualTo(200);
    assertThat(res.getBody()).isSameAs(page);
  }

  @Test
  void exportIsAuditedAndStreamsCsvAsAnUncachedAttachment() throws Exception {
    UUID admin = UUID.randomUUID();
    UUID user = UUID.randomUUID();
    MockHttpServletRequest req = new MockHttpServletRequest();
    req.addHeader("X-Real-IP", "10.1.2.3");
    req.addHeader("User-Agent", "Browser/1.0");
    when(exporter.write(any(Writer.class), any(), any(), any(), any(), any())).thenAnswer(inv -> {
      Writer w = inv.getArgument(0);
      w.write("id,action\n1,LOGIN_SUCCESS\n");
      w.flush();
      return 1;
    });

    var res = controller.exportCsv(user, "LOGIN", "auth",
        Instant.parse("2026-11-01T00:00:00Z"), Instant.parse("2026-11-30T00:00:00Z"), admin, req);

    ArgumentCaptor<String> filter = ArgumentCaptor.forClass(String.class);
    verify(service).log(eq("AUDIT_EXPORTED"), eq("SUCCESS"), eq(admin), eq("audit_log"), filter.capture(),
        eq("10.1.2.3"), eq("Browser/1.0"));
    assertThat(filter.getValue()).isEqualTo("a=LOGIN;t=auth;f=2026-11-01;to=2026-11-30;u=" + user)
        .hasSizeLessThanOrEqualTo(100);

    assertThat(res.getHeaders().getContentType().toString()).startsWith("text/csv");
    assertThat(res.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION))
        .startsWith("attachment").contains("audit-log-").endsWith(".csv\"");
    assertThat(res.getHeaders().getCacheControl()).contains("no-store");

    ByteArrayOutputStream out = new ByteArrayOutputStream();
    res.getBody().writeTo(out);
    assertThat(out.toString(java.nio.charset.StandardCharsets.UTF_8)).contains("LOGIN_SUCCESS");
  }

  @Test
  void anUnfilteredExportIsRecordedWithWildcards() throws Exception {
    var res = controller.exportCsv(null, " ", null, null, null, UUID.randomUUID(), new MockHttpServletRequest());

    ArgumentCaptor<String> filter = ArgumentCaptor.forClass(String.class);
    verify(service).log(anyString(), anyString(), any(), anyString(), filter.capture(), any(), any());
    assertThat(filter.getValue()).isEqualTo("a=*;t=*;f=*;to=*;u=*");
    assertThat(res.getStatusCode().value()).isEqualTo(200);
  }
}

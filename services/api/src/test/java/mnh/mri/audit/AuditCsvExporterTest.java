package mnh.mri.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.StringWriter;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import mnh.mri.auth.entity.AuditLog;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

class AuditCsvExporterTest {

  @Test
  void cellsAreQuotedAndFormulaSafe() {
    assertThat(AuditCsvExporter.cell("LOGIN_SUCCESS")).isEqualTo("LOGIN_SUCCESS");
    assertThat(AuditCsvExporter.cell("a,b")).isEqualTo("\"a,b\"");
    assertThat(AuditCsvExporter.cell("say \"hi\"")).isEqualTo("\"say \"\"hi\"\"\"");
    assertThat(AuditCsvExporter.cell("=HYPERLINK(\"x\")")).isEqualTo("\"'=HYPERLINK(\"\"x\"\")\"");
    assertThat(AuditCsvExporter.cell("+cmd")).isEqualTo("\"'+cmd\"");
    assertThat(AuditCsvExporter.cell(null)).isEmpty();
  }

  @Test
  void writesHeaderAndRowsWithUsernames() throws Exception {
    UUID userId = UUID.randomUUID();
    AuditLog row = AuditLog.builder()
        .id(7L).userId(userId).action("REPORT_SIGNED").outcome("SUCCESS")
        .resourceType("report").resourceId("r-1").ipAddress("10.0.0.5").userAgent("Mozilla, 5.0")
        .createdAt(Instant.parse("2026-11-17T08:00:00Z"))
        .build();
    AuditLog sent = AuditLog.builder()
        .id(8L).action("STUDY_SEND_QUEUED").outcome("SUCCESS").details("{\"node\": \"CLV\"}")
        .createdAt(Instant.parse("2026-11-17T08:01:00Z"))
        .build();
    AuditService audit = mock(AuditService.class);
    when(audit.queryEntities(any(), any(), any(), any(), any(), any()))
        .thenReturn(new PageImpl<>(List.of(row, sent), PageRequest.of(0, 1000), 2));
    UserRepository users = mock(UserRepository.class);
    User u = new User();
    u.setId(userId);
    u.setUsername("dr.osei");
    when(users.findAllById(any())).thenReturn(List.of(u));

    StringWriter out = new StringWriter();
    int rows = new AuditCsvExporter(audit, users).write(out, null, null, null, null, null);

    assertThat(rows).isEqualTo(2);
    String[] lines = out.toString().split("\r\n");
    assertThat(lines[0]).startsWith("﻿id,timestamp_utc,user_id,username,action");
    assertThat(lines[1]).isEqualTo("7,2026-11-17T08:00:00Z," + userId
        + ",dr.osei,REPORT_SIGNED,SUCCESS,report,r-1,10.0.0.5,\"Mozilla, 5.0\",");
    // Added as the last column, so a sheet or script that reads the earlier ones is not affected.
    assertThat(lines[0]).endsWith(",user_agent,details");
    assertThat(lines[2]).endsWith(",\"{\"\"node\"\": \"\"CLV\"\"}\"");
  }
}

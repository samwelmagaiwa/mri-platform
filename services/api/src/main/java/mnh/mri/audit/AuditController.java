package mnh.mri.audit;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.UUID;
import mnh.mri.audit.dto.AuditLogDto;
import mnh.mri.common.ClientInfo;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.web.PageableDefault;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/admin/audit")
@Tag(name = "Admin — Audit", description = "Audit log viewer (administrators and the Radiology HOD)")
@SecurityRequirement(name = "bearerAuth")
public class AuditController {

  private final AuditService auditService;
  private final AuditCsvExporter csvExporter;

  public AuditController(AuditService auditService, AuditCsvExporter csvExporter) {
    this.auditService = auditService;
    this.csvExporter = csvExporter;
  }

  @Operation(
      summary = "Query audit log",
      description =
          "Filter audit log entries by userId, action prefix, resourceType, and date range. "
              + "ADMIN or RADIOLOGY_HOD. Results are paginated and ordered by createdAt DESC.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Audit log page"),
    @ApiResponse(responseCode = "403", description = "ADMIN or RADIOLOGY_HOD role required"),
  })
  @GetMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGY_HOD')")
  public ResponseEntity<Page<AuditLogDto>> getAuditLog(
      @RequestParam(required = false) UUID userId,
      @RequestParam(required = false) String action,
      @RequestParam(required = false) String resourceType,
      @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
      @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to,
      @PageableDefault(size = 50, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable) {
    return ResponseEntity.ok(auditService.query(userId, action, resourceType, from, to, pageable));
  }

  @Operation(
      summary = "Export audit log as CSV",
      description =
          "Same filters as the list endpoint. Streams up to " + AuditCsvExporter.MAX_ROWS
              + " rows, newest first, as UTF-8 CSV. ADMIN or RADIOLOGY_HOD. The export itself is audited "
              + "(AUDIT_EXPORTED).")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "CSV file"),
    @ApiResponse(responseCode = "403", description = "ADMIN or RADIOLOGY_HOD role required"),
  })
  @GetMapping(value = "/export", produces = "text/csv")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGY_HOD')")
  public ResponseEntity<StreamingResponseBody> exportCsv(
      @RequestParam(required = false) UUID userId,
      @RequestParam(required = false) String action,
      @RequestParam(required = false) String resourceType,
      @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
      @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to,
      @AuthenticationPrincipal UUID adminId,
      HttpServletRequest request) {
    auditService.log("AUDIT_EXPORTED", "SUCCESS", adminId, "audit_log",
        describeFilter(userId, action, resourceType, from, to),
        ClientInfo.ip(request), ClientInfo.userAgent(request));

    StreamingResponseBody body = out -> {
      Writer writer = new OutputStreamWriter(out, StandardCharsets.UTF_8);
      csvExporter.write(writer, userId, action, resourceType, from, to);
    };
    String filename = "audit-log-" + LocalDate.now(ZoneOffset.UTC) + ".csv";
    return ResponseEntity.ok()
        .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
        .header(HttpHeaders.CONTENT_DISPOSITION,
            ContentDisposition.attachment().filename(filename).build().toString())
        .cacheControl(CacheControl.noStore())
        .body(body);
  }

  /** Compact summary of the filter, stored as the audit entry's resource id (column is 100 chars). */
  private static String describeFilter(
      UUID userId, String action, String resourceType, Instant from, Instant to) {
    String s = "a=" + (action == null || action.isBlank() ? "*" : action)
        + ";t=" + (resourceType == null || resourceType.isBlank() ? "*" : resourceType)
        + ";f=" + (from == null ? "*" : from.toString().substring(0, 10))
        + ";to=" + (to == null ? "*" : to.toString().substring(0, 10))
        + ";u=" + (userId == null ? "*" : userId);
    return s.length() > 100 ? s.substring(0, 100) : s;
  }
}

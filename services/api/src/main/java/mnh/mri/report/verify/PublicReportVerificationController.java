package mnh.mri.report.verify;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import mnh.mri.common.ClientInfo;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Unauthenticated endpoint opened by scanning the QR code on a printed report.
 * Reveals details only when the verification code printed on that report matches.
 */
@Tag(name = "Report Verification (public)",
    description = "Check that a printed radiology report is authentic — no login required")
@RestController
@RequestMapping("/api/v1/public/reports")
public class PublicReportVerificationController {

  private final ReportVerificationService service;

  public PublicReportVerificationController(ReportVerificationService service) {
    this.service = service;
  }

  @Operation(summary = "Verify a printed report",
      description = "Returns VALID with a minimal summary (initials, study, signer, addenda) when the "
          + "code printed under the report's QR code matches; otherwise only a status.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Verification result (check `status`)",
          content = @Content(schema = @Schema(implementation = ReportVerificationDto.class))),
  })
  @GetMapping("/{reportId}/verification")
  public ResponseEntity<ReportVerificationDto> verify(
      @PathVariable UUID reportId,
      @Parameter(description = "Verification code printed on the report, e.g. 1A2B-3C4D-5E6F-7A8B")
      @RequestParam(defaultValue = "") String code,
      HttpServletRequest request) {
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noStore())
        .body(service.verify(reportId, code, ClientInfo.ip(request), ClientInfo.userAgent(request)));
  }
}

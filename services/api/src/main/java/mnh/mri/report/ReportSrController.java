package mnh.mri.report;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import mnh.mri.common.ClientInfo;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/report-copies")
@Tag(name = "Admin — Report copies", description = "DICOM SR copies of signed reports in the PACS (admin only)")
@SecurityRequirement(name = "bearerAuth")
public class ReportSrController {

  private final ReportSrService reportSr;

  public ReportSrController(ReportSrService reportSr) {
    this.reportSr = reportSr;
  }

  @Operation(
      summary = "Write the missing PACS copies of signed reports",
      description =
          "Writes a DICOM SR for every signed report that has none, or whose copy lacks an addendum, naming the "
              + "signer from the audit log and the original signing time. Runs before it answers. Safe to repeat: "
              + "a copy the PACS already holds is recorded, not written again. Audited (REPORT_SR_BACKFILL, and "
              + "REPORT_SR_STORED per report).")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Counts, and each report that still has no copy with the reason"),
    @ApiResponse(responseCode = "401", description = "Not signed in"),
    @ApiResponse(responseCode = "403", description = "ADMIN role required"),
  })
  @PostMapping("/backfill")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<ReportSrService.Backfill> backfill(
      @AuthenticationPrincipal UUID adminId, HttpServletRequest request) {
    return ResponseEntity.ok(
        reportSr.backfill(adminId, ClientInfo.ip(request), ClientInfo.userAgent(request)));
  }
}

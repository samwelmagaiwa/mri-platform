package mnh.mri.report;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.UUID;
import mnh.mri.common.ClientInfo;
import mnh.mri.report.dto.AddendumRequest;
import mnh.mri.report.dto.ReportDto;
import mnh.mri.report.dto.ReportSaveRequest;
import mnh.mri.report.dto.ReportSignRequest;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.report.lock.ReportLockDto;
import mnh.mri.report.lock.ReportLockService;
import mnh.mri.report.pdf.PdfReportService;
import mnh.mri.study.access.StudyAccessPolicy;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/studies/{studyId}/report")
@Tag(name = "Reports", description = "Radiology report authoring and signing")
@SecurityRequirement(name = "bearerAuth")
public class ReportController {

  private final ReportService reportService;
  private final PdfReportService pdfService;
  private final StudyAccessPolicy access;
  private final ReportLockService locks;

  public ReportController(
      ReportService reportService, PdfReportService pdfService, StudyAccessPolicy access, ReportLockService locks) {
    this.access = access;
    this.locks = locks;
    this.reportService = reportService;
    this.pdfService = pdfService;
  }

  @Operation(summary = "Get report for a study",
      description = "204 when no report has been written yet — the normal state of a new study. "
          + "A referring doctor (CLINICIAN) receives 204 until the report is signed, and 404 for a patient "
          + "who is not assigned to them.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Report with addenda"),
    @ApiResponse(responseCode = "204", description = "No report written for this study yet (or, for a doctor, not signed yet)"),
    @ApiResponse(responseCode = "404", description = "Study not found, or not one of the signed-in doctor's patients"),
  })
  @GetMapping
  public ResponseEntity<ReportDto> getReport(@PathVariable UUID studyId) {
    access.requireStudy(studyId);
    boolean doctor = access.isDoctor();
    return reportService.findReport(studyId)
        // A referring doctor sees only the signed report, never the radiologist's unfinished draft.
        .filter(r -> !doctor || r.status() == ReportStatus.SIGNED)
        .map(ResponseEntity::ok)
        .orElseGet(() -> ResponseEntity.noContent().build());
  }

  @Operation(
      summary = "Save report draft",
      description = "Creates or updates a DRAFT report. Fails if the report is already SIGNED, while another user "
          + "is editing it, or when baseRevision is older than the stored report.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Draft saved"),
    @ApiResponse(responseCode = "409", description = "Report already signed, or changed since baseRevision"),
    @ApiResponse(responseCode = "423", description = "Another user is editing the report"),
  })
  @PutMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST')")
  public ResponseEntity<ReportDto> saveReport(
      @PathVariable UUID studyId, @RequestBody ReportSaveRequest request) {
    return ResponseEntity.ok(reportService.saveReport(studyId, request, currentUserId()));
  }

  @Operation(
      summary = "Sign report",
      description =
          "Marks the report as SIGNED and sets study status to REPORTED. "
              + "Signed reports are immutable — use addenda for amendments (FR-034).")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Report signed"),
    @ApiResponse(responseCode = "400", description = "Cannot sign an empty report"),
    @ApiResponse(responseCode = "409", description = "Already signed, or changed since baseRevision"),
    @ApiResponse(responseCode = "423", description = "Another user is editing the report"),
  })
  @PostMapping("/sign")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST')")
  public ResponseEntity<ReportDto> signReport(
      @PathVariable UUID studyId, @RequestBody(required = false) ReportSignRequest request) {
    Long baseRevision = request == null ? null : request.baseRevision();
    return ResponseEntity.ok(reportService.signReport(studyId, currentUserId(), baseRevision));
  }

  @Operation(
      summary = "Add addendum",
      description = "Appends an addendum to a SIGNED report. The base content remains unchanged.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Addendum added"),
    @ApiResponse(responseCode = "400", description = "Report is not signed yet"),
    @ApiResponse(responseCode = "404", description = "No report found"),
    @ApiResponse(responseCode = "423", description = "Another user is editing the report"),
  })
  @PostMapping("/addenda")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST')")
  public ResponseEntity<ReportDto> addAddendum(
      @PathVariable UUID studyId, @Valid @RequestBody AddendumRequest request) {
    return ResponseEntity.ok(reportService.addAddendum(studyId, request, currentUserId()));
  }

  @Operation(summary = "Who is editing the report",
      description = "Reading a report and its images is never blocked; only writing is, one user at a time.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Editing state"),
    @ApiResponse(responseCode = "403", description = "Only those who write reports"),
  })
  @GetMapping("/lock")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST')")
  public ResponseEntity<ReportLockDto> lockState(@PathVariable UUID studyId) {
    return ResponseEntity.ok(locks.state(studyId, currentUserId()));
  }

  @Operation(summary = "Start or keep editing the report",
      description = "Takes the report for the caller for two minutes, or renews that. An editor calls this when the "
          + "user starts to write and then while they keep working.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "The caller holds the report"),
    @ApiResponse(responseCode = "403", description = "Only those who write reports"),
    @ApiResponse(responseCode = "404", description = "Study not found"),
    @ApiResponse(responseCode = "423", description = "Another user is editing the report; the message names them"),
  })
  @PutMapping("/lock")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST')")
  public ResponseEntity<ReportLockDto> claimLock(@PathVariable UUID studyId) {
    return ResponseEntity.ok(locks.claim(studyId, currentUserId()));
  }

  @Operation(summary = "Finish editing the report",
      description = "Frees the report for others. Does nothing when the caller does not hold it.")
  @ApiResponses({
    @ApiResponse(responseCode = "204", description = "Released"),
    @ApiResponse(responseCode = "403", description = "Only those who write reports"),
  })
  @DeleteMapping("/lock")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST')")
  public ResponseEntity<Void> releaseLock(@PathVariable UUID studyId) {
    locks.release(studyId, currentUserId());
    return ResponseEntity.noContent().build();
  }

  @Operation(summary = "Download signed report as PDF",
      description = "Returns the report as a PDF file. The report must be SIGNED. "
          + "`inline=true` asks the browser to display it (used for printing) instead of saving it. "
          + "Every download is recorded in the audit log (REPORT_PDF_DOWNLOADED / REPORT_PDF_PRINTED).")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "PDF file"),
    @ApiResponse(responseCode = "400", description = "Report is not signed yet"),
    @ApiResponse(responseCode = "404", description = "No report for this study, or not one of the signed-in doctor's patients"),
  })
  @GetMapping(value = "/pdf", produces = "application/pdf")
  public ResponseEntity<byte[]> downloadPdf(
      @PathVariable UUID studyId,
      @RequestParam(defaultValue = "false") boolean inline,
      HttpServletRequest request) {
    access.requireStudy(studyId);
    byte[] pdf = reportService.generatePdf(
        studyId, pdfService, currentUserId(), inline, ClientInfo.ip(request), ClientInfo.userAgent(request));
    String filename = "report-" + studyId + ".pdf";
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.APPLICATION_PDF);
    headers.setContentDisposition(inline
        ? ContentDisposition.inline().filename(filename).build()
        : ContentDisposition.attachment().filename(filename).build());
    headers.setCacheControl(CacheControl.noStore());
    return ResponseEntity.ok().headers(headers).body(pdf);
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

package mnh.mri.critical;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import mnh.mri.study.access.StudyAccessPolicy;
import mnh.mri.critical.dto.CriticalDtos.CancelRequest;
import mnh.mri.critical.dto.CriticalDtos.CriticalResultDto;
import mnh.mri.critical.dto.CriticalDtos.FlagRequest;
import mnh.mri.critical.dto.CriticalDtos.FlagResult;
import mnh.mri.critical.dto.CriticalDtos.LinkAckRequest;
import mnh.mri.critical.dto.CriticalDtos.LinkView;
import mnh.mri.critical.dto.CriticalDtos.Summary;
import mnh.mri.critical.dto.CriticalDtos.VerbalAckRequest;
import mnh.mri.critical.entity.CriticalStatus;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@RestController
@Tag(name = "Critical Results", description = "Closed-loop communication of critical imaging findings")
public class CriticalResultController {

  private final CriticalResultService service;

  private final StudyAccessPolicy access;

  public CriticalResultController(CriticalResultService service, StudyAccessPolicy access) {
    this.service = service;
    this.access = access;
  }

  @Operation(summary = "Flag a critical result on a study",
      description = "Emails the clinician a single-use acknowledgement link. The response says whether the "
          + "clinician was actually notified; if not, phone them and document the call. Audited.")
  @ApiResponses({
      @ApiResponse(responseCode = "201", description = "Flagged (check 'notified')"),
      @ApiResponse(responseCode = "400", description = "Validation error"),
      @ApiResponse(responseCode = "404", description = "Study not found"),
  })
  @SecurityRequirement(name = "bearerAuth")
  @PostMapping("/api/v1/studies/{studyId}/critical-results")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public ResponseEntity<FlagResult> flag(@PathVariable UUID studyId, @Valid @RequestBody FlagRequest req) {
    return ResponseEntity.status(HttpStatus.CREATED).body(service.flag(studyId, req, currentUserId()));
  }

  @Operation(summary = "Critical results of a study", description = "With their full communication record.")
  @ApiResponses({ @ApiResponse(responseCode = "200", description = "Results, newest first") })
  @SecurityRequirement(name = "bearerAuth")
  @GetMapping("/api/v1/studies/{studyId}/critical-results")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD', 'TECHNICIAN', 'CLINICIAN')")
  public List<CriticalResultDto> forStudy(@PathVariable UUID studyId) {
    access.requireStudy(studyId);
    return service.forStudy(studyId);
  }

  @Operation(summary = "List critical results",
      description = "By status (OPEN, ACKNOWLEDGED, CANCELLED); without a status, everything from the last 30 days.")
  @ApiResponses({ @ApiResponse(responseCode = "200", description = "Results (open ones by due time)") })
  @SecurityRequirement(name = "bearerAuth")
  @GetMapping("/api/v1/critical-results")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public List<CriticalResultDto> list(@Parameter(description = "OPEN, ACKNOWLEDGED or CANCELLED")
      @RequestParam(required = false) CriticalStatus status) {
    return service.list(status);
  }

  @Operation(summary = "Open and overdue counts", description = "For the shell badge and monitoring.")
  @ApiResponses({ @ApiResponse(responseCode = "200", description = "Counts") })
  @SecurityRequirement(name = "bearerAuth")
  @GetMapping("/api/v1/critical-results/summary")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public Summary summary() {
    return service.summary();
  }

  @Operation(summary = "One critical result with its communication record")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Result"),
      @ApiResponse(responseCode = "404", description = "Not found"),
  })
  @SecurityRequirement(name = "bearerAuth")
  @GetMapping("/api/v1/critical-results/{id}")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public CriticalResultDto detail(@PathVariable UUID id) {
    return service.detail(id);
  }

  @Operation(summary = "Document direct communication (phone / in person)",
      description = "Closes the loop. The clinician must have read the finding back. Audited.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Acknowledged"),
      @ApiResponse(responseCode = "400", description = "Read-back not confirmed"),
      @ApiResponse(responseCode = "409", description = "Already acknowledged or cancelled"),
  })
  @SecurityRequirement(name = "bearerAuth")
  @PostMapping("/api/v1/critical-results/{id}/verbal-acknowledgement")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public CriticalResultDto verbal(@PathVariable UUID id, @Valid @RequestBody VerbalAckRequest req) {
    return service.documentVerbal(id, req, currentUserId());
  }

  @Operation(summary = "Cancel a critical result flagged in error", description = "Reason required. Audited.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Cancelled"),
      @ApiResponse(responseCode = "409", description = "Already acknowledged or cancelled"),
  })
  @SecurityRequirement(name = "bearerAuth")
  @PostMapping("/api/v1/critical-results/{id}/cancel")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public CriticalResultDto cancel(@PathVariable UUID id, @Valid @RequestBody CancelRequest req) {
    return service.cancel(id, req.reason(), currentUserId());
  }

  // ── Public: opened from the emailed link (the token is the authorisation) ──

  @Operation(summary = "View a critical result from the emailed link",
      description = "No login: the 256-bit single-use token in the link is the authorisation. Expires after 7 days.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "The finding to acknowledge"),
      @ApiResponse(responseCode = "404", description = "Invalid link"),
      @ApiResponse(responseCode = "410", description = "Link expired"),
  })
  @GetMapping("/api/v1/public/critical-results/acknowledge")
  public LinkView viewByLink(@RequestParam String token) {
    return service.viewByToken(token);
  }

  @Operation(summary = "Acknowledge a critical result from the emailed link",
      description = "Closes the loop. Acknowledging twice is harmless (returns the first acknowledgement).")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Acknowledged"),
      @ApiResponse(responseCode = "404", description = "Invalid link"),
      @ApiResponse(responseCode = "410", description = "Link expired"),
  })
  @PostMapping("/api/v1/public/critical-results/acknowledge")
  public LinkView acknowledgeByLink(@Valid @RequestBody LinkAckRequest req) {
    return service.acknowledgeByLink(req.token(), req.acknowledgedBy());
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

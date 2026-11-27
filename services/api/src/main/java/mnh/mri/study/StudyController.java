package mnh.mri.study;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.Collection;
import java.util.UUID;
import mnh.mri.study.dto.ScanStartedRequest;
import mnh.mri.study.dto.StudyCreateDto;
import mnh.mri.study.dto.StudyDetailDto;
import mnh.mri.study.dto.StudySummaryDto;
import mnh.mri.study.entity.StudyPriority;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.web.PageableDefault;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/studies")
@Tag(name = "Studies", description = "MRI study worklist and management")
@SecurityRequirement(name = "bearerAuth")
public class StudyController {

  private final StudyService studyService;

  public StudyController(StudyService studyService) {
    this.studyService = studyService;
  }

  @Operation(
      summary = "Get worklist",
      description =
          "Paginated, filterable list of studies. CLINICIAN role sees only their assigned patients. "
          + "fromDate/toDate are ISO-8601 dates (YYYY-MM-DD, UTC inclusive range).")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Worklist page"),
    @ApiResponse(responseCode = "401", description = "Unauthenticated"),
  })
  @GetMapping
  public ResponseEntity<Page<StudySummaryDto>> getWorklist(
      @RequestParam(required = false) String status,
      @RequestParam(required = false) String modality,
      @RequestParam(required = false) String q,
      @RequestParam(required = false) String priority,
      @RequestParam(required = false) UUID departmentId,
      @RequestParam(required = false) String patientId,
      @RequestParam(required = false) String fromDate,
      @RequestParam(required = false) String toDate,
      @PageableDefault(size = 25, sort = "receivedAt", direction = Sort.Direction.DESC) Pageable pageable,
      Authentication authentication) {

    UUID userId = (UUID) authentication.getPrincipal();
    boolean clinicianOnly = hasRole(authentication.getAuthorities(), "ROLE_CLINICIAN")
        && !hasRole(authentication.getAuthorities(), "ROLE_ADMIN")
        && !hasRole(authentication.getAuthorities(), "ROLE_RADIOLOGIST")
        && !hasRole(authentication.getAuthorities(), "ROLE_TECHNICIAN");

    return ResponseEntity.ok(
        studyService.getWorklist(status, modality, q, priority, departmentId, patientId, fromDate, toDate, userId, clinicianOnly, pageable));
  }

  @Operation(summary = "Get study detail", description = "Full study with series list and FHIR status")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Study detail"),
    @ApiResponse(responseCode = "404", description = "Study not found"),
  })
  @GetMapping("/{id}")
  public ResponseEntity<StudyDetailDto> getStudy(@PathVariable UUID id) {
    return ResponseEntity.ok(studyService.getStudy(id));
  }

  @Operation(summary = "Register study", description = "Create a study record manually. Idempotent on orthancId.")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Study created"),
    @ApiResponse(responseCode = "409", description = "Study with this orthancId already exists"),
  })
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public ResponseEntity<StudySummaryDto> createStudy(@Valid @RequestBody StudyCreateDto dto) {
    return ResponseEntity.status(HttpStatus.CREATED).body(studyService.createStudy(dto));
  }

  @Operation(summary = "Set study priority", description = "STAT/URGENT/ROUTINE — broadcasts SSE event to connected clients")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Priority updated"),
    @ApiResponse(responseCode = "404", description = "Study not found"),
  })
  @PatchMapping("/{id}/priority")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN')")
  public ResponseEntity<StudySummaryDto> setPriority(
      @PathVariable UUID id, @RequestParam StudyPriority priority) {
    return ResponseEntity.ok(studyService.setPriority(id, priority));
  }

  @Operation(summary = "Soft-delete study", description = "Hides the study from worklist; reversible. Admin only.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Study soft-deleted"),
    @ApiResponse(responseCode = "404", description = "Study not found"),
  })
  @PostMapping("/{id}/soft-delete")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<StudySummaryDto> softDelete(@PathVariable UUID id) {
    return ResponseEntity.ok(studyService.softDelete(id));
  }

  @Operation(summary = "Restore soft-deleted study")
  @PostMapping("/{id}/restore")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<StudySummaryDto> restore(@PathVariable UUID id) {
    return ResponseEntity.ok(studyService.restore(id));
  }

  @Operation(
      summary = "Delete study",
      description = "Permanently deletes a study, its series, analysis jobs, reports, and Orthanc DICOM images. Admin only.")
  @ApiResponses({
    @ApiResponse(responseCode = "204", description = "Study and DICOM images deleted"),
    @ApiResponse(responseCode = "401", description = "Unauthenticated"),
    @ApiResponse(responseCode = "403", description = "Forbidden (Admin role required)"),
    @ApiResponse(responseCode = "404", description = "Study not found"),
  })
  @DeleteMapping("/{id}")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<Void> deleteStudy(@PathVariable UUID id) {
    studyService.deleteStudy(id);
    return ResponseEntity.noContent().build();
  }

  @Operation(
      summary = "Scanner scan-started notification",
      description = "Called by the modality (or MPPS adapter) when scanning begins. "
          + "Flips the study status to IN_PROGRESS only for the matching modality, "
          + "without blocking other modalities' workflows.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Status updated to IN_PROGRESS"),
    @ApiResponse(responseCode = "404", description = "Study not found for given accession number"),
    @ApiResponse(responseCode = "409", description = "Modality mismatch or status transition not allowed"),
  })
  @PostMapping("/scan-started")
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public ResponseEntity<StudySummaryDto> scanStarted(@Valid @RequestBody ScanStartedRequest request) {
    return ResponseEntity.ok(studyService.markScanStarted(request.accessionNumber(), request.modality()));
  }

  private boolean hasRole(Collection<? extends GrantedAuthority> authorities, String role) {
    return authorities.stream().anyMatch(a -> role.equals(a.getAuthority()));
  }
}

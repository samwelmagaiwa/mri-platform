package mnh.mri.mwl;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import mnh.mri.mwl.dto.CancelWorklistEntryRequest;
import mnh.mri.mwl.dto.CreateWorklistEntryRequest;
import mnh.mri.mwl.dto.WorklistEntryDto;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/scanner-worklist")
@Tag(name = "Scanner Worklist (MWL)",
    description = "Examinations offered to scanners through the DICOM Modality Worklist")
@SecurityRequirement(name = "bearerAuth")
public class ScannerWorklistController {

  private final WorklistEntryService service;
  private final WorklistSyncJob syncJob;

  public ScannerWorklistController(WorklistEntryService service, WorklistSyncJob syncJob) {
    this.service = service;
    this.syncJob = syncJob;
  }

  @Operation(summary = "List booked examinations for a day",
      description = "All worklist entries scheduled on the given day (hospital time zone), any status.")
  @ApiResponses({ @ApiResponse(responseCode = "200", description = "Entries ordered by scheduled time") })
  @GetMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN', 'RADIOLOGIST')")
  public ResponseEntity<List<WorklistEntryDto>> list(
      @Parameter(description = "Day (yyyy-MM-dd); defaults to today")
          @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate day) {
    return ResponseEntity.ok(service.listForDay(day));
  }

  @Operation(summary = "Book an examination",
      description = "Creates a worklist entry with a new accession number and StudyInstanceUID. "
          + "It becomes visible to scanners within about 30 seconds. Audited.")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Entry booked"),
    @ApiResponse(responseCode = "400", description = "Invalid patient ID, name, modality or AE title"),
  })
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public ResponseEntity<WorklistEntryDto> create(@Valid @RequestBody CreateWorklistEntryRequest request) {
    return ResponseEntity.status(HttpStatus.CREATED).body(service.create(request, currentUserId()));
  }

  @Operation(summary = "Cancel a booked examination",
      description = "Withdraws it from the scanners. A reason is required and audited.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Entry cancelled"),
    @ApiResponse(responseCode = "404", description = "Entry not found"),
    @ApiResponse(responseCode = "409", description = "Entry is already completed, cancelled or expired"),
  })
  @PostMapping("/{id}/cancel")
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public ResponseEntity<WorklistEntryDto> cancel(
      @PathVariable UUID id, @Valid @RequestBody CancelWorklistEntryRequest request) {
    return ResponseEntity.ok(service.cancel(id, request.reason(), currentUserId()));
  }

  @Operation(summary = "Synchronise with the scanner worklist now",
      description = "Runs the import / publish / complete / withdraw cycle immediately instead of "
          + "waiting for the next scheduled run (every 30 seconds).")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Summary of what changed"),
    @ApiResponse(responseCode = "503", description = "Orthanc unreachable"),
  })
  @PostMapping("/sync")
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public ResponseEntity<WorklistSyncJob.Result> syncNow() {
    try {
      return ResponseEntity.ok(syncJob.sync());
    } catch (RestClientException e) {
      throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "PACS (Orthanc) is not reachable");
    }
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

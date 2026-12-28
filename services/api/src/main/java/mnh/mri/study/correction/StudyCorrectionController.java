package mnh.mri.study.correction;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import mnh.mri.study.correction.dto.CorrectionDtos.CorrectPatientRequest;
import mnh.mri.study.correction.dto.CorrectionDtos.CorrectionDto;
import mnh.mri.study.correction.dto.CorrectionDtos.CorrectionResult;
import mnh.mri.study.correction.dto.CorrectionDtos.MergeRequest;
import mnh.mri.study.correction.dto.CorrectionDtos.SplitRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/studies/{studyId}/corrections")
@Tag(name = "Study Corrections",
    description = "Correct the patient on stored images, merge or split studies — with full before/after history")
@SecurityRequirement(name = "bearerAuth")
public class StudyCorrectionController {

  private final StudyCorrectionService service;

  public StudyCorrectionController(StudyCorrectionService service) {
    this.service = service;
  }

  @Operation(summary = "Correct the patient on a study",
      description = "Rewrites patient ID, name (and optionally birth date and sex) on every image. "
          + "DICOM UIDs are kept. Refused if the report is signed or AI analysis is running. "
          + "A reason is required; the before/after values are recorded and audited.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Corrected"),
      @ApiResponse(responseCode = "400", description = "Invalid patient ID or name"),
      @ApiResponse(responseCode = "404", description = "Study not found"),
      @ApiResponse(responseCode = "409", description = "Signed report, AI running, or no images"),
      @ApiResponse(responseCode = "502", description = "The PACS could not apply it (recorded as FAILED)"),
  })
  @PostMapping("/patient")
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public CorrectionResult correctPatient(@PathVariable UUID studyId, @Valid @RequestBody CorrectPatientRequest req) {
    return service.correctPatient(studyId, req, currentUserId());
  }

  @Operation(summary = "Merge another study into this one",
      description = "Moves every series of the source study into this study (they take this study's patient). "
          + "The source record is retired. Refused if either has a signed report or the source has any report.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Merged"),
      @ApiResponse(responseCode = "404", description = "Study not found"),
      @ApiResponse(responseCode = "409", description = "Report present, AI running, or no images"),
      @ApiResponse(responseCode = "502", description = "The PACS could not merge (recorded as FAILED)"),
  })
  @PostMapping("/merge")
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public CorrectionResult merge(@PathVariable UUID studyId, @Valid @RequestBody MergeRequest req) {
    return service.merge(studyId, req.sourceStudyId(), req.reason(), currentUserId());
  }

  @Operation(summary = "Split series off into a new study",
      description = "Moves the chosen series into a new study, which appears on the worklist immediately.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Split"),
      @ApiResponse(responseCode = "400", description = "Series not in this study, or all series chosen"),
      @ApiResponse(responseCode = "409", description = "Signed report, AI running, or no images"),
      @ApiResponse(responseCode = "502", description = "The PACS could not split (recorded as FAILED)"),
  })
  @PostMapping("/split")
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public CorrectionResult split(@PathVariable UUID studyId, @Valid @RequestBody SplitRequest req) {
    return service.split(studyId, req.seriesIds(), req.reason(), currentUserId());
  }

  @Operation(summary = "Correction history of a study",
      description = "Every correction, merge and split involving this study, newest first, with values before and after.")
  @ApiResponses({ @ApiResponse(responseCode = "200", description = "History") })
  @GetMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public List<CorrectionDto> history(@PathVariable UUID studyId) {
    return service.history(studyId);
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

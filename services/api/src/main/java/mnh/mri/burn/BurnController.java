package mnh.mri.burn;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.UUID;
import mnh.mri.dicomnode.RemoteCopyService;
import mnh.mri.burn.dto.BurnDtos.BurnJobDto;
import mnh.mri.burn.dto.BurnDtos.BurnPlanDto;
import mnh.mri.burn.dto.BurnDtos.StartBurnRequest;
import mnh.mri.common.ClientInfo;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Same roles as identifiable DICOM download (StudyDownloadController): a disc is identifiable data. */
@Tag(name = "Disc Burning", description = "Burn a study to a patient CD/DVD (DICOMDIR, verified after writing)")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1")
@PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN')")
public class BurnController {

  private final BurnJobService service;

  private final RemoteCopyService copies;

  public BurnController(BurnJobService service, RemoteCopyService copies) {
    this.service = service;
    this.copies = copies;
  }

  @Operation(summary = "Check whether a study can be burned",
      description = "Burner availability and drives, estimated disc space, which media the study fits on, "
          + "and the study's running burn if there is one.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Burn plan",
          content = @Content(schema = @Schema(implementation = BurnPlanDto.class))),
      @ApiResponse(responseCode = "403", description = "Role may not export identifiable images"),
      @ApiResponse(responseCode = "404", description = "Study not found"),
      @ApiResponse(responseCode = "409", description = "Study is deleted or not yet in the PACS"),
      @ApiResponse(responseCode = "502", description = "PACS did not answer"),
  })
  @GetMapping("/studies/{studyId}/burn/plan")
  public BurnPlanDto plan(@PathVariable UUID studyId, @AuthenticationPrincipal UUID userId) {
    copies.ensureStudy(studyId, userId);
    return service.plan(studyId);
  }

  @Operation(summary = "Start burning a study to disc",
      description = "Creates a burn job (PREPARING → WRITING → VERIFYING → DONE) and returns it at once; "
          + "poll GET /burn-jobs/{jobId} for progress. The signed report is burned as REPORT.PDF; if the "
          + "report is not signed, the request must set withoutReport=true. Audited as STUDY_BURN_REQUESTED "
          + "(and REPORT_PDF_BURNED when the report is on the disc).")
  @ApiResponses({
      @ApiResponse(responseCode = "202", description = "Burn job accepted",
          content = @Content(schema = @Schema(implementation = BurnJobDto.class))),
      @ApiResponse(responseCode = "400", description = "Unknown drive or invalid body"),
      @ApiResponse(responseCode = "403", description = "Role may not export identifiable images"),
      @ApiResponse(responseCode = "404", description = "Study not found"),
      @ApiResponse(responseCode = "409",
          description = "Drive busy, study deleted / not in the PACS, or report not signed and withoutReport not set"),
      @ApiResponse(responseCode = "422", description = "Study does not fit on the chosen media"),
      @ApiResponse(responseCode = "503", description = "No disc burner configured, or the burn station is offline"),
      @ApiResponse(responseCode = "507", description = "Not enough staging space on the server"),
  })
  @PostMapping("/studies/{studyId}/burn")
  public ResponseEntity<BurnJobDto> start(@PathVariable UUID studyId, @Valid @RequestBody StartBurnRequest req,
      @AuthenticationPrincipal UUID userId, HttpServletRequest http) {
    copies.ensureStudy(studyId, userId);
    return ResponseEntity.status(HttpStatus.ACCEPTED)
        .body(service.start(studyId, req, userId, ClientInfo.ip(http), ClientInfo.userAgent(http)));
  }

  @Operation(summary = "Get a burn job's stage and progress")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Burn job",
          content = @Content(schema = @Schema(implementation = BurnJobDto.class))),
      @ApiResponse(responseCode = "404", description = "Burn job not found"),
  })
  @GetMapping("/burn-jobs/{jobId}")
  public BurnJobDto get(@PathVariable UUID jobId) {
    return service.get(jobId);
  }

  @Operation(summary = "Check the drive again for a blank disc",
      description = "While a burn is WAITING_FOR_DISC, asks the drive to look again now (the operator has "
          + "inserted the disc). The drive is also re-checked every few seconds on its own.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Re-check requested",
          content = @Content(schema = @Schema(implementation = BurnJobDto.class))),
      @ApiResponse(responseCode = "404", description = "Burn job not found"),
      @ApiResponse(responseCode = "409", description = "The burn is not waiting for a disc"),
  })
  @PostMapping("/burn-jobs/{jobId}/recheck")
  public BurnJobDto recheck(@PathVariable UUID jobId) {
    return service.recheck(jobId);
  }

  @Operation(summary = "Cancel a running burn",
      description = "The job stops at the next safe point and ends CANCELLED. Cancelling while writing "
          + "leaves an unusable disc. Audited as STUDY_BURN_CANCEL_REQUESTED.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Cancellation requested",
          content = @Content(schema = @Schema(implementation = BurnJobDto.class))),
      @ApiResponse(responseCode = "404", description = "Burn job not found"),
      @ApiResponse(responseCode = "409", description = "Burn already finished"),
  })
  @PostMapping("/burn-jobs/{jobId}/cancel")
  public BurnJobDto cancel(@PathVariable UUID jobId, @AuthenticationPrincipal UUID userId,
      HttpServletRequest http) {
    return service.cancel(jobId, userId, ClientInfo.ip(http), ClientInfo.userAgent(http));
  }
}

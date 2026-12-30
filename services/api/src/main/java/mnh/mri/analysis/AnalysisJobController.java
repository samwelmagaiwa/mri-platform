package mnh.mri.analysis;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.UUID;
import mnh.mri.dicomnode.RemoteCopyService;
import mnh.mri.study.access.StudyAccessPolicy;
import mnh.mri.aimodel.AiModelService;
import mnh.mri.aimodel.dto.AiPlanDto;
import mnh.mri.analysis.dto.AnalysisJobDto;
import mnh.mri.analysis.dto.SuggestedRegionDto;
import mnh.mri.analysis.dto.TriggerAnalysisRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/studies/{studyId}/analysis")
@Tag(name = "Analysis Jobs", description = "AI inference job lifecycle and suggested region retrieval")
@SecurityRequirement(name = "bearerAuth")
public class AnalysisJobController {
  private final StudyAccessPolicy access;

  private final AnalysisJobService service;
  private final AiModelService aiModelService;
  private final RemoteCopyService copies;

  public AnalysisJobController(AnalysisJobService service, AiModelService aiModelService, StudyAccessPolicy access,
      RemoteCopyService copies) {
    this.copies = copies;
    this.access = access;
    this.service = service;
    this.aiModelService = aiModelService;
  }

  @Operation(
      summary = "Trigger AI analysis",
      description = "Submits the study to the MONAI inference service with the chosen AI models "
          + "(or every switched-on model when none are given). Models switched off by an "
          + "administrator are refused. An APPROVED model version must exist. "
          + "AI output is advisory only — radiologist must confirm all findings (FR-034).")
  @ApiResponses({
    @ApiResponse(responseCode = "202", description = "Analysis job created and queued"),
    @ApiResponse(responseCode = "400", description = "Unknown AI model id"),
    @ApiResponse(responseCode = "404", description = "Study not found"),
    @ApiResponse(responseCode = "409",
        description = "Study status does not allow analysis, or a requested model is switched off"),
    @ApiResponse(responseCode = "422", description = "No APPROVED model version available"),
  })
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST')")
  public ResponseEntity<AnalysisJobDto> triggerAnalysis(
      @PathVariable UUID studyId,
      @RequestBody(required = false) TriggerAnalysisRequest request) {
    copies.ensureStudy(studyId, currentUserId());
    return ResponseEntity.status(HttpStatus.ACCEPTED)
        .body(service.triggerAnalysis(studyId, currentUserId(),
            request != null ? request.models() : null));
  }

  @Operation(
      summary = "AI models available for this study",
      description = "Models that fit the study (decided by the inference service from its DICOM "
          + "tags) and are switched on. Switched-off models are not listed; 'reason' explains "
          + "when nothing can run.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Runnable AI models for the study"),
    @ApiResponse(responseCode = "404", description = "Study not found"),
    @ApiResponse(responseCode = "503", description = "AI service unreachable"),
  })
  @GetMapping("/models")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST')")
  public ResponseEntity<AiPlanDto> availableModels(@PathVariable UUID studyId) {
    copies.ensureStudy(studyId, currentUserId());
    return ResponseEntity.ok(aiModelService.planForStudy(studyId));
  }

  @Operation(
      summary = "Get latest analysis job for a study",
      description = "Returns the most recent analysis job and its status.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Analysis job details"),
    @ApiResponse(responseCode = "404", description = "No analysis job found for this study"),
  })
  @GetMapping("/latest")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'CLINICIAN')")
  public ResponseEntity<AnalysisJobDto> getLatestJob(@PathVariable UUID studyId) {
    access.requireStudy(studyId);
    return ResponseEntity.ok(service.getLatestJob(studyId));
  }

  @Operation(
      summary = "List suggested regions for an analysis job",
      description = "Returns all AI-suggested regions with their label, confidence, geometry, "
          + "and review status (PENDING / ACCEPTED / EDITED / REJECTED). "
          + "All regions are ADVISORY — the radiologist must review each one.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Suggested regions list"),
    @ApiResponse(responseCode = "404", description = "Analysis job not found"),
  })
  @GetMapping("/{jobId}/regions")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'CLINICIAN')")
  public ResponseEntity<List<SuggestedRegionDto>> getRegions(
      @PathVariable UUID studyId,
      @PathVariable UUID jobId) {
    access.requireStudy(studyId);
    return ResponseEntity.ok(service.getRegions(studyId, jobId));
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

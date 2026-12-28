package mnh.mri.analysis;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.UUID;
import mnh.mri.analysis.dto.ReviewRegionRequest;
import mnh.mri.analysis.dto.SuggestedRegionDto;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/regions")
@Tag(name = "Region Review",
    description = "Radiologist accept / edit / reject of AI-suggested regions. "
        + "All decisions are advisory and do not modify report content (T3-09, T3-10).")
@SecurityRequirement(name = "bearerAuth")
public class RegionReviewController {

  private final RegionReviewService service;

  public RegionReviewController(RegionReviewService service) {
    this.service = service;
  }

  @Operation(
      summary = "Review an AI-suggested region",
      description = "Records the radiologist's decision on a region: ACCEPTED, EDITED, or REJECTED. "
          + "EDITED requires the corrected geometry in editedGeometry. "
          + "This is advisory only — it does not alter the report (FR-034).")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Region reviewed"),
    @ApiResponse(responseCode = "400", description = "Invalid decision or missing editedGeometry for EDITED"),
    @ApiResponse(responseCode = "404", description = "Region not found"),
    @ApiResponse(responseCode = "403", description = "Insufficient role"),
  })
  @PatchMapping("/{regionId}/review")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public ResponseEntity<SuggestedRegionDto> review(
      @PathVariable UUID regionId,
      @Valid @RequestBody ReviewRegionRequest request) {
    return ResponseEntity.ok(
        service.review(regionId, request.decision(), request.editedGeometry(), currentUserId()));
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

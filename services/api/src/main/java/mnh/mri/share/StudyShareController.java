package mnh.mri.share;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.UUID;
import mnh.mri.share.StudyShareLinkService.ShareLinkDto;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@Tag(name = "Share Links", description = "Time-limited study share links for clinicians")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/studies/{studyId}/share-links")
public class StudyShareController {

  private final StudyShareLinkService shareService;

  public StudyShareController(StudyShareLinkService shareService) {
    this.shareService = shareService;
  }

  @Operation(summary = "Create a 72-hour read-only share link for a study")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Share link created — token shown once"),
    @ApiResponse(responseCode = "404", description = "Study not found"),
  })
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD', 'TECHNICIAN')")
  public ResponseEntity<ShareLinkDto> create(@PathVariable UUID studyId) {
    UUID userId = (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
    return ResponseEntity.status(HttpStatus.CREATED).body(shareService.create(studyId, userId));
  }

  @Operation(summary = "List share links for a study")
  @GetMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD', 'TECHNICIAN')")
  public ResponseEntity<List<ShareLinkDto>> list(@PathVariable UUID studyId) {
    return ResponseEntity.ok(shareService.listByStudy(studyId));
  }

  @Operation(summary = "Revoke a share link")
  @DeleteMapping("/{linkId}")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD', 'TECHNICIAN')")
  public ResponseEntity<Void> revoke(@PathVariable UUID studyId, @PathVariable UUID linkId) {
    UUID userId = (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
    shareService.revoke(linkId, userId);
    return ResponseEntity.noContent().build();
  }
}

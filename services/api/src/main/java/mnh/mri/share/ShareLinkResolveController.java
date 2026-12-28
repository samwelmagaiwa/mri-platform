package mnh.mri.share;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Where a share link ({@code /share/<token>}) is opened. The recipient signs in first, then the web app posts the
 * token here to learn which study it is for. The token travels in the body, not the URL, so it stays out of access logs.
 */
@Tag(name = "Share Links", description = "Time-limited study share links for clinicians")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/share-links")
public class ShareLinkResolveController {

  private final StudyShareLinkService shareService;

  public ShareLinkResolveController(StudyShareLinkService shareService) {
    this.shareService = shareService;
  }

  /** The token as the API issues it: URL-safe Base64, no padding. */
  public record ResolveRequest(
      @NotBlank @Size(max = 128) @Pattern(regexp = "[A-Za-z0-9_-]+", message = "must be a share token") String token) {}

  public record ResolvedShare(UUID studyId) {}

  @Operation(
      summary = "Open a share link",
      description = "Resolves a share-link token to the study it was issued for, for a signed-in user. "
          + "The link is a shortcut, not a permission: the study is then read through the normal study API.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "The study the link points to"),
    @ApiResponse(responseCode = "400", description = "Not a share token"),
    @ApiResponse(responseCode = "401", description = "Not signed in"),
    @ApiResponse(responseCode = "403", description = "Role may not read studies"),
    @ApiResponse(responseCode = "404", description = "Unknown link"),
    @ApiResponse(responseCode = "410", description = "Link expired or revoked"),
  })
  @PostMapping("/resolve")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD', 'TECHNICIAN', 'CLINICIAN')")
  public ResponseEntity<ResolvedShare> resolve(@Valid @RequestBody ResolveRequest request) {
    UUID userId = (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
    return ResponseEntity.ok(new ResolvedShare(shareService.resolve(request.token(), userId)));
  }
}

package mnh.mri.peerreview;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import mnh.mri.peerreview.dto.CompletePeerReviewRequest;
import mnh.mri.peerreview.dto.PeerReviewDto;
import mnh.mri.peerreview.dto.RequestPeerReviewRequest;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/peer-reviews")
@Tag(name = "Peer Review", description = "Double-read workflow: request and complete a second radiologist review of a signed report")
@SecurityRequirement(name = "bearerAuth")
public class PeerReviewController {

  private final PeerReviewService service;

  public PeerReviewController(PeerReviewService service) {
    this.service = service;
  }

  @Operation(summary = "List all pending peer reviews (admin / HOD view)")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "List of pending reviews"),
  })
  @GetMapping("/pending")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGY_HOD')")
  public List<PeerReviewDto> listPending() {
    return service.listPending();
  }

  @Operation(summary = "List peer reviews assigned to me")
  @ApiResponse(responseCode = "200", description = "My pending reviews")
  @GetMapping("/my")
  @PreAuthorize("hasAnyRole('RADIOLOGIST', 'RADIOLOGY_HOD', 'ADMIN')")
  public List<PeerReviewDto> listMine(@AuthenticationPrincipal UUID userId) {
    return service.listMyPending(userId);
  }

  @Operation(summary = "Get peer review for a report")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Peer review"),
    @ApiResponse(responseCode = "404", description = "No peer review exists for this report"),
  })
  @GetMapping("/by-report/{reportId}")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public PeerReviewDto getForReport(@PathVariable UUID reportId) {
    return service.getForReport(reportId);
  }

  @Operation(summary = "Request a peer review for a signed report")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Peer review requested"),
    @ApiResponse(responseCode = "409", description = "Peer review already exists for this report"),
    @ApiResponse(responseCode = "422", description = "Report is not yet signed"),
  })
  @PostMapping("/reports/{reportId}")
  @ResponseStatus(HttpStatus.CREATED)
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGY_HOD', 'RADIOLOGIST')")
  public PeerReviewDto request(
      @PathVariable UUID reportId,
      @RequestBody RequestPeerReviewRequest req,
      @AuthenticationPrincipal UUID userId,
      HttpServletRequest httpRequest) {
    return service.request(reportId, req, userId, ip(httpRequest), httpRequest.getHeader("User-Agent"));
  }

  @Operation(summary = "Complete a peer review (AGREED or DISAGREED)")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Review completed"),
    @ApiResponse(responseCode = "403", description = "Not the assigned reviewer"),
    @ApiResponse(responseCode = "409", description = "Review already completed"),
  })
  @PatchMapping("/{reviewId}/complete")
  @PreAuthorize("hasAnyRole('RADIOLOGIST', 'RADIOLOGY_HOD', 'ADMIN')")
  public PeerReviewDto complete(
      @PathVariable UUID reviewId,
      @Valid @RequestBody CompletePeerReviewRequest req,
      @AuthenticationPrincipal UUID userId,
      HttpServletRequest httpRequest) {
    return service.complete(reviewId, req, userId, ip(httpRequest), httpRequest.getHeader("User-Agent"));
  }

  private String ip(HttpServletRequest r) {
    String real = r.getHeader("X-Real-IP");
    if (real != null && !real.isBlank()) return real.trim();
    String xff = r.getHeader("X-Forwarded-For");
    if (xff != null && !xff.isBlank()) {
      String[] h = xff.split(",");
      return h[h.length - 1].trim();
    }
    return r.getRemoteAddr();
  }
}

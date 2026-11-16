package mnh.mri.research;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@Tag(name = "Research Export", description = "De-identified dataset export with admin approval workflow")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/research-exports")
public class ResearchExportController {

  private final ResearchExportRepository repo;

  public ResearchExportController(ResearchExportRepository repo) {
    this.repo = repo;
  }

  @Operation(summary = "Submit a research export request")
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'ML_ENGINEER', 'RADIOLOGIST')")
  public ResponseEntity<ResearchExportRequest> submit(@Valid @RequestBody ExportRequest req) {
    UUID userId = currentUserId();
    ResearchExportRequest r = new ResearchExportRequest();
    r.setRequesterId(userId);
    r.setStudyIds(req.studyIds());
    r.setPurpose(req.purpose());
    return ResponseEntity.status(HttpStatus.CREATED).body(repo.save(r));
  }

  @Operation(summary = "List my export requests")
  @GetMapping("/mine")
  public ResponseEntity<List<ResearchExportRequest>> mine() {
    return ResponseEntity.ok(repo.findByRequesterId(currentUserId(), Sort.by("createdAt").descending()));
  }

  @Operation(summary = "List all pending requests (admin only)")
  @GetMapping("/pending")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<List<ResearchExportRequest>> pending() {
    return ResponseEntity.ok(repo.findByStatus(ResearchExportRequest.Status.PENDING, Sort.by("createdAt").ascending()));
  }

  @Operation(summary = "Approve or reject export request (admin only)")
  @PatchMapping("/{id}/review")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<ResearchExportRequest> review(
      @PathVariable UUID id, @RequestParam boolean approve) {
    ResearchExportRequest r = repo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Request not found"));
    if (r.getStatus() != ResearchExportRequest.Status.PENDING) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Request already reviewed");
    }
    r.setStatus(approve ? ResearchExportRequest.Status.APPROVED : ResearchExportRequest.Status.REJECTED);
    r.setReviewedBy(currentUserId());
    r.setReviewedAt(Instant.now());
    return ResponseEntity.ok(repo.save(r));
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }

  public record ExportRequest(@NotEmpty UUID[] studyIds, @NotBlank String purpose) {}
}

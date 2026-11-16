package mnh.mri.report.template;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@Tag(name = "Report Templates", description = "Reusable report templates managed by admins")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/report-templates")
public class ReportTemplateController {

  private final ReportTemplateService service;

  public ReportTemplateController(ReportTemplateService service) {
    this.service = service;
  }

  @Operation(summary = "List all templates")
  @ApiResponse(responseCode = "200", description = "Template list")
  @GetMapping
  public ResponseEntity<List<ReportTemplateDto>> list(
      @RequestParam(required = false) String modality) {
    return ResponseEntity.ok(modality != null
        ? service.listByModality(modality) : service.listAll());
  }

  @Operation(summary = "Create template (admin only)")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Template created"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
  })
  @PostMapping
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<ReportTemplateDto> create(@Valid @RequestBody ReportTemplateSaveRequest req) {
    UUID authorId = (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
    return ResponseEntity.status(HttpStatus.CREATED).body(service.create(req, authorId));
  }

  @Operation(summary = "Update template (admin only)")
  @PutMapping("/{id}")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<ReportTemplateDto> update(
      @PathVariable UUID id, @Valid @RequestBody ReportTemplateSaveRequest req) {
    return ResponseEntity.ok(service.update(id, req));
  }

  @Operation(summary = "Delete template (admin only)")
  @DeleteMapping("/{id}")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<Void> delete(@PathVariable UUID id) {
    service.delete(id);
    return ResponseEntity.noContent().build();
  }
}

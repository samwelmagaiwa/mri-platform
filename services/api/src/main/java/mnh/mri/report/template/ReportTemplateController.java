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

@Tag(name = "Report Templates",
    description = "Structured report templates (sections per modality), managed by admins and read by radiologists")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/report-templates")
public class ReportTemplateController {

  private final ReportTemplateService service;

  public ReportTemplateController(ReportTemplateService service) {
    this.service = service;
  }

  @Operation(summary = "List templates",
      description = "Optionally for one modality (CT, MR, XR, US …): returns that modality's templates plus "
          + "the modality-neutral ones; a CR/DX/DR exam modality is served the XR templates. "
          + "`sections` is null for a legacy flat template; `body` is always the flat text.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Template list"),
    @ApiResponse(responseCode = "403", description = "Radiologist or admin role required"),
  })
  @GetMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public ResponseEntity<List<ReportTemplateDto>> list(
      @RequestParam(required = false) String modality) {
    return ResponseEntity.ok(modality != null && !modality.isBlank()
        ? service.listByModality(modality) : service.listAll());
  }

  @Operation(summary = "Create template (admin only)",
      description = "Send `sections` for a structured template (`body` is then derived) or only `body` for a flat one.")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Template created"),
    @ApiResponse(responseCode = "400", description = "Invalid modality, sections or text"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
  })
  @PostMapping
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<ReportTemplateDto> create(@Valid @RequestBody ReportTemplateSaveRequest req) {
    return ResponseEntity.status(HttpStatus.CREATED).body(service.create(req, currentUserId()));
  }

  @Operation(summary = "Update template (admin only)")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Template updated"),
    @ApiResponse(responseCode = "400", description = "Invalid modality, sections or text"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
    @ApiResponse(responseCode = "404", description = "Template not found"),
    @ApiResponse(responseCode = "409", description = "A structured template cannot be saved as a flat body"),
  })
  @PutMapping("/{id}")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<ReportTemplateDto> update(
      @PathVariable UUID id, @Valid @RequestBody ReportTemplateSaveRequest req) {
    return ResponseEntity.ok(service.update(id, req, currentUserId()));
  }

  @Operation(summary = "Delete template (admin only)")
  @ApiResponses({
    @ApiResponse(responseCode = "204", description = "Template deleted"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
    @ApiResponse(responseCode = "404", description = "Template not found"),
    @ApiResponse(responseCode = "409", description = "Built-in templates cannot be deleted"),
  })
  @DeleteMapping("/{id}")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<Void> delete(@PathVariable UUID id) {
    service.delete(id, currentUserId());
    return ResponseEntity.noContent().build();
  }

  private static UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

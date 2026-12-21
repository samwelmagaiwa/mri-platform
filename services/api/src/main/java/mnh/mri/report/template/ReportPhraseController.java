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

@Tag(name = "Report Phrases", description = "Reusable standard sentences (macros) for report authoring")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/report-phrases")
@PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
public class ReportPhraseController {

  private final ReportPhraseService service;

  public ReportPhraseController(ReportPhraseService service) {
    this.service = service;
  }

  @Operation(summary = "List phrases",
      description = "Optionally for one modality: that modality's phrases plus the modality-neutral ones.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Phrase list"),
    @ApiResponse(responseCode = "403", description = "Radiologist or admin role required"),
  })
  @GetMapping
  public ResponseEntity<List<ReportPhraseDto>> list(@RequestParam(required = false) String modality) {
    return ResponseEntity.ok(service.list(modality));
  }

  @Operation(summary = "Create phrase", description = "The shortcut must be unique per modality.")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Phrase created"),
    @ApiResponse(responseCode = "400", description = "Invalid shortcut, modality or text"),
    @ApiResponse(responseCode = "403", description = "Radiologist or admin role required"),
    @ApiResponse(responseCode = "409", description = "Shortcut already exists for this modality"),
  })
  @PostMapping
  public ResponseEntity<ReportPhraseDto> create(@Valid @RequestBody ReportPhraseSaveRequest req) {
    return ResponseEntity.status(HttpStatus.CREATED).body(service.create(req, currentUserId()));
  }

  @Operation(summary = "Update phrase")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Phrase updated"),
    @ApiResponse(responseCode = "400", description = "Invalid shortcut, modality or text"),
    @ApiResponse(responseCode = "403", description = "Radiologist or admin role required"),
    @ApiResponse(responseCode = "404", description = "Phrase not found"),
    @ApiResponse(responseCode = "409", description = "Shortcut already exists for this modality"),
  })
  @PutMapping("/{id}")
  public ResponseEntity<ReportPhraseDto> update(@PathVariable UUID id, @Valid @RequestBody ReportPhraseSaveRequest req) {
    return ResponseEntity.ok(service.update(id, req, currentUserId()));
  }

  @Operation(summary = "Delete phrase")
  @ApiResponses({
    @ApiResponse(responseCode = "204", description = "Phrase deleted"),
    @ApiResponse(responseCode = "403", description = "Radiologist or admin role required"),
    @ApiResponse(responseCode = "404", description = "Phrase not found"),
  })
  @DeleteMapping("/{id}")
  public ResponseEntity<Void> delete(@PathVariable UUID id) {
    service.delete(id, currentUserId());
    return ResponseEntity.noContent().build();
  }

  private static UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

package mnh.mri.model;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import mnh.mri.model.dto.CreateModelVersionRequest;
import mnh.mri.model.dto.ModelVersionDto;
import mnh.mri.model.dto.UpdateModelStatusRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/model-versions")
@Tag(name = "Model Versions", description = "MONAI model lifecycle management (CANDIDATE → APPROVED → RETIRED)")
@SecurityRequirement(name = "bearerAuth")
public class ModelVersionController {

  private final ModelVersionService service;

  public ModelVersionController(ModelVersionService service) {
    this.service = service;
  }

  @Operation(summary = "List all model versions")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Model version list"),
    @ApiResponse(responseCode = "401", description = "Unauthenticated"),
    @ApiResponse(responseCode = "403", description = "Insufficient role"),
  })
  @GetMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'ML_ENGINEER', 'RADIOLOGIST')")
  public ResponseEntity<List<ModelVersionDto>> listAll() {
    return ResponseEntity.ok(service.listAll());
  }

  @Operation(summary = "List approved model versions",
      description = "Returns only APPROVED models — usable for inference")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Approved model list"),
    @ApiResponse(responseCode = "401", description = "Unauthenticated"),
  })
  @GetMapping("/approved")
  public ResponseEntity<List<ModelVersionDto>> listApproved() {
    return ResponseEntity.ok(service.listApproved());
  }

  @Operation(summary = "Register a new model version",
      description = "Creates a model version in CANDIDATE status. Only ML_ENGINEER or ADMIN may register models.")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Model version created"),
    @ApiResponse(responseCode = "409", description = "Name + version already exists"),
    @ApiResponse(responseCode = "403", description = "Insufficient role"),
  })
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'ML_ENGINEER')")
  public ResponseEntity<ModelVersionDto> create(
      @Valid @RequestBody CreateModelVersionRequest request) {
    return ResponseEntity.status(HttpStatus.CREATED).body(service.create(request, currentUserId()));
  }

  @Operation(summary = "Update model status",
      description = "Transitions a model: CANDIDATE→APPROVED, CANDIDATE/APPROVED→RETIRED, or "
          + "RETIRED→CANDIDATE (reinstate; the version must then be approved again before it can run). "
          + "Approving a model is a clinical decision — only ML_ENGINEER or ADMIN may do so. "
          + "Every change is audited.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Status updated"),
    @ApiResponse(responseCode = "400", description = "Unknown status value"),
    @ApiResponse(responseCode = "404", description = "Model version not found"),
    @ApiResponse(responseCode = "409", description = "Invalid status transition"),
  })
  @PatchMapping("/{id}/status")
  @PreAuthorize("hasAnyRole('ADMIN', 'ML_ENGINEER')")
  public ResponseEntity<ModelVersionDto> updateStatus(
      @PathVariable UUID id,
      @Valid @RequestBody UpdateModelStatusRequest request) {
    return ResponseEntity.ok(service.updateStatus(id, request.status(), currentUserId()));
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

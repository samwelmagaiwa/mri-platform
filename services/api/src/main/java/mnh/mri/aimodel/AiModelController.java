package mnh.mri.aimodel;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import mnh.mri.aimodel.dto.AiModelDto;
import mnh.mri.aimodel.dto.UpdateAiModelRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/ai-models")
@Tag(name = "AI Models", description = "Administrator on/off switches for each AI model")
@SecurityRequirement(name = "bearerAuth")
public class AiModelController {

  private final AiModelService service;

  public AiModelController(AiModelService service) {
    this.service = service;
  }

  @Operation(
      summary = "List AI models",
      description = "Every AI model with its on/off switch, experimental flag and caution label. "
          + "Switched-off models cannot be run and are not offered in the viewer.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "AI models"),
    @ApiResponse(responseCode = "401", description = "Not authenticated"),
  })
  @GetMapping
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<List<AiModelDto>> list() {
    return ResponseEntity.ok(service.listAll());
  }

  @Operation(
      summary = "Switch an AI model on or off",
      description = "Administrator only. Takes effect immediately: a switched-off model is refused "
          + "for new analyses and dropped from analyses waiting to be retried. Audited.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Updated AI model"),
    @ApiResponse(responseCode = "400", description = "Missing 'enabled' value"),
    @ApiResponse(responseCode = "403", description = "Administrator role required"),
    @ApiResponse(responseCode = "404", description = "Unknown AI model"),
  })
  @PatchMapping("/{id}")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<AiModelDto> setEnabled(
      @Parameter(description = "AI model id, e.g. lung-nodule-detection") @PathVariable String id,
      @Valid @RequestBody UpdateAiModelRequest request) {
    return ResponseEntity.ok(service.setEnabled(id, request.enabled(), currentUserId()));
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

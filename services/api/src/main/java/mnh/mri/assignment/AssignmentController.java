package mnh.mri.assignment;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.UUID;
import mnh.mri.study.access.StudyAccessPolicy;
import mnh.mri.assignment.dto.AssignRequest;
import mnh.mri.assignment.dto.AssignmentDto;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/studies/{studyId}/assignments")
@Tag(name = "Assignments", description = "Radiologist assignment workflow")
@SecurityRequirement(name = "bearerAuth")
public class AssignmentController {

  private final AssignmentService assignmentService;

  private final StudyAccessPolicy access;

  public AssignmentController(AssignmentService assignmentService, StudyAccessPolicy access) {
    this.assignmentService = assignmentService;
    this.access = access;
  }

  @Operation(summary = "Get active assignment for a study")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Active assignment"),
    @ApiResponse(responseCode = "404", description = "No active assignment"),
  })
  @GetMapping("/active")
  public ResponseEntity<AssignmentDto> getActiveAssignment(@PathVariable UUID studyId) {
    access.requireStudy(studyId);
    return ResponseEntity.ok(assignmentService.getActiveAssignment(studyId));
  }

  @Operation(
      summary = "Assign study to a radiologist",
      description = "Creates an active assignment. Deactivates any previous active assignment first.")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Assignment created"),
    @ApiResponse(responseCode = "404", description = "Study or user not found"),
  })
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public ResponseEntity<AssignmentDto> assign(
      @PathVariable UUID studyId, @Valid @RequestBody AssignRequest request) {
    UUID actorId = currentUserId();
    return ResponseEntity.status(HttpStatus.CREATED)
        .body(assignmentService.assign(studyId, request, actorId));
  }

  @Operation(summary = "Remove active assignment", description = "Reverts study status to RECEIVED.")
  @ApiResponses({
    @ApiResponse(responseCode = "204", description = "Assignment removed"),
    @ApiResponse(responseCode = "404", description = "No active assignment to remove"),
  })
  @DeleteMapping("/active")
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public ResponseEntity<Void> unassign(@PathVariable UUID studyId) {
    assignmentService.unassign(studyId, currentUserId());
    return ResponseEntity.noContent().build();
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}

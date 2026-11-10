package mnh.mri.study;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.UUID;
import mnh.mri.study.dto.StudyCreateDto;
import mnh.mri.study.dto.StudyDetailDto;
import mnh.mri.study.dto.StudySummaryDto;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.web.PageableDefault;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/studies")
@Tag(name = "Studies", description = "MRI study worklist and management")
@SecurityRequirement(name = "bearerAuth")
public class StudyController {

  private final StudyService studyService;

  public StudyController(StudyService studyService) {
    this.studyService = studyService;
  }

  @Operation(
      summary = "Get worklist",
      description =
          "Paginated, filterable list of studies. "
              + "status: comma-separated values (RECEIVED, ASSIGNED, IN_REVIEW, REPORTED, …). "
              + "q: free-text search on patient name, ID, or accession number.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Worklist page"),
    @ApiResponse(responseCode = "401", description = "Unauthenticated"),
  })
  @GetMapping
  public ResponseEntity<Page<StudySummaryDto>> getWorklist(
      @RequestParam(required = false) String status,
      @RequestParam(required = false) String modality,
      @RequestParam(required = false) String q,
      @PageableDefault(size = 25, sort = "receivedAt", direction = Sort.Direction.DESC)
          Pageable pageable) {
    return ResponseEntity.ok(studyService.getWorklist(status, modality, q, pageable));
  }

  @Operation(summary = "Get study detail", description = "Full study with series list")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Study detail"),
    @ApiResponse(responseCode = "404", description = "Study not found"),
  })
  @GetMapping("/{id}")
  public ResponseEntity<StudyDetailDto> getStudy(@PathVariable UUID id) {
    return ResponseEntity.ok(studyService.getStudy(id));
  }

  @Operation(
      summary = "Register study",
      description = "Create a study record manually or from an Orthanc webhook. Idempotent on orthancId.")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Study created"),
    @ApiResponse(responseCode = "409", description = "Study with this orthancId already exists"),
  })
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public ResponseEntity<StudySummaryDto> createStudy(@Valid @RequestBody StudyCreateDto dto) {
    return ResponseEntity.status(HttpStatus.CREATED).body(studyService.createStudy(dto));
  }
}

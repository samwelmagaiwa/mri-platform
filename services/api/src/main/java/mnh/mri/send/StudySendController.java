package mnh.mri.send;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.UUID;
import mnh.mri.dicomnode.RemoteCopyService;
import mnh.mri.send.dto.StudySendJobDto;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@Tag(name = "DICOM Send", description = "C-STORE SCU: send studies to registered DICOM nodes")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/studies/{studyId}/send")
public class StudySendController {

  private final StudySendService sendService;
  private final RemoteCopyService copies;

  public StudySendController(StudySendService sendService, RemoteCopyService copies) {
    this.copies = copies;
    this.sendService = sendService;
  }

  @Operation(summary = "Send study to a DICOM node via C-STORE",
      description = "Enqueues an async C-STORE job. The node must already exist in DICOM Nodes.")
  @ApiResponses({
    @ApiResponse(responseCode = "202", description = "Send job accepted"),
    @ApiResponse(responseCode = "400", description = "The node cannot receive studies (printer)"),
    @ApiResponse(responseCode = "403", description = "Admin, radiologist or technician only"),
    @ApiResponse(responseCode = "404", description = "Study or node not found"),
  })
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN', 'RADIOLOGIST')")
  public ResponseEntity<StudySendJobDto> send(
      @PathVariable UUID studyId, @RequestParam String nodeName) {
    UUID userId = (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
    copies.ensureStudy(studyId, userId);
    return ResponseEntity.status(HttpStatus.ACCEPTED)
        .body(StudySendJobDto.of(sendService.enqueue(studyId, nodeName, userId)));
  }

  @Operation(summary = "List C-STORE jobs for a study")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Jobs, newest first"),
    @ApiResponse(responseCode = "403", description = "Admin, radiologist or technician only"),
  })
  @GetMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN', 'RADIOLOGIST')")
  public ResponseEntity<List<StudySendJobDto>> list(@PathVariable UUID studyId) {
    return ResponseEntity.ok(sendService.listByStudy(studyId).stream().map(StudySendJobDto::of).toList());
  }
}

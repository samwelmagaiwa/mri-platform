package mnh.mri.webhook;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import mnh.mri.study.StudyService;
import mnh.mri.study.dto.StudyCreateDto;
import mnh.mri.study.dto.StudySummaryDto;
import mnh.mri.webhook.dto.OrthancWebhookPayload;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/webhook/orthanc")
@Tag(name = "Webhooks", description = "Orthanc PACS event receiver")
public class OrthancWebhookController {

  private static final Logger log = LoggerFactory.getLogger(OrthancWebhookController.class);

  private final StudyService studyService;

  public OrthancWebhookController(StudyService studyService) {
    this.studyService = studyService;
  }

  @Operation(
      summary = "Orthanc StableStudy event",
      description =
          "Called by Orthanc when a study is stable (no new DICOM instances for 60 s). "
              + "Creates a study record if one does not already exist. Idempotent.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Study registered or already exists"),
  })
  @PostMapping
  public ResponseEntity<StudySummaryDto> onStableStudy(@RequestBody OrthancWebhookPayload payload) {
    log.info("Orthanc webhook: resourceType={} id={}", payload.resourceType(), payload.orthancId());

    if (!"Study".equalsIgnoreCase(payload.resourceType())) {
      return ResponseEntity.ok().build();
    }

    StudyCreateDto dto =
        new StudyCreateDto(payload.orthancId(), null, null, null, null, null, null);

    try {
      StudySummaryDto created = studyService.createStudy(dto);
      log.info("Study registered from Orthanc: {}", created.id());
      return ResponseEntity.ok(created);
    } catch (org.springframework.web.server.ResponseStatusException ex) {
      if (ex.getStatusCode().value() == 409) {
        // Study already exists — idempotent, return 200
        return ResponseEntity.ok().build();
      }
      throw ex;
    }
  }
}

package mnh.mri.webhook;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import mnh.mri.study.StudyService;
import mnh.mri.study.dto.StudyCreateDto;
import mnh.mri.study.dto.StudySummaryDto;
import mnh.mri.webhook.OrthancClient.OrthancStudyInfo;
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
  private final OrthancClient orthancClient;

  public OrthancWebhookController(StudyService studyService, OrthancClient orthancClient) {
    this.studyService = studyService;
    this.orthancClient = orthancClient;
  }

  @Operation(
      summary = "Orthanc StableStudy event",
      description =
          "Called by Orthanc when a study is stable (no new DICOM instances for 60 s). "
              + "Fetches DICOM metadata from Orthanc and creates a study record. Idempotent.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Study registered or already exists"),
  })
  @PostMapping
  public ResponseEntity<StudySummaryDto> onStableStudy(@RequestBody OrthancWebhookPayload payload) {
    log.info("Orthanc webhook: resourceType={} id={}", payload.resourceType(), payload.orthancId());

    if (!"Study".equalsIgnoreCase(payload.resourceType())) {
      return ResponseEntity.ok().build();
    }

    OrthancStudyInfo info = orthancClient.fetchStudy(payload.orthancId());

    StudyCreateDto dto = info != null
        ? new StudyCreateDto(
            payload.orthancId(),
            info.patientId(),
            info.patientName(),
            info.studyDate(),
            info.description(),
            info.accessionNumber(),
            info.modality())
        : new StudyCreateDto(payload.orthancId(), null, null, null, null, null, null);

    String studyInstanceUid = info != null ? info.studyInstanceUid() : null;

    try {
      StudySummaryDto created = studyService.createStudy(dto, studyInstanceUid);
      log.info("Study registered from Orthanc: id={} dicomUid={}", created.id(), created.studyInstanceUid());
      return ResponseEntity.ok(created);
    } catch (org.springframework.web.server.ResponseStatusException ex) {
      if (ex.getStatusCode().value() == 409) {
        return ResponseEntity.ok().build();
      }
      throw ex;
    }
  }
}

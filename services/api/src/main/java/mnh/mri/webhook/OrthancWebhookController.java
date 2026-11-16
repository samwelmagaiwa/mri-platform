package mnh.mri.webhook;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import mnh.mri.study.StudyIngestionService;
import mnh.mri.webhook.dto.OrthancWebhookPayload;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/webhook/orthanc")
@Tag(name = "Webhooks", description = "Orthanc PACS event receiver")
public class OrthancWebhookController {

  static final String SECRET_HEADER = "X-Webhook-Secret";
  private static final int MIN_SECRET_LENGTH = 32;
  private static final Logger log = LoggerFactory.getLogger(OrthancWebhookController.class);

  private final StudyIngestionService ingestionService;
  private final byte[] expectedSecret;

  public OrthancWebhookController(
      StudyIngestionService ingestionService,
      @Value("${orthanc.webhook-secret}") String webhookSecret) {
    if (webhookSecret == null || webhookSecret.length() < MIN_SECRET_LENGTH) {
      throw new IllegalStateException(
          "orthanc.webhook-secret (ORTHANC_WEBHOOK_SECRET) must be at least "
              + MIN_SECRET_LENGTH + " characters");
    }
    this.ingestionService = ingestionService;
    this.expectedSecret = webhookSecret.getBytes(StandardCharsets.UTF_8);
  }

  @Operation(
      summary = "Orthanc StableStudy event",
      description =
          "Called by the Orthanc Lua hook when a study is stable (no new DICOM instances for "
              + "StableAge seconds). Requires the shared secret in the " + SECRET_HEADER
              + " header. Acknowledges immediately (202) and registers the study in the "
              + "background — Orthanc blocks while waiting for this reply, so the API must not "
              + "call back into Orthanc before answering. Idempotent. "
              + "Not reachable through Nginx — internal Docker network only.")
  @ApiResponses({
    @ApiResponse(responseCode = "202", description = "Study event accepted for ingestion"),
    @ApiResponse(responseCode = "200", description = "Event ignored (not a study event)"),
    @ApiResponse(responseCode = "401", description = "Missing or invalid webhook secret"),
  })
  @PostMapping
  public ResponseEntity<Void> onStableStudy(
      @Parameter(description = "Shared secret configured in ORTHANC_WEBHOOK_SECRET")
          @RequestHeader(value = SECRET_HEADER, required = false) String secret,
      @RequestBody OrthancWebhookPayload payload) {

    if (!isValidSecret(secret)) {
      log.warn("Rejected Orthanc webhook call with missing or invalid secret");
      return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
    }

    log.info("Orthanc webhook: resourceType={} id={}", payload.resourceType(), payload.orthancId());
    if (!"Study".equalsIgnoreCase(payload.resourceType()) || payload.orthancId() == null) {
      return ResponseEntity.ok().build();
    }

    ingestionService.ingestAsync(payload.orthancId());
    return ResponseEntity.accepted().build();
  }

  private boolean isValidSecret(String provided) {
    if (provided == null) {
      return false;
    }
    // Constant-time comparison to avoid leaking the secret through response timing.
    return MessageDigest.isEqual(expectedSecret, provided.getBytes(StandardCharsets.UTF_8));
  }
}

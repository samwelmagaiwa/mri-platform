package mnh.mri.mwl.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;

/**
 * Live C-ECHO connectivity snapshot for one registered DICOM scanner node.
 * Produced by OrthancHealthService and pushed over SSE whenever status changes.
 */
@Schema(description = "Live C-ECHO connectivity status for a registered DICOM scanner node")
public record ScannerHealthDto(

    @Schema(description = "Orthanc modality name (used as the node's identifier)")
    String name,

    @Schema(description = "DICOM Application Entity title")
    String aet,

    @Schema(description = "Scanner hostname or IP address")
    String host,

    @Schema(description = "DICOM port number")
    int port,

    @Schema(description = "ONLINE = last echo succeeded; DEGRADED = 1-2 consecutive failures; "
        + "OFFLINE = 3+ consecutive failures; UNKNOWN = never checked")
    String status,

    @Schema(description = "Last C-ECHO round-trip time in milliseconds; 0 when unreachable")
    long latencyMs,

    @Schema(description = "Wall-clock time of the last probe")
    Instant lastCheckedAt,

    @Schema(description = "Number of consecutive C-ECHO failures (resets to 0 on first success)")
    int consecutiveFailures
) {}

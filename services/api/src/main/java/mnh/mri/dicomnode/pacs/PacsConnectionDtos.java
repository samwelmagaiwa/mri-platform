package mnh.mri.dicomnode.pacs;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;

/** Request and response bodies for {@code /api/v1/pacs-connection}. */
public final class PacsConnectionDtos {

  private PacsConnectionDtos() {}

  @Schema(description = "What a scanner must be configured with to work with this PACS")
  public record PacsConnectionDto(
      @Schema(description = "Called AE title, read live from the PACS; null if the PACS is unreachable",
          example = "ORTHANC") String aeTitle,
      @Schema(description = "IPv4 address scanners send to; null until an admin sets it",
          example = "192.168.236.19") String hostIp,
      @Schema(description = "Optional DNS name of the same server", example = "pacs.mloganzila.or.tz")
          String hostName,
      @Schema(description = "DICOM port published on the server (ORTHANC_DICOM_PORT)", example = "4242")
          int port,
      @Schema(description = "DICOM services the scanner should use this destination for") List<String> services,
      @Schema(description = "The PACS accepts DICOM from the network (not only from this server)")
          boolean listeningOnNetwork,
      @Schema(description = "ORTHANC_DICOM_BIND: 0.0.0.0 = whole network, 127.0.0.1 = this server only",
          example = "0.0.0.0") String bindAddress,
      @Schema(description = "Addresses the host name currently resolves to (empty if it does not resolve)")
          List<String> hostNameResolvesTo,
      @Schema(description = "Problems a scanner engineer would hit, in plain words") List<String> warnings,
      @Schema(description = "Optional note for engineers") String note,
      Instant updatedAt,
      @Schema(description = "Username of the admin who last changed the settings") String updatedBy) {}

  @Schema(description = "New server address. The AE title and port are not editable here.")
  public record UpdatePacsConnectionRequest(
      @Schema(example = "192.168.236.19") @Size(max = 15) String hostIp,
      @Schema(example = "pacs.mloganzila.or.tz") @Size(max = 253) String hostName,
      @Size(max = 500) String note) {}
}

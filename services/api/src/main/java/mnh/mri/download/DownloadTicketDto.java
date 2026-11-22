package mnh.mri.download;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;

@Schema(description = "One-time link for a large download, valid for 60 seconds")
public record DownloadTicketDto(
    @Schema(description = "Relative URL to open in the browser, e.g. /api/v1/downloads/abc…")
    String url,
    Instant expiresAt) {

  public static DownloadTicketDto of(String ticket) {
    return new DownloadTicketDto(
        "/api/v1/downloads/" + ticket, Instant.now().plus(DownloadTicketService.TICKET_LIFETIME));
  }
}

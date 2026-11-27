package mnh.mri.download;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import mnh.mri.audit.AuditService;
import mnh.mri.common.ClientInfo;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

@Tag(name = "Downloads", description = "Redeem one-time download tickets (no login: the ticket is the credential)")
@RestController
@RequestMapping("/api/v1/downloads")
public class DownloadController {

  private final DownloadTicketService tickets;
  private final AuditService auditService;

  public DownloadController(DownloadTicketService tickets, AuditService auditService) {
    this.tickets = tickets;
    this.auditService = auditService;
  }

  @Operation(summary = "Download a file with a one-time ticket",
      description = "Tickets come from endpoints such as POST /studies/{id}/download-ticket. "
          + "Each ticket works once, within 60 seconds. The response is streamed.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "File stream"),
      @ApiResponse(responseCode = "404", description = "Unknown, used or expired ticket"),
  })
  @GetMapping("/{ticket}")
  public ResponseEntity<StreamingResponseBody> download(
      @PathVariable String ticket, HttpServletRequest request) {
    DownloadTicketService.DownloadTicket t = tickets.redeem(ticket)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
            "This download link has expired or was already used. Start the download again."));

    auditService.log(t.auditAction(), "SUCCESS", t.userId(), t.resourceType(), t.resourceId(),
        ClientInfo.ip(request), ClientInfo.userAgent(request));

    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.parseMediaType(t.contentType()));
    headers.setContentDisposition(ContentDisposition.attachment().filename(t.filename()).build());
    headers.setCacheControl(CacheControl.noStore());
    StreamingResponseBody body = out -> t.source().writeTo(out);
    return ResponseEntity.ok().headers(headers).body(body);
  }
}

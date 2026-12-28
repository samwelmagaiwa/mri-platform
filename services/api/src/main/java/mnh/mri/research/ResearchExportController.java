package mnh.mri.research;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import mnh.mri.common.ClientInfo;
import mnh.mri.download.DownloadTicketDto;
import mnh.mri.research.dto.ResearchExportDto;
import mnh.mri.research.dto.ReviewResearchExportRequest;
import mnh.mri.research.dto.SubmitResearchExportRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "Research Export",
    description = "Request, approve and download de-identified research datasets")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/research-exports")
public class ResearchExportController {

  private final ResearchExportService service;

  public ResearchExportController(ResearchExportService service) {
    this.service = service;
  }

  @Operation(summary = "Submit a research export request",
      description = "Studies are given as accession numbers, Study Instance UIDs or platform ids; "
          + "unknown references are listed in the 400 error.")
  @ApiResponses({
      @ApiResponse(responseCode = "201", description = "Request created (PENDING)",
          content = @Content(schema = @Schema(implementation = ResearchExportDto.class))),
      @ApiResponse(responseCode = "400", description = "Validation error or unknown studies"),
      @ApiResponse(responseCode = "403", description = "Role may not request research data"),
  })
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
  public ResponseEntity<ResearchExportDto> submit(
      @Valid @RequestBody SubmitResearchExportRequest req, Authentication auth, HttpServletRequest http) {
    return ResponseEntity.status(HttpStatus.CREATED)
        .body(service.submit(userId(auth), req, ClientInfo.ip(http), ClientInfo.userAgent(http)));
  }

  @Operation(summary = "List my export requests")
  @ApiResponses({@ApiResponse(responseCode = "200", description = "My requests, newest first")})
  @GetMapping("/mine")
  public List<ResearchExportDto> mine(Authentication auth) {
    return service.mine(userId(auth));
  }

  @Operation(summary = "List requests awaiting review (admin only)")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "PENDING requests"),
      @ApiResponse(responseCode = "403", description = "ADMIN role required"),
  })
  @GetMapping("/pending")
  @PreAuthorize("hasRole('ADMIN')")
  public List<ResearchExportDto> pending() {
    return service.list(List.of(ResearchExportRequest.Status.PENDING));
  }

  @Operation(summary = "List all requests (admin only)",
      description = "Optionally filtered by one or more statuses.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Requests, newest first"),
      @ApiResponse(responseCode = "403", description = "ADMIN role required"),
  })
  @GetMapping
  @PreAuthorize("hasRole('ADMIN')")
  public List<ResearchExportDto> all(
      @Parameter(description = "Statuses to include; omit for all")
      @RequestParam(required = false) List<ResearchExportRequest.Status> status) {
    return service.list(status);
  }

  @Operation(summary = "Approve or reject a request (admin only)",
      description = "Approval starts the export job immediately (status EXPORTING → EXPORTED or FAILED).")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Updated request",
          content = @Content(schema = @Schema(implementation = ResearchExportDto.class))),
      @ApiResponse(responseCode = "403", description = "ADMIN role required"),
      @ApiResponse(responseCode = "404", description = "Request not found"),
      @ApiResponse(responseCode = "409", description = "Request already reviewed"),
  })
  @PatchMapping("/{id}/review")
  @PreAuthorize("hasRole('ADMIN')")
  public ResearchExportDto review(
      @PathVariable UUID id,
      @Valid @RequestBody ReviewResearchExportRequest decision,
      Authentication auth,
      HttpServletRequest http) {
    return service.review(id, decision, userId(auth), ClientInfo.ip(http), ClientInfo.userAgent(http));
  }

  @Operation(summary = "Retry a failed export (admin only)")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Export restarted"),
      @ApiResponse(responseCode = "403", description = "ADMIN role required"),
      @ApiResponse(responseCode = "409", description = "Request is not FAILED"),
  })
  @PostMapping("/{id}/retry")
  @PreAuthorize("hasRole('ADMIN')")
  public ResearchExportDto retry(@PathVariable UUID id, Authentication auth, HttpServletRequest http) {
    return service.retry(id, userId(auth), ClientInfo.ip(http), ClientInfo.userAgent(http));
  }

  @Operation(summary = "Get a one-time link to download the dataset",
      description = "For the requester or an administrator, once the request is EXPORTED. "
          + "The download is audited (RESEARCH_EXPORT_DOWNLOADED).")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Download link",
          content = @Content(schema = @Schema(implementation = DownloadTicketDto.class))),
      @ApiResponse(responseCode = "404", description = "Not found or not yours"),
      @ApiResponse(responseCode = "409", description = "Dataset not ready"),
      @ApiResponse(responseCode = "410", description = "Dataset file was removed from the server"),
  })
  @PostMapping("/{id}/download-ticket")
  public DownloadTicketDto downloadTicket(@PathVariable UUID id, Authentication auth) {
    boolean admin = auth.getAuthorities().stream().anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
    return DownloadTicketDto.of(service.downloadTicket(id, userId(auth), admin));
  }

  private static UUID userId(Authentication auth) {
    return (UUID) auth.getPrincipal();
  }
}

package mnh.mri.dicomnode.pacs;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.UUID;
import mnh.mri.dicomnode.pacs.PacsConnectionDtos.PacsConnectionDto;
import mnh.mri.dicomnode.pacs.PacsConnectionDtos.UpdatePacsConnectionRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/pacs-connection")
@Tag(name = "DICOM Nodes", description = "DICOM devices that exchange images with the PACS")
@SecurityRequirement(name = "bearerAuth")
public class PacsConnectionController {

  private final PacsConnectionService service;

  public PacsConnectionController(PacsConnectionService service) {
    this.service = service;
  }

  @Operation(summary = "PACS-to-scanner settings",
      description = "What a scanner engineer enters on the scanner: AE title (live from the PACS), server IP "
          + "and host name, port, and the services to use, plus warnings for anything that would stop a "
          + "scanner from connecting (PACS not listening on the network, IP not set, DNS mismatch).")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Current settings and checks"),
    @ApiResponse(responseCode = "403", description = "Admin or technician role required"),
  })
  @GetMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public PacsConnectionDto get() {
    return service.get();
  }

  @Operation(summary = "Update the server address scanners send to",
      description = "Sets the server IP, optional host name and note, e.g. after the server moves. The AE title "
          + "and port are not editable here (they come from the PACS and docker-compose). Audited.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Saved; returns the settings with fresh checks"),
    @ApiResponse(responseCode = "400", description = "Invalid or unreachable IP address or host name"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
  })
  @PutMapping
  @PreAuthorize("hasRole('ADMIN')")
  public PacsConnectionDto update(@Valid @RequestBody UpdatePacsConnectionRequest request,
      @AuthenticationPrincipal UUID userId) {
    return service.update(request, userId);
  }
}

package mnh.mri.backup;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.Map;
import java.util.UUID;
import mnh.mri.backup.BackupDtos.BackupView;
import mnh.mri.backup.BackupDtos.RunRequest;
import mnh.mri.common.ClientInfo;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "Admin — Backups", description = "Automatic backup schedule, run history and manual runs")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/admin/backups")
@PreAuthorize("hasRole('ADMIN')")
public class BackupController {

  private final BackupService service;

  public BackupController(BackupService service) {
    this.service = service;
  }

  @Operation(summary = "Backup schedule, status and history",
      description = "The schedule (or the default), what the server's backup service last reported, "
          + "including past runs, and any manual run still waiting. Requires ADMIN role.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Schedule and status"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
  })
  @GetMapping
  public BackupView view() {
    return service.view();
  }

  @Operation(summary = "Change the automatic backup schedule",
      description = "Replaces the schedule and retention. The server takes it up within 5 minutes. Audited. "
          + "Where copies go and the encryption key are set on the server only.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Saved"),
    @ApiResponse(responseCode = "400", description = "A value is out of range; nothing saved"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
  })
  @PutMapping("/config")
  public BackupView save(@Valid @RequestBody BackupConfig config, @AuthenticationPrincipal UUID userId,
      HttpServletRequest http) {
    return service.save(config, userId, ClientInfo.ip(http), ClientInfo.userAgent(http));
  }

  @Operation(summary = "Back up now",
      description = "Queues a run of the records, the images or both. The server starts it within 5 minutes. Audited.")
  @ApiResponses({
    @ApiResponse(responseCode = "202", description = "Queued"),
    @ApiResponse(responseCode = "400", description = "Unknown scope"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
    @ApiResponse(responseCode = "409", description = "A run is already waiting, or the backup service is not running"),
  })
  @PostMapping("/runs")
  @ResponseStatus(HttpStatus.ACCEPTED)
  public BackupView run(@Valid @RequestBody RunRequest request, @AuthenticationPrincipal UUID userId,
      HttpServletRequest http) {
    return service.requestRun(request.what(), userId, ClientInfo.ip(http), ClientInfo.userAgent(http));
  }

  @ExceptionHandler(HttpMessageNotReadableException.class)
  public ResponseEntity<Map<String, Object>> unreadable() {
    return ResponseEntity.badRequest().body(Map.of("status", 400, "error", "The request could not be read"));
  }
}

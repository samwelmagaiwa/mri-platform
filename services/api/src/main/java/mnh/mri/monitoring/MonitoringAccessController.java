package mnh.mri.monitoring;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import java.util.regex.Pattern;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Gatekeeper for the embedded Grafana monitoring dashboard.
 *
 * <p>nginx calls this (auth_request) before every request to {@code /grafana/}, passing the
 * browser's platform session cookie. Only active platform administrators and the Radiology HOD get
 * through; their username is returned in {@code X-Auth-User}, which nginx forwards to Grafana's auth
 * proxy so they are signed in to Grafana automatically — there is no second password.
 *
 * <p>nginx does not expose this path to browsers ({@code /api/v1/internal/} returns 404).
 */
@RestController
@Tag(name = "Monitoring", description = "Access control for the embedded Grafana dashboard (internal)")
public class MonitoringAccessController {

  static final String USER_HEADER = "X-Auth-User";

  /** Grafana login names: keep to a conservative set so nothing unexpected reaches a header. */
  private static final Pattern SAFE_LOGIN = Pattern.compile("^[A-Za-z0-9._@-]{1,100}$");

  private final UserRepository users;

  public MonitoringAccessController(UserRepository users) {
    this.users = users;
  }

  @Operation(summary = "Check monitoring access (nginx auth_request)",
      description = "204 with the X-Auth-User header for an active administrator or Radiology HOD; 401 without a valid "
          + "session, 403 for any other user. Internal: called by nginx only.")
  @ApiResponses({
      @ApiResponse(responseCode = "204", description = "Allowed; X-Auth-User carries the username"),
      @ApiResponse(responseCode = "401", description = "No valid platform session"),
      @ApiResponse(responseCode = "403", description = "Not an active administrator or Radiology HOD"),
  })
  @SecurityRequirement(name = "bearerAuth")
  @GetMapping("/api/v1/internal/monitoring-access")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGY_HOD')")
  public ResponseEntity<Void> check() {
    UUID userId = (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
    // The access token may outlive a deactivation or lock-out: check the account itself.
    return users.findById(userId)
        .filter(User::isActive)
        .filter(u -> !u.isLocked())
        .filter(u -> SAFE_LOGIN.matcher(u.getUsername()).matches())
        .map(u -> ResponseEntity.noContent().header(USER_HEADER, u.getUsername()).<Void>build())
        .orElseGet(() -> ResponseEntity.status(HttpStatus.FORBIDDEN).build());
  }
}

package mnh.mri.notification;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@Tag(name = "Notification Preferences", description = "Per-user email notification settings")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/me/notification-preferences")
public class NotificationPreferenceController {

  private final NotificationPreferenceRepository prefRepo;

  public NotificationPreferenceController(NotificationPreferenceRepository prefRepo) {
    this.prefRepo = prefRepo;
  }

  @Operation(summary = "Get my notification preferences")
  @GetMapping
  public ResponseEntity<NotificationPreference> get() {
    UUID userId = currentUserId();
    return ResponseEntity.ok(prefRepo.findById(userId).orElseGet(() -> defaultPrefs(userId)));
  }

  @Operation(summary = "Update my notification preferences")
  @PutMapping
  public ResponseEntity<NotificationPreference> update(@RequestBody NotificationPrefRequest req) {
    UUID userId = currentUserId();
    NotificationPreference pref = prefRepo.findById(userId).orElseGet(() -> defaultPrefs(userId));
    pref.setUserId(userId);
    pref.setEmailOnReportSigned(req.emailOnReportSigned());
    pref.setEmailOnStatArrived(req.emailOnStatArrived());
    pref.setUpdatedAt(Instant.now());
    return ResponseEntity.ok(prefRepo.save(pref));
  }

  private NotificationPreference defaultPrefs(UUID userId) {
    NotificationPreference p = new NotificationPreference();
    p.setUserId(userId);
    return p;
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }

  public record NotificationPrefRequest(boolean emailOnReportSigned, boolean emailOnStatArrived) {}
}

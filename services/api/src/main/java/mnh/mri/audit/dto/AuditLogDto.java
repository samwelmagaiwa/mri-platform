package mnh.mri.audit.dto;

import com.fasterxml.jackson.annotation.JsonRawValue;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.UUID;
import mnh.mri.auth.entity.AuditLog;

public record AuditLogDto(
    Long id,
    UUID userId,
    String action,
    String resourceType,
    String resourceId,
    String outcome,
    String ipAddress,
    Instant createdAt,
    // Stored as jsonb, so already valid JSON: sent as the object it is, not as quoted text.
    @JsonRawValue @Schema(type = "object", nullable = true) String details) {

  public static AuditLogDto from(AuditLog a) {
    return new AuditLogDto(
        a.getId(),
        a.getUserId(),
        a.getAction(),
        a.getResourceType(),
        a.getResourceId(),
        a.getOutcome(),
        a.getIpAddress(),
        a.getCreatedAt(),
        a.getDetails());
  }
}

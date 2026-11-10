package mnh.mri.audit.dto;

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
    Instant createdAt) {

  public static AuditLogDto from(AuditLog a) {
    return new AuditLogDto(
        a.getId(),
        a.getUserId(),
        a.getAction(),
        a.getResourceType(),
        a.getResourceId(),
        a.getOutcome(),
        a.getIpAddress(),
        a.getCreatedAt());
  }
}

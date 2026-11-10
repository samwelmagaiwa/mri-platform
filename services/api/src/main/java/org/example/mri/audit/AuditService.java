package org.example.mri.audit;

import java.util.UUID;
import org.example.mri.auth.entity.AuditLog;
import org.example.mri.auth.repository.AuditLogRepository;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuditService {

  private final AuditLogRepository auditRepo;

  public AuditService(AuditLogRepository auditRepo) {
    this.auditRepo = auditRepo;
  }

  /**
   * Runs in a new transaction so audit writes survive even if the caller rolls back.
   * Async so it never blocks the HTTP response.
   */
  @Async
  @Transactional(propagation = Propagation.REQUIRES_NEW)
  public void log(
      String action,
      String outcome,
      UUID userId,
      String resourceType,
      String resourceId,
      String ipAddress,
      String userAgent) {
    auditRepo.save(
        AuditLog.builder()
            .action(action)
            .outcome(outcome)
            .userId(userId)
            .resourceType(resourceType)
            .resourceId(resourceId)
            .ipAddress(ipAddress)
            .userAgent(sanitizeUserAgent(userAgent))
            .build());
  }

  private String sanitizeUserAgent(String userAgent) {
    if (userAgent == null) return null;
    // Truncate and strip non-printable characters to prevent log injection
    return userAgent.replaceAll("[\\p{Cntrl}]", "").substring(0, Math.min(userAgent.length(), 500));
  }
}

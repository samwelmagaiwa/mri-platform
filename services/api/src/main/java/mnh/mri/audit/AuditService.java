package mnh.mri.audit;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.criteria.Predicate;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.audit.dto.AuditLogDto;
import mnh.mri.auth.entity.AuditLog;
import mnh.mri.auth.repository.AuditLogRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuditService {

  private static final ObjectMapper JSON = new ObjectMapper();

  private final AuditLogRepository auditRepo;

  public AuditService(AuditLogRepository auditRepo) {
    this.auditRepo = auditRepo;
  }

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
    save(action, outcome, userId, resourceType, resourceId, ipAddress, userAgent, null);
  }

  /** As above, with what else the action involved (for example the destination of a transfer). */
  @Async
  @Transactional(propagation = Propagation.REQUIRES_NEW)
  public void log(
      String action,
      String outcome,
      UUID userId,
      String resourceType,
      String resourceId,
      String ipAddress,
      String userAgent,
      Map<String, String> details) {
    save(action, outcome, userId, resourceType, resourceId, ipAddress, userAgent, toJson(details));
  }

  private void save(String action, String outcome, UUID userId, String resourceType,
      String resourceId, String ipAddress, String userAgent, String details) {
    auditRepo.save(
        AuditLog.builder()
            .action(action)
            .outcome(outcome)
            .userId(userId)
            .resourceType(resourceType)
            .resourceId(resourceId)
            .ipAddress(ipAddress)
            .userAgent(sanitizeUserAgent(userAgent))
            .details(details)
            .build());
  }

  private static String toJson(Map<String, String> details) {
    try {
      return JSON.writeValueAsString(details);
    } catch (JsonProcessingException e) {
      throw new IllegalStateException("Audit details could not be written", e);
    }
  }

  @Transactional(readOnly = true)
  public Page<AuditLogDto> query(
      UUID userId, String action, String resourceType, Instant from, Instant to, Pageable pageable) {
    return auditRepo.findAll(buildSpec(userId, action, resourceType, from, to), pageable)
        .map(AuditLogDto::from);
  }

  /** Raw entries for export, oldest-first within the page order given by {@code pageable}. */
  @Transactional(readOnly = true)
  public Page<AuditLog> queryEntities(
      UUID userId, String action, String resourceType, Instant from, Instant to, Pageable pageable) {
    return auditRepo.findAll(buildSpec(userId, action, resourceType, from, to), pageable);
  }

  private Specification<AuditLog> buildSpec(
      UUID userId, String action, String resourceType, Instant from, Instant to) {
    return (root, query, cb) -> {
      List<Predicate> predicates = new ArrayList<>();
      if (userId != null) {
        predicates.add(cb.equal(root.get("userId"), userId));
      }
      if (action != null && !action.isBlank()) {
        predicates.add(cb.like(cb.upper(root.get("action")), action.toUpperCase() + "%"));
      }
      if (resourceType != null && !resourceType.isBlank()) {
        predicates.add(cb.equal(root.get("resourceType"), resourceType));
      }
      if (from != null) {
        predicates.add(cb.greaterThanOrEqualTo(root.get("createdAt"), from));
      }
      if (to != null) {
        predicates.add(cb.lessThanOrEqualTo(root.get("createdAt"), to));
      }
      return predicates.isEmpty() ? cb.conjunction() : cb.and(predicates.toArray(Predicate[]::new));
    };
  }

  private String sanitizeUserAgent(String userAgent) {
    if (userAgent == null) return null;
    String clean = userAgent.replaceAll("[\\p{Cntrl}]", "");
    return clean.substring(0, Math.min(clean.length(), 500));
  }
}

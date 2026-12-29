package mnh.mri.auth.repository;

import java.time.Instant;
import java.util.List;
import mnh.mri.auth.entity.AuditLog;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.stereotype.Repository;

@Repository
public interface AuditLogRepository
    extends JpaRepository<AuditLog, Long>, JpaSpecificationExecutor<AuditLog> {

  long countByActionAndOutcomeAndCreatedAtAfter(String action, String outcome, Instant after);

  /** The entries about one resource. */
  List<AuditLog> findByActionAndOutcomeAndResourceTypeAndResourceId(
      String action, String outcome, String resourceType, String resourceId);
}

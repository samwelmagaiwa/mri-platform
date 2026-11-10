package org.example.mri.auth.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.AllArgsConstructor;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "audit_log")
@Getter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AuditLog {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "user_id")
  private UUID userId;

  @Column(nullable = false, length = 100)
  private String action;

  @Column(name = "resource_type", length = 50)
  private String resourceType;

  @Column(name = "resource_id", length = 100)
  private String resourceId;

  @Column(name = "ip_address", columnDefinition = "inet")
  private String ipAddress;

  @Column(name = "user_agent", length = 500)
  private String userAgent;

  @Column(nullable = false, length = 20)
  @Builder.Default
  private String outcome = "SUCCESS";

  @JdbcTypeCode(SqlTypes.JSON)
  @Column(columnDefinition = "jsonb")
  private String details;

  @Column(name = "created_at", nullable = false, updatable = false)
  @Builder.Default
  private Instant createdAt = Instant.now();
}

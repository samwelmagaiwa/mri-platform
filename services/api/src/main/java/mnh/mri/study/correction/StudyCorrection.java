package mnh.mri.study.correction;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** Before/after record of one change to the identity of stored images. */
@Entity
@Table(name = "study_corrections")
@Getter
@Setter
@NoArgsConstructor
public class StudyCorrection {

  public enum Action { CORRECT_PATIENT, MERGE, SPLIT }

  @Id
  @GeneratedValue(strategy = GenerationType.UUID)
  private UUID id;

  @Column(name = "study_id", nullable = false)
  private UUID studyId;

  @Column(name = "related_study_id")
  private UUID relatedStudyId;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 20)
  private Action action;

  /** SUCCESS or FAILED. */
  @Column(nullable = false, length = 10)
  private String outcome;

  @JdbcTypeCode(SqlTypes.JSON)
  @Column(name = "before_values", nullable = false, columnDefinition = "jsonb")
  private String beforeValues;

  @JdbcTypeCode(SqlTypes.JSON)
  @Column(name = "after_values", nullable = false, columnDefinition = "jsonb")
  private String afterValues;

  @Column(nullable = false, columnDefinition = "text")
  private String reason;

  @Column(name = "orthanc_old_id", length = 64)
  private String orthancOldId;

  @Column(name = "orthanc_new_id", length = 64)
  private String orthancNewId;

  @Column(name = "error_message", columnDefinition = "text")
  private String errorMessage;

  @Column(name = "performed_by", nullable = false)
  private UUID performedBy;

  @Column(name = "performed_at", nullable = false)
  private Instant performedAt = Instant.now();
}

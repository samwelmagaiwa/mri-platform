package mnh.mri.mwl.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import mnh.mri.study.entity.StudyPriority;

/** One scheduled examination offered to scanners through the DICOM Modality Worklist. */
@Entity
@Table(name = "worklist_entries")
@Getter
@Setter
@NoArgsConstructor
public class WorklistEntry {

  @Id
  @GeneratedValue(strategy = GenerationType.UUID)
  private UUID id;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 10)
  private WorklistSource source;

  @Column(name = "source_order_id", length = 200)
  private String sourceOrderId;

  /** Unique among live entries only (V33): a reinstated copy keeps its cancelled original's. */
  @Column(name = "accession_number", nullable = false, length = 16)
  private String accessionNumber;

  @Column(name = "study_instance_uid", nullable = false, unique = true, length = 64)
  private String studyInstanceUid;

  @Column(name = "patient_id", nullable = false, length = 64)
  private String patientId;

  /** DICOM person name, e.g. {@code JUMA^ASHA} (family^given). */
  @Column(name = "patient_name", nullable = false, length = 255)
  private String patientName;

  @Column(name = "patient_birth_date")
  private LocalDate patientBirthDate;

  /** M, F or O. (Column is CHAR(1) in V18, hence the explicit JDBC type.) */
  @Column(name = "patient_sex", length = 1)
  @org.hibernate.annotations.JdbcTypeCode(org.hibernate.type.SqlTypes.CHAR)
  private String patientSex;

  @Column(nullable = false, length = 16)
  private String modality;

  /** AE title of the scanner that should do the exam; null = any scanner of the modality. */
  @Column(name = "station_aet", length = 16)
  private String stationAet;

  @Column(name = "scheduled_start", nullable = false)
  private Instant scheduledStart;

  @Column(name = "procedure_description", nullable = false, length = 255)
  private String procedureDescription;

  @Column(name = "referring_physician", length = 255)
  private String referringPhysician;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 10)
  private StudyPriority priority = StudyPriority.ROUTINE;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 12)
  private WorklistStatus status = WorklistStatus.SCHEDULED;

  /** Orthanc worklist item id while the entry is published to scanners. */
  @Column(name = "orthanc_worklist_id", length = 64)
  private String orthancWorklistId;

  @Column(name = "study_id")
  private UUID studyId;

  @Column(name = "created_by")
  private UUID createdBy;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt = Instant.now();

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  @Column(name = "completed_at")
  private Instant completedAt;

  @Column(name = "cancel_reason", columnDefinition = "text")
  private String cancelReason;

  @Column(name = "last_error", columnDefinition = "text")
  private String lastError;

  /** The cancelled entry this one was reinstated from (V33); null for an original booking. */
  @Column(name = "reinstated_from_id")
  private UUID reinstatedFromId;

  /** Still waiting for the scanner (not completed, cancelled or expired). */
  public boolean isOpen() {
    return status == WorklistStatus.SCHEDULED || status == WorklistStatus.PUBLISHED;
  }

  @PreUpdate
  void touch() {
    updatedAt = Instant.now();
  }
}

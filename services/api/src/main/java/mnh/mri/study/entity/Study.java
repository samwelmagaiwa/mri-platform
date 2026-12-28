package mnh.mri.study.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

@Entity
@Table(name = "studies")
@Getter
@Setter
@NoArgsConstructor
public class Study {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @Column(name = "orthanc_id", nullable = false, unique = true, length = 64)
  private String orthancId;

  @Column(name = "patient_id", length = 100)
  private String patientId;

  @Column(name = "patient_name", length = 255)
  private String patientName;

  @Column(name = "study_date")
  private LocalDate studyDate;

  @Column(length = 255)
  private String description;

  @Column(name = "accession_number", length = 100)
  private String accessionNumber;

  @Column(length = 20)
  private String modality;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 30)
  private StudyStatus status = StudyStatus.RECEIVED;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 10)
  private StudyPriority priority = StudyPriority.ROUTINE;

  /** When the STAT e-mail was queued. Written only by {@code StudyRepository.claimStatNotification}. */
  @Setter(AccessLevel.NONE)
  @Column(name = "stat_notified_at", insertable = false, updatable = false)
  private Instant statNotifiedAt;

  @Column(name = "department_id")
  private UUID departmentId;

  @Column(name = "deleted_at")
  private Instant deletedAt;

  @Column(name = "retain_until")
  private java.time.LocalDate retainUntil;

  @Column(name = "series_count", nullable = false)
  private short seriesCount = 0;

  @Column(name = "image_count", nullable = false)
  private int imageCount = 0;

  @Column(name = "study_instance_uid", length = 128)
  private String studyInstanceUid;

  @Column(name = "fhir_synced_at")
  private Instant fhirSyncedAt;

  @Column(name = "fhir_available", nullable = false)
  private boolean fhirAvailable = false;

  @Column(name = "received_at", nullable = false, updatable = false)
  private Instant receivedAt = Instant.now();

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  @PreUpdate
  void onUpdate() {
    this.updatedAt = Instant.now();
  }
}

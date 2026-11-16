package mnh.mri.fhir.order;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

@Entity
@Table(name = "fhir_orders")
@Getter
@Setter
@NoArgsConstructor
public class FhirOrder {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @Column(name = "fhir_request_id", nullable = false, unique = true, length = 200)
  private String fhirRequestId;

  @Column(name = "accession_number", length = 100)
  private String accessionNumber;

  @Column(name = "patient_id", length = 100)
  private String patientId;

  @Column(name = "patient_name", length = 255)
  private String patientName;

  @Column(length = 20)
  private String modality;

  @Column(length = 20)
  private String priority;

  @Column(length = 255)
  private String requester;

  @Column(name = "clinical_notes", columnDefinition = "TEXT")
  private String clinicalNotes;

  @Column(nullable = false, length = 30)
  private String status = "PENDING";

  @Column(name = "study_id")
  private UUID studyId;

  @Column(name = "matched_at")
  private Instant matchedAt;

  @Column(name = "received_at", nullable = false, updatable = false)
  private Instant receivedAt = Instant.now();
}

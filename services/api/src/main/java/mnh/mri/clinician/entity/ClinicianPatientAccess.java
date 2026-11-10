package mnh.mri.clinician.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

@Entity
@Table(name = "clinician_patient_access")
@Getter
@Setter
@NoArgsConstructor
public class ClinicianPatientAccess {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @Column(name = "clinician_id", nullable = false)
  private UUID clinicianId;

  @Column(name = "patient_id", nullable = false, length = 100)
  private String patientId;

  @Column(name = "granted_by", nullable = false)
  private UUID grantedBy;

  @Column(name = "granted_at", nullable = false, updatable = false)
  private Instant grantedAt = Instant.now();
}

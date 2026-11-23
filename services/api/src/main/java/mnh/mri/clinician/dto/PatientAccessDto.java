package mnh.mri.clinician.dto;

import java.time.Instant;
import java.util.UUID;
import mnh.mri.clinician.entity.ClinicianPatientAccess;

public record PatientAccessDto(UUID id, UUID clinicianId, String patientId, UUID grantedBy, Instant grantedAt) {
  public static PatientAccessDto from(ClinicianPatientAccess a) {
    return new PatientAccessDto(a.getId(), a.getClinicianId(), a.getPatientId(), a.getGrantedBy(), a.getGrantedAt());
  }
}

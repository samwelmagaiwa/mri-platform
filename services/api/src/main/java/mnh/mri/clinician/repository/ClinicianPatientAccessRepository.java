package mnh.mri.clinician.repository;

import java.util.List;
import java.util.UUID;
import mnh.mri.clinician.entity.ClinicianPatientAccess;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface ClinicianPatientAccessRepository
    extends JpaRepository<ClinicianPatientAccess, UUID> {

  List<ClinicianPatientAccess> findByClinicianId(UUID clinicianId);

  java.util.Optional<ClinicianPatientAccess> findByClinicianIdAndPatientId(UUID clinicianId, String patientId);

  void deleteByClinicianIdAndPatientId(UUID clinicianId, String patientId);
}

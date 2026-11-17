package mnh.mri.his;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface HisOrderRepository extends JpaRepository<HisOrder, UUID> {

    Optional<HisOrder> findByExternalOrderId(String externalOrderId);

    List<HisOrder> findByPatientIdAndScheduledDate(String patientId, LocalDate date);

    List<HisOrder> findByPatientId(String patientId);
}

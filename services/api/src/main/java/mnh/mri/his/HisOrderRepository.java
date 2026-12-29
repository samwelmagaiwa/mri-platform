package mnh.mri.his;

import java.time.LocalDate;
import java.util.Collection;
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

    /** The copy kept of these days' orders, listed when the HIS cannot return them. */
    List<HisOrder> findByScheduledDateIn(Collection<LocalDate> days);

    /** Orders still to be performed from a date onward (imported into the scanner worklist). */
    List<HisOrder> findByStatusAndScheduledDateGreaterThanEqual(HisOrderStatus status, LocalDate from);

    /** Orders in a date window; used by the worklist importer to avoid loading the entire future. */
    List<HisOrder> findByStatusAndScheduledDateBetween(HisOrderStatus status, LocalDate from, LocalDate to);
}

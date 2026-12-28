package mnh.mri.fhir.order;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface FhirOrderRepository extends JpaRepository<FhirOrder, UUID> {
  Optional<FhirOrder> findByFhirRequestId(String fhirRequestId);
  Optional<FhirOrder> findByAccessionNumber(String accessionNumber);
  Optional<FhirOrder> findFirstByAccessionNumberAndStatusOrderByReceivedAtDesc(String accessionNumber, String status);
  List<FhirOrder> findByStatusOrderByReceivedAtDesc(String status);
}

package mnh.mri.research;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ResearchExportRepository extends JpaRepository<ResearchExportRequest, UUID> {
  List<ResearchExportRequest> findByRequesterId(UUID requesterId, Sort sort);

  List<ResearchExportRequest> findByStatus(ResearchExportRequest.Status status, Sort sort);

  List<ResearchExportRequest> findByStatusIn(Collection<ResearchExportRequest.Status> statuses, Sort sort);
}

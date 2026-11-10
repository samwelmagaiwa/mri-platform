package mnh.mri.report.repository;

import java.util.List;
import java.util.UUID;
import mnh.mri.report.entity.Addendum;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface AddendumRepository extends JpaRepository<Addendum, UUID> {

  List<Addendum> findByReportIdOrderByCreatedAtAsc(UUID reportId);
}

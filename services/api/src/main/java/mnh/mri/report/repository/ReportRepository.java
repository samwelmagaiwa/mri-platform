package mnh.mri.report.repository;

import java.util.Optional;
import java.util.UUID;
import mnh.mri.report.entity.Report;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface ReportRepository extends JpaRepository<Report, UUID> {

  Optional<Report> findByStudyId(UUID studyId);
}

package mnh.mri.report.repository;

import java.util.Optional;
import java.util.UUID;
import mnh.mri.report.entity.Report;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface ReportRepository extends JpaRepository<Report, UUID> {

  Optional<Report> findByStudyId(UUID studyId);

  @Modifying
  @Query("DELETE FROM Report r WHERE r.study.id = :studyId")
  int deleteByStudyId(@Param("studyId") UUID studyId);
}

package mnh.mri.study.correction;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface StudyCorrectionRepository extends JpaRepository<StudyCorrection, UUID> {

  /** Corrections where the study was the subject or the other party (merge source / split result). */
  @Query("select c from StudyCorrection c where c.studyId = :id or c.relatedStudyId = :id order by c.performedAt desc")
  List<StudyCorrection> findHistory(@Param("id") UUID studyId);
}

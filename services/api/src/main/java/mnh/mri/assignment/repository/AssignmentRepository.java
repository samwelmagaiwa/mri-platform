package mnh.mri.assignment.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.assignment.entity.Assignment;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface AssignmentRepository extends JpaRepository<Assignment, UUID> {

  Optional<Assignment> findByStudyIdAndActiveTrue(UUID studyId);

  List<Assignment> findByAssignedToIdAndActiveTrueOrderByAssignedAtDesc(UUID assignedToId);

  @Modifying
  @Query(
      "UPDATE Assignment a SET a.active = false WHERE a.study.id = :studyId AND a.active = true")
  int deactivateForStudy(@Param("studyId") UUID studyId);

  @Modifying
  @Query("DELETE FROM Assignment a WHERE a.study.id = :studyId")
  int deleteByStudyId(@Param("studyId") UUID studyId);
}

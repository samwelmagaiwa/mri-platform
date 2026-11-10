package mnh.mri.study.repository;

import java.util.Optional;
import java.util.UUID;
import mnh.mri.study.entity.Study;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.stereotype.Repository;

@Repository
public interface StudyRepository
    extends JpaRepository<Study, UUID>, JpaSpecificationExecutor<Study> {

  Optional<Study> findByOrthancId(String orthancId);

  boolean existsByOrthancId(String orthancId);
}

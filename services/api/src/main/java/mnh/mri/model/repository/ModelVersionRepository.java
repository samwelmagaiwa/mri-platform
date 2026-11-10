package mnh.mri.model.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.model.entity.ModelStatus;
import mnh.mri.model.entity.ModelVersion;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ModelVersionRepository extends JpaRepository<ModelVersion, UUID> {

  List<ModelVersion> findByStatusOrderByCreatedAtDesc(ModelStatus status);

  Optional<ModelVersion> findByNameAndVersion(String name, String version);

  boolean existsByNameAndVersion(String name, String version);
}

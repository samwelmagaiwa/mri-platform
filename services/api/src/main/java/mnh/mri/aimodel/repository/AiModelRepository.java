package mnh.mri.aimodel.repository;

import java.util.List;
import mnh.mri.aimodel.entity.AiModel;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface AiModelRepository extends JpaRepository<AiModel, String> {

  List<AiModel> findAllByOrderByNameAsc();

  List<AiModel> findByEnabledTrue();
}

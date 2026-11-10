package mnh.mri.model;

import java.util.List;
import java.util.UUID;
import mnh.mri.model.dto.CreateModelVersionRequest;
import mnh.mri.model.dto.ModelVersionDto;
import mnh.mri.model.entity.ModelStatus;
import mnh.mri.model.entity.ModelVersion;
import mnh.mri.model.repository.ModelVersionRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ModelVersionService {

  private final ModelVersionRepository repo;

  public ModelVersionService(ModelVersionRepository repo) {
    this.repo = repo;
  }

  @Transactional(readOnly = true)
  public List<ModelVersionDto> listAll() {
    return repo.findAll().stream().map(ModelVersionDto::from).toList();
  }

  @Transactional(readOnly = true)
  public List<ModelVersionDto> listApproved() {
    return repo.findByStatusOrderByCreatedAtDesc(ModelStatus.APPROVED)
        .stream().map(ModelVersionDto::from).toList();
  }

  @Transactional
  public ModelVersionDto create(CreateModelVersionRequest req, UUID createdBy) {
    if (repo.existsByNameAndVersion(req.name(), req.version())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "Model version " + req.name() + " " + req.version() + " already exists");
    }
    ModelVersion mv = new ModelVersion();
    mv.setName(req.name());
    mv.setVersion(req.version());
    mv.setDescription(req.description());
    mv.setCreatedBy(createdBy);
    return ModelVersionDto.from(repo.save(mv));
  }

  @Transactional
  public ModelVersionDto updateStatus(UUID id, String newStatus, UUID updatedBy) {
    ModelStatus targetStatus;
    try {
      targetStatus = ModelStatus.valueOf(newStatus.toUpperCase());
    } catch (IllegalArgumentException ex) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Unknown status: " + newStatus + ". Valid values: CANDIDATE, APPROVED, RETIRED");
    }

    ModelVersion mv = repo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Model version not found"));

    validateTransition(mv.getStatus(), targetStatus);

    mv.setStatus(targetStatus);
    if (targetStatus == ModelStatus.APPROVED) {
      mv.setApprovedBy(updatedBy);
    }
    return ModelVersionDto.from(repo.save(mv));
  }

  /** Returns the single APPROVED model version, or throws if none or many are approved. */
  @Transactional(readOnly = true)
  public ModelVersion requireApproved() {
    List<ModelVersion> approved = repo.findByStatusOrderByCreatedAtDesc(ModelStatus.APPROVED);
    if (approved.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY,
          "No APPROVED model version found. An ML_ENGINEER must approve a model before analysis can run.");
    }
    return approved.get(0);
  }

  private void validateTransition(ModelStatus current, ModelStatus next) {
    boolean valid = switch (current) {
      case CANDIDATE -> next == ModelStatus.APPROVED || next == ModelStatus.RETIRED;
      case APPROVED  -> next == ModelStatus.RETIRED;
      case RETIRED   -> false;
    };
    if (!valid) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "Cannot transition from " + current + " to " + next);
    }
  }
}

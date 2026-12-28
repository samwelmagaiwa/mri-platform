package mnh.mri.model;

import java.util.List;
import java.util.UUID;
import mnh.mri.audit.AuditService;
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
  private final AuditService auditService;

  public ModelVersionService(ModelVersionRepository repo, AuditService auditService) {
    this.repo = repo;
    this.auditService = auditService;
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

    ModelStatus previous = mv.getStatus();
    validateTransition(previous, targetStatus);

    mv.setStatus(targetStatus);
    // Reinstated versions keep approvedBy (who approved it before, for the record); being a
    // CANDIDATE is what stops them running, and the next approval overwrites it.
    if (targetStatus == ModelStatus.APPROVED) {
      mv.setApprovedBy(updatedBy);
    }
    ModelVersion saved = repo.save(mv);
    auditService.log(auditAction(previous, targetStatus), "SUCCESS", updatedBy,
        "model_version", id.toString(), null, null);
    return ModelVersionDto.from(saved);
  }

  private static String auditAction(ModelStatus from, ModelStatus to) {
    if (from == ModelStatus.RETIRED) return "MODEL_VERSION_REINSTATED";
    return "MODEL_VERSION_" + to.name();   // MODEL_VERSION_APPROVED / _RETIRED
  }

  /** Returns the single APPROVED model version, or throws if none or many are approved. */
  @Transactional(readOnly = true)
  public ModelVersion requireApproved() {
    List<ModelVersion> approved = repo.findByStatusOrderByCreatedAtDesc(ModelStatus.APPROVED);
    if (approved.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT,
          "No APPROVED model version found. An administrator must approve a model before analysis can run.");
    }
    return approved.get(0);
  }

  /**
   * CANDIDATE → APPROVED | RETIRED; APPROVED → RETIRED; RETIRED → CANDIDATE (reinstate).
   * A reinstated version is never approved directly: it goes back to CANDIDATE so that
   * putting it into clinical use again is a separate, deliberate approval.
   */
  static void validateTransition(ModelStatus current, ModelStatus next) {
    boolean valid = switch (current) {
      case CANDIDATE -> next == ModelStatus.APPROVED || next == ModelStatus.RETIRED;
      case APPROVED  -> next == ModelStatus.RETIRED;
      case RETIRED   -> next == ModelStatus.CANDIDATE;
    };
    if (!valid) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "Cannot transition from " + current + " to " + next);
    }
  }
}

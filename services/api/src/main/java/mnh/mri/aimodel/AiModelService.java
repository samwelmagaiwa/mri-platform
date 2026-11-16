package mnh.mri.aimodel;

import java.time.Instant;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import mnh.mri.aimodel.dto.AiModelDto;
import mnh.mri.aimodel.dto.AiPlanDto;
import mnh.mri.aimodel.entity.AiModel;
import mnh.mri.aimodel.repository.AiModelRepository;
import mnh.mri.audit.AuditService;
import mnh.mri.integration.inference.InferenceClient;
import mnh.mri.integration.inference.InferenceUnavailableException;
import mnh.mri.integration.inference.dto.InferFunction;
import mnh.mri.integration.inference.dto.InferPlan;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Administrator on/off switches for the AI models, and the single place that decides
 * which models an analysis may run. A model with no row in {@code ai_models} (e.g. newly
 * added to the inference service) is treated as switched off until an administrator
 * enables it.
 */
@Service
public class AiModelService {

  private static final Logger log = LoggerFactory.getLogger(AiModelService.class);

  private final AiModelRepository repo;
  private final StudyRepository studyRepo;
  private final InferenceClient inferenceClient;
  private final AuditService auditService;

  public AiModelService(
      AiModelRepository repo,
      StudyRepository studyRepo,
      InferenceClient inferenceClient,
      AuditService auditService) {
    this.repo = repo;
    this.studyRepo = studyRepo;
    this.inferenceClient = inferenceClient;
    this.auditService = auditService;
  }

  /** Every AI model with its switch, enriched with the inference catalogue when reachable. */
  @Transactional(readOnly = true)
  public List<AiModelDto> listAll() {
    Map<String, InferFunction> catalogue = catalogue();
    return repo.findAllByOrderByNameAsc().stream()
        .map(m -> AiModelDto.of(m, catalogue.get(m.getId()), null))
        .toList();
  }

  @Transactional
  public AiModelDto setEnabled(String id, boolean enabled, UUID adminId) {
    AiModel model = repo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "AI model not found: " + id));
    if (model.isEnabled() != enabled) {
      model.setEnabled(enabled);
      model.setUpdatedAt(Instant.now());
      model.setUpdatedBy(adminId);
      repo.save(model);
      auditService.log(enabled ? "AI_MODEL_ENABLED" : "AI_MODEL_DISABLED", "SUCCESS", adminId,
          "ai_model", id, null, null);
      log.info("AI model {} switched {} by {}", id, enabled ? "ON" : "OFF", adminId);
    }
    return AiModelDto.of(model, catalogue().get(id), null);
  }

  /**
   * The models that can be run on a study: those the inference service says fit it, minus
   * any switched off. Switched-off models are not returned at all.
   */
  @Transactional(readOnly = true)
  public AiPlanDto planForStudy(UUID studyId) {
    Study study = studyRepo.findById(studyId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));
    InferPlan plan;
    try {
      plan = inferenceClient.plan(study.getOrthancId());
    } catch (InferenceUnavailableException ex) {
      throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
          "The AI service is not reachable — try again shortly");
    }

    Map<String, AiModel> switches = repo.findAll().stream()
        .collect(Collectors.toMap(AiModel::getId, Function.identity()));
    List<InferFunction> fitting = plan.functions() == null ? List.of()
        : plan.functions().stream().filter(f -> Boolean.TRUE.equals(f.applicable())).toList();

    List<AiModelDto> runnable = fitting.stream()
        .filter(f -> switches.containsKey(f.id()) && switches.get(f.id()).isEnabled())
        .map(f -> AiModelDto.of(switches.get(f.id()), f, true))
        .toList();

    String reason = plan.reason();
    if (runnable.isEmpty() && !fitting.isEmpty()) {
      reason = "The AI models for this study are switched off by an administrator: "
          + fitting.stream().map(InferFunction::name).collect(Collectors.joining(", ")) + ".";
    }
    return new AiPlanDto(plan.modality(), plan.regions(), reason, runnable);
  }

  /**
   * Validates a run request and returns the explicit list of model ids to run.
   * An empty request means "every switched-on model". Unknown ids are rejected (400);
   * switched-off models are refused (409) — they can never be run.
   */
  @Transactional(readOnly = true)
  public List<String> resolveRunnable(Collection<String> requested) {
    Map<String, AiModel> switches = repo.findAll().stream()
        .collect(Collectors.toMap(AiModel::getId, Function.identity()));

    if (requested == null || requested.isEmpty()) {
      List<String> all = switches.values().stream()
          .filter(AiModel::isEnabled).map(AiModel::getId).sorted().toList();
      if (all.isEmpty()) {
        throw new ResponseStatusException(HttpStatus.CONFLICT,
            "All AI models are switched off by an administrator.");
      }
      return all;
    }

    Set<String> wanted = new LinkedHashSet<>(requested);
    List<String> unknown = wanted.stream().filter(id -> !switches.containsKey(id)).toList();
    if (!unknown.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Unknown AI model: " + String.join(", ", unknown));
    }
    List<String> off = wanted.stream().filter(id -> !switches.get(id).isEnabled())
        .map(id -> switches.get(id).getName()).toList();
    if (!off.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "Switched off by an administrator: " + String.join(", ", off));
    }
    return List.copyOf(wanted);
  }

  /** Ids of every switched-on model, sorted. */
  @Transactional(readOnly = true)
  public List<String> enabledIds() {
    return repo.findByEnabledTrue().stream().map(AiModel::getId).sorted().toList();
  }

  /** Of the given ids, those still switched on (used when an analysis is retried). */
  @Transactional(readOnly = true)
  public List<String> stillEnabled(Collection<String> ids) {
    Set<String> on = repo.findByEnabledTrue().stream().map(AiModel::getId).collect(Collectors.toSet());
    return ids.stream().filter(on::contains).toList();
  }

  private Map<String, InferFunction> catalogue() {
    try {
      return inferenceClient.listFunctions().stream()
          .collect(Collectors.toMap(InferFunction::id, Function.identity(), (a, b) -> a));
    } catch (InferenceUnavailableException ex) {
      log.warn("AI catalogue unavailable: {}", ex.getMessage());
      return Map.of();
    }
  }
}

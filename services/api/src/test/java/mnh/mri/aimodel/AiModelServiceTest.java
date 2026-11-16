package mnh.mri.aimodel;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.aimodel.dto.AiPlanDto;
import mnh.mri.aimodel.entity.AiModel;
import mnh.mri.aimodel.repository.AiModelRepository;
import mnh.mri.audit.AuditService;
import mnh.mri.integration.inference.InferenceClient;
import mnh.mri.integration.inference.dto.InferFunction;
import mnh.mri.integration.inference.dto.InferPlan;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class AiModelServiceTest {

  private static final String LUNG = "lung-nodule-detection";
  private static final String PANCREAS = "pancreatic-lesion-detection";
  private static final String ORGANS = "abdominal-organ-volumetry";

  private AiModelRepository repo;
  private StudyRepository studyRepo;
  private InferenceClient inferenceClient;
  private AuditService auditService;
  private AiModelService service;
  private AiModel lung;
  private AiModel pancreas;
  private AiModel organs;

  private static AiModel model(String id, String name, boolean enabled) {
    AiModel m = new AiModel();
    m.setId(id);
    m.setName(name);
    m.setEnabled(enabled);
    return m;
  }

  private static InferFunction fn(String id, String name, boolean applicable) {
    return new InferFunction(id, name, "", "CT", "chest", "2–5", true, applicable);
  }

  @BeforeEach
  void setUp() {
    repo = mock(AiModelRepository.class);
    studyRepo = mock(StudyRepository.class);
    inferenceClient = mock(InferenceClient.class);
    auditService = mock(AuditService.class);
    service = new AiModelService(repo, studyRepo, inferenceClient, auditService);
    lung = model(LUNG, "Lung Nodule Detection", true);
    pancreas = model(PANCREAS, "Pancreatic Lesion Detection", true);
    organs = model(ORGANS, "Abdominal Organ Volumetry", false);
    when(repo.findAll()).thenReturn(List.of(lung, pancreas, organs));
    when(repo.findByEnabledTrue()).thenReturn(List.of(lung, pancreas));
  }

  @Test
  void emptyRequestRunsEverySwitchedOnModelOnly() {
    assertThat(service.resolveRunnable(null)).containsExactly(LUNG, PANCREAS);
    assertThat(service.resolveRunnable(List.of())).doesNotContain(ORGANS);
  }

  @Test
  void switchedOffModelIsRefused() {
    assertThatThrownBy(() -> service.resolveRunnable(List.of(LUNG, ORGANS)))
        .isInstanceOf(ResponseStatusException.class)
        .hasMessageContaining("Switched off")
        .satisfies(ex -> assertThat(((ResponseStatusException) ex).getStatusCode())
            .isEqualTo(HttpStatus.CONFLICT));
  }

  @Test
  void unknownModelIsRejected() {
    assertThatThrownBy(() -> service.resolveRunnable(List.of("made-up-model")))
        .isInstanceOf(ResponseStatusException.class)
        .satisfies(ex -> assertThat(((ResponseStatusException) ex).getStatusCode())
            .isEqualTo(HttpStatus.BAD_REQUEST));
  }

  @Test
  void nothingRunsWhenEveryModelIsOff() {
    lung.setEnabled(false);
    pancreas.setEnabled(false);
    assertThatThrownBy(() -> service.resolveRunnable(null))
        .hasMessageContaining("All AI models are switched off");
  }

  @Test
  void studyPlanListsOnlyFittingAndSwitchedOnModels() {
    UUID studyId = UUID.randomUUID();
    Study study = new Study();
    study.setOrthancId("orthanc-1");
    when(studyRepo.findById(studyId)).thenReturn(Optional.of(study));
    when(inferenceClient.plan("orthanc-1")).thenReturn(new InferPlan("orthanc-1", "CT",
        List.of("chest", "abdomen"), List.of(
            fn(LUNG, "Lung Nodule Detection", true),
            fn(PANCREAS, "Pancreatic Lesion Detection", true),
            fn(ORGANS, "Abdominal Organ Volumetry", true),
            fn("brain-tumour-segmentation", "Brain Tumour Segmentation", false)),
        null));

    AiPlanDto plan = service.planForStudy(studyId);

    assertThat(plan.functions()).extracting("id").containsExactly(LUNG, PANCREAS);
    assertThat(plan.reason()).isNull();
  }

  @Test
  void studyPlanExplainsWhenFittingModelsAreAllOff() {
    UUID studyId = UUID.randomUUID();
    Study study = new Study();
    study.setOrthancId("orthanc-1");
    when(studyRepo.findById(studyId)).thenReturn(Optional.of(study));
    when(inferenceClient.plan("orthanc-1")).thenReturn(new InferPlan("orthanc-1", "CT",
        List.of("abdomen"), List.of(fn(ORGANS, "Abdominal Organ Volumetry", true)), null));

    AiPlanDto plan = service.planForStudy(studyId);

    assertThat(plan.functions()).isEmpty();
    assertThat(plan.reason()).contains("switched off").contains("Abdominal Organ Volumetry");
  }

  @Test
  void switchingIsAuditedOnlyWhenTheValueChanges() {
    UUID admin = UUID.randomUUID();
    when(repo.findById(ORGANS)).thenReturn(Optional.of(organs));
    when(repo.findById(LUNG)).thenReturn(Optional.of(lung));
    when(inferenceClient.listFunctions()).thenReturn(List.of());

    assertThat(service.setEnabled(ORGANS, true, admin).enabled()).isTrue();
    assertThat(organs.getUpdatedBy()).isEqualTo(admin);
    verify(auditService).log(eq("AI_MODEL_ENABLED"), eq("SUCCESS"), eq(admin), eq("ai_model"),
        eq(ORGANS), isNull(), isNull());

    service.setEnabled(LUNG, true, admin);               // already on → no change, no audit
    verify(auditService, never()).log(eq("AI_MODEL_ENABLED"), anyString(), any(), anyString(),
        eq(LUNG), any(), any());
  }
}

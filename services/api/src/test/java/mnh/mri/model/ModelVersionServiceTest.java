package mnh.mri.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.model.dto.ModelVersionDto;
import mnh.mri.model.entity.ModelStatus;
import mnh.mri.model.entity.ModelVersion;
import mnh.mri.model.repository.ModelVersionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class ModelVersionServiceTest {

  private ModelVersionRepository repo;
  private AuditService audit;
  private ModelVersionService service;
  private final UUID admin = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    repo = mock(ModelVersionRepository.class);
    audit = mock(AuditService.class);
    service = new ModelVersionService(repo, audit);
    when(repo.save(any(ModelVersion.class))).thenAnswer(inv -> inv.getArgument(0));
  }

  private ModelVersion version(ModelStatus status) {
    ModelVersion mv = new ModelVersion();
    mv.setId(UUID.randomUUID());
    mv.setName("brain-tumour-seg");
    mv.setVersion("1.0.0");
    mv.setStatus(status);
    mv.setApprovedBy(UUID.randomUUID());
    when(repo.findById(mv.getId())).thenReturn(Optional.of(mv));
    return mv;
  }

  @Test
  void retiredVersionCanBeReinstatedAsCandidateKeepingItsApprovalHistory() {
    ModelVersion mv = version(ModelStatus.RETIRED);
    UUID originalApprover = mv.getApprovedBy();

    ModelVersionDto dto = service.updateStatus(mv.getId(), "CANDIDATE", admin);

    assertThat(dto.status()).isEqualTo("CANDIDATE");
    assertThat(mv.getApprovedBy()).isEqualTo(originalApprover);
    verify(audit).log(eq("MODEL_VERSION_REINSTATED"), eq("SUCCESS"), eq(admin),
        eq("model_version"), eq(mv.getId().toString()), any(), any());
  }

  @Test
  void reinstatedVersionMustBeApprovedAgainBeforeUse() {
    ModelVersion mv = version(ModelStatus.RETIRED);

    assertThatThrownBy(() -> service.updateStatus(mv.getId(), "APPROVED", admin))
        .isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));

    service.updateStatus(mv.getId(), "CANDIDATE", admin);
    service.updateStatus(mv.getId(), "APPROVED", admin);
    assertThat(mv.getStatus()).isEqualTo(ModelStatus.APPROVED);
    assertThat(mv.getApprovedBy()).isEqualTo(admin);
    verify(audit).log(eq("MODEL_VERSION_APPROVED"), eq("SUCCESS"), eq(admin),
        eq("model_version"), eq(mv.getId().toString()), any(), any());
  }

  @Test
  void lifecycleRules() {
    ModelVersionService.validateTransition(ModelStatus.CANDIDATE, ModelStatus.APPROVED);
    ModelVersionService.validateTransition(ModelStatus.CANDIDATE, ModelStatus.RETIRED);
    ModelVersionService.validateTransition(ModelStatus.APPROVED, ModelStatus.RETIRED);
    ModelVersionService.validateTransition(ModelStatus.RETIRED, ModelStatus.CANDIDATE);

    assertThatThrownBy(() -> ModelVersionService.validateTransition(ModelStatus.APPROVED, ModelStatus.CANDIDATE))
        .isInstanceOf(ResponseStatusException.class);
    assertThatThrownBy(() -> ModelVersionService.validateTransition(ModelStatus.RETIRED, ModelStatus.RETIRED))
        .isInstanceOf(ResponseStatusException.class);
  }
}

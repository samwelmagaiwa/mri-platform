package mnh.mri.share;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.verify;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.web.server.ResponseStatusException;

@ExtendWith(MockitoExtension.class)
class StudyShareLinkServiceTest {

  @Mock StudyShareLinkRepository shareRepo;
  @Mock StudyRepository studyRepo;
  @Mock UserRepository userRepo;
  @Mock AuditService auditService;

  @InjectMocks StudyShareLinkService service;

  @Test
  void create_returnsTokenAndSavesHashedLink() {
    UUID studyId = UUID.randomUUID();
    UUID userId = UUID.randomUUID();
    Study study = new Study();
    study.setId(studyId);
    given(studyRepo.findById(studyId)).willReturn(Optional.of(study));
    given(shareRepo.save(any())).willAnswer(inv -> inv.getArgument(0));
    given(userRepo.findById(userId)).willReturn(Optional.empty());

    var result = service.create(studyId, userId);

    assertThat(result.token()).isNotNull().isNotBlank();
    assertThat(result.expiresAt()).isAfter(Instant.now());
    verify(shareRepo).save(any());
    verify(auditService).log(any(), any(), any(), any(), any(), any(), any());
  }

  @Test
  void create_throwsWhenStudyNotFound() {
    UUID studyId = UUID.randomUUID();
    given(studyRepo.findById(studyId)).willReturn(Optional.empty());

    assertThatThrownBy(() -> service.create(studyId, UUID.randomUUID()))
        .isInstanceOf(ResponseStatusException.class);
  }

  @Test
  void validateToken_throwsWhenExpired() {
    // Build an expired link
    StudyShareLink link = new StudyShareLink();
    Study study = new Study();
    study.setId(UUID.randomUUID());
    link.setStudy(study);
    link.setExpiresAt(Instant.now().minus(1, ChronoUnit.HOURS));

    // We need to supply a token whose hash matches; use real sha256 via service internals
    // by supplying a known token value. Any token works since we control the repo mock.
    String fakeToken = "some_test_token_value_123";
    given(shareRepo.findByTokenHash(any())).willReturn(Optional.of(link));

    assertThatThrownBy(() -> service.validateToken(fakeToken))
        .isInstanceOf(ResponseStatusException.class)
        .hasMessageContaining("expired");
  }

  @Test
  void validateToken_throwsWhenRevoked() {
    StudyShareLink link = new StudyShareLink();
    Study study = new Study();
    study.setId(UUID.randomUUID());
    link.setStudy(study);
    link.setExpiresAt(Instant.now().plus(72, ChronoUnit.HOURS));
    link.setRevokedAt(Instant.now().minus(1, ChronoUnit.HOURS));

    given(shareRepo.findByTokenHash(any())).willReturn(Optional.of(link));

    assertThatThrownBy(() -> service.validateToken("any_token"))
        .isInstanceOf(ResponseStatusException.class);
  }

  @Test
  void revoke_setsRevokedAt() {
    UUID linkId = UUID.randomUUID();
    UUID userId = UUID.randomUUID();
    StudyShareLink link = new StudyShareLink();
    Study study = new Study();
    study.setId(UUID.randomUUID());
    link.setStudy(study);
    link.setExpiresAt(Instant.now().plus(72, ChronoUnit.HOURS));
    given(shareRepo.findById(linkId)).willReturn(Optional.of(link));
    given(shareRepo.save(any())).willAnswer(inv -> inv.getArgument(0));

    service.revoke(linkId, userId);

    assertThat(link.getRevokedAt()).isNotNull();
    verify(auditService).log(any(), any(), any(), any(), any(), any(), any());
  }
}

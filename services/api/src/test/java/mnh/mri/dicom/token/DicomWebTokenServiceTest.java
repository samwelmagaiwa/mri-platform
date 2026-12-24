package mnh.mri.dicom.token;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.Role;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.dicom.token.dto.CreateDicomWebTokenRequest;
import mnh.mri.dicom.token.dto.IssuedDicomWebTokenDto;
import mnh.mri.dicom.token.entity.DicomWebToken;
import mnh.mri.dicom.token.repository.DicomWebTokenRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class DicomWebTokenServiceTest {

  private static final String STUDY_UID = "1.2.840.113619.2.55.3.7";

  private DicomWebTokenRepository tokenRepo;
  private UserRepository userRepo;
  private StudyRepository studyRepo;
  private AuditService audit;
  private DicomWebTokenService service;
  private User radiologist;

  @BeforeEach
  void setUp() {
    tokenRepo = mock(DicomWebTokenRepository.class);
    userRepo = mock(UserRepository.class);
    studyRepo = mock(StudyRepository.class);
    audit = mock(AuditService.class);
    service = new DicomWebTokenService(tokenRepo, userRepo, studyRepo, audit);
    when(tokenRepo.save(any(DicomWebToken.class))).thenAnswer(inv -> inv.getArgument(0));

    radiologist = user("RADIOLOGIST");
    when(userRepo.findById(radiologist.getId())).thenReturn(Optional.of(radiologist));
  }

  private static User user(String role) {
    User u = new User();
    u.setId(UUID.randomUUID());
    u.setUsername("u-" + role.toLowerCase());
    u.setRoles(Set.of(new Role(role)));
    return u;
  }

  /** Issues a personal token and makes the repository return it for its hash. */
  private IssuedDicomWebTokenDto issueStored(User owner) {
    when(tokenRepo.findActivePersonal(eq(owner.getId()), any())).thenReturn(List.of());
    IssuedDicomWebTokenDto issued =
        service.createPersonal(owner.getId(), new CreateDicomWebTokenRequest("WS-1", 30), "10.0.0.1", "ua");
    ArgumentCaptor<DicomWebToken> saved = ArgumentCaptor.forClass(DicomWebToken.class);
    verify(tokenRepo).save(saved.capture());
    when(tokenRepo.findByTokenHash(saved.getValue().getTokenHash())).thenReturn(Optional.of(saved.getValue()));
    return issued;
  }

  @Test
  void issuedSecretIsPrefixedAndOnlyItsHashIsStored() {
    IssuedDicomWebTokenDto issued = issueStored(radiologist);

    assertThat(issued.secret()).startsWith(DicomWebTokenService.TOKEN_PREFIX).hasSizeGreaterThan(40);
    ArgumentCaptor<DicomWebToken> saved = ArgumentCaptor.forClass(DicomWebToken.class);
    verify(tokenRepo).save(saved.capture());
    assertThat(saved.getValue().getTokenHash())
        .isEqualTo(DicomWebTokenService.sha256(issued.secret()))
        .doesNotContain(issued.secret());
    assertThat(saved.getValue().getStudyUid()).isNull();
    verify(audit).log(eq("DICOMWEB_TOKEN_CREATED"), eq("SUCCESS"), eq(radiologist.getId()),
        eq("dicomweb_token"), anyString(), eq("10.0.0.1"), eq("ua"));
  }

  @Test
  void validTokenAuthenticatesWithOwnersRoles() {
    IssuedDicomWebTokenDto issued = issueStored(radiologist);

    Optional<DicomWebTokenGrant> grant = service.authenticate(issued.secret());

    assertThat(grant).isPresent();
    assertThat(grant.get().userId()).isEqualTo(radiologist.getId());
    assertThat(grant.get().roles()).containsExactly("RADIOLOGIST");
    assertThat(grant.get().studyUid()).isNull();
  }

  @Test
  void unknownJwtShapedOrMissingTokensAreRejected() {
    assertThat(service.authenticate(null)).isEmpty();
    assertThat(service.authenticate("eyJhbGciOiJIUzI1NiJ9.x.y")).isEmpty();
    assertThat(service.authenticate(DicomWebTokenService.TOKEN_PREFIX + "unknown")).isEmpty();
  }

  @Test
  void revokedOrExpiredTokenIsRejected() {
    IssuedDicomWebTokenDto issued = issueStored(radiologist);
    DicomWebToken stored = tokenRepo.findByTokenHash(DicomWebTokenService.sha256(issued.secret())).orElseThrow();

    stored.setRevokedAt(Instant.now());
    assertThat(service.authenticate(issued.secret())).isEmpty();

    stored.setRevokedAt(null);
    stored.setExpiresAt(Instant.now().minusSeconds(1));
    assertThat(service.authenticate(issued.secret())).isEmpty();
  }

  @Test
  void deactivatedOwnerOrDisallowedRoleDisablesToken() {
    IssuedDicomWebTokenDto issued = issueStored(radiologist);

    radiologist.setActive(false);
    assertThat(service.authenticate(issued.secret())).isEmpty();

    radiologist.setActive(true);
    radiologist.setRoles(Set.of(new Role("CLINICIAN")));
    assertThat(service.authenticate(issued.secret())).isEmpty();
  }

  @Test
  void ownerWhoMustChangeTheirPasswordCannotUseTheToken() {
    IssuedDicomWebTokenDto issued = issueStored(radiologist);

    radiologist.setMustChangePassword(true);
    assertThat(service.authenticate(issued.secret())).isEmpty();
  }

  @Test
  void personalTokenLimitIsEnforced() {
    List<DicomWebToken> five = Collections.nCopies(
        DicomWebTokenService.MAX_ACTIVE_PERSONAL_TOKENS, new DicomWebToken());
    when(tokenRepo.findActivePersonal(eq(radiologist.getId()), any())).thenReturn(five);

    assertThatThrownBy(() -> service.createPersonal(
            radiologist.getId(), new CreateDicomWebTokenRequest("WS-6", 30), null, null))
        .isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
    verify(tokenRepo, never()).save(any());
  }

  @Test
  void launchTokenIsScopedToTheStudyAndShortLived() {
    Study study = new Study();
    study.setStudyInstanceUid(STUDY_UID);
    UUID studyId = UUID.randomUUID();
    when(studyRepo.findById(studyId)).thenReturn(Optional.of(study));

    IssuedDicomWebTokenDto issued = service.createLaunch(radiologist.getId(), studyId, null, null);

    assertThat(issued.studyUid()).isEqualTo(STUDY_UID);
    assertThat(issued.token().expiresAt())
        .isBefore(Instant.now().plus(DicomWebTokenService.LAUNCH_TOKEN_LIFETIME).plusSeconds(5))
        .isAfter(Instant.now().plus(DicomWebTokenService.LAUNCH_TOKEN_LIFETIME).minus(Duration.ofMinutes(1)));
    verify(audit).log(eq("SLICER_LAUNCH"), eq("SUCCESS"), eq(radiologist.getId()),
        eq("study"), eq(studyId.toString()), any(), any());
  }

  @Test
  void launchFailsWhileStudyUidIsUnknown() {
    UUID studyId = UUID.randomUUID();
    when(studyRepo.findById(studyId)).thenReturn(Optional.of(new Study()));

    assertThatThrownBy(() -> service.createLaunch(radiologist.getId(), studyId, null, null))
        .isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
  }

  @Test
  void cannotRevokeSomeoneElsesToken() {
    DicomWebToken other = new DicomWebToken();
    other.setUserId(UUID.randomUUID());
    when(tokenRepo.findById(other.getId())).thenReturn(Optional.of(other));

    assertThatThrownBy(() -> service.revoke(radiologist.getId(), other.getId(), null, null))
        .isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    assertThat(other.getRevokedAt()).isNull();
  }

  @Test
  void studyAccessIsAuditedOncePerWindowButStoresAlways() {
    DicomWebTokenGrant grant = new DicomWebTokenGrant(
        UUID.randomUUID(), radiologist.getId(), List.of("RADIOLOGIST"), null, Set.of(), Instant.now());
    String path = "/studies/" + STUDY_UID + "/series";

    service.recordUse(grant, "GET", path, null, null);
    service.recordUse(grant, "GET", path + "/1.2/metadata", null, null);
    service.recordUse(grant, "POST", "/studies/" + STUDY_UID, null, null);
    service.recordUse(grant, "POST", "/studies/" + STUDY_UID, null, null);

    verify(audit, times(1)).log(eq("DICOMWEB_TOKEN_STUDY_ACCESS"), eq("SUCCESS"), eq(radiologist.getId()),
        eq("study"), eq(STUDY_UID), any(), any());
    verify(audit, times(2)).log(eq("DICOMWEB_TOKEN_STORE"), eq("SUCCESS"), eq(radiologist.getId()),
        eq("study"), eq(STUDY_UID), any(), any());
    // last_used_at was just set: no extra write
    verify(tokenRepo, never()).touch(any(), any());
  }

  @Test
  void seriesScopedLaunchTokenCarriesItsSeriesIntoTheGrant() {
    Study study = new Study();
    study.setStudyInstanceUid(STUDY_UID);
    UUID studyId = UUID.randomUUID();
    when(studyRepo.findById(studyId)).thenReturn(Optional.of(study));

    IssuedDicomWebTokenDto issued = service.createLaunch(
        radiologist.getId(), studyId, List.of("1.2.3.4", " 1.2.3.9 ", "1.2.3.4"), null, null);
    ArgumentCaptor<DicomWebToken> saved = ArgumentCaptor.forClass(DicomWebToken.class);
    verify(tokenRepo).save(saved.capture());
    when(tokenRepo.findByTokenHash(saved.getValue().getTokenHash())).thenReturn(Optional.of(saved.getValue()));

    assertThat(saved.getValue().getSeriesUids()).isEqualTo("1.2.3.4,1.2.3.9");
    assertThat(service.authenticate(issued.secret()).orElseThrow().seriesUids())
        .containsExactlyInAnyOrder("1.2.3.4", "1.2.3.9");
  }
}

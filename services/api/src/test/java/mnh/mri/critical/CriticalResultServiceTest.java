package mnh.mri.critical;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.critical.dto.CriticalDtos.FlagRequest;
import mnh.mri.critical.dto.CriticalDtos.VerbalAckRequest;
import mnh.mri.critical.entity.CriticalResult;
import mnh.mri.critical.entity.CriticalResultEvent;
import mnh.mri.critical.entity.CriticalSeverity;
import mnh.mri.critical.entity.CriticalStatus;
import mnh.mri.critical.repository.CriticalResultEventRepository;
import mnh.mri.critical.repository.CriticalResultRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class CriticalResultServiceTest {

  private CriticalResultRepository repo;
  private CriticalResultEventRepository events;
  private StudyRepository studyRepo;
  private CriticalResultNotifier notifier;
  private CriticalResultService service;
  private final List<String> eventTypes = new ArrayList<>();
  private final UUID radiologist = UUID.randomUUID();
  private Study study;

  @BeforeEach
  void setUp() {
    repo = mock(CriticalResultRepository.class);
    events = mock(CriticalResultEventRepository.class);
    studyRepo = mock(StudyRepository.class);
    notifier = mock(CriticalResultNotifier.class);
    service = new CriticalResultService(repo, events, studyRepo, mock(UserRepository.class), notifier,
        mock(AuditService.class), mnh.mri.settings.SystemSettings.fixed(java.util.Map.of(
        mnh.mri.settings.SettingKey.CRITICAL_ESCALATION_EMAILS, "duty@mnh.go.tz, hod@mnh.go.tz")));
    study = new Study();
    study.setId(UUID.randomUUID());
    study.setAccessionNumber("MNH26112000001");
    when(studyRepo.findById(study.getId())).thenReturn(Optional.of(study));
    when(repo.save(any())).thenAnswer(inv -> {
      CriticalResult cr = inv.getArgument(0);
      if (cr.getId() == null) cr.setId(UUID.randomUUID());
      when(repo.findById(cr.getId())).thenReturn(Optional.of(cr));
      return cr;
    });
    when(events.save(any())).thenAnswer(inv -> {
      eventTypes.add(((CriticalResultEvent) inv.getArgument(0)).getEventType());
      return inv.getArgument(0);
    });
  }

  private static FlagRequest req(CriticalSeverity s, String email) {
    return new FlagRequest(s, "Large right tension pneumothorax", "Dr. Juma (ED)", email, "+255 700 000 000");
  }

  @Test
  void flagSetsTheDeadlineBySeverityAndStoresOnlyTheTokenHash() {
    when(notifier.notifyRecipient(any(), anyString(), anyString()))
        .thenReturn(new CriticalResultNotifier.Outcome(true, "Email sent"));

    Instant before = Instant.now();
    var r = service.flag(study.getId(), req(CriticalSeverity.CRITICAL, "juma@mnh.go.tz"), radiologist);

    assertThat(r.notified()).isTrue();
    assertThat(Duration.between(before, r.result().ackDueAt()).toMinutes()).isBetween(59L, 60L);
    assertThat(eventTypes).containsExactly("FLAGGED", "NOTIFIED");
    CriticalResult saved = repo.findById(r.result().id()).orElseThrow();
    assertThat(saved.getAckTokenHash()).hasSize(64).matches("[0-9a-f]{64}");
  }

  @Test
  void whenTheClinicianCannotBeEmailedTheFlagSaysSoAndAsksForACall() {
    when(notifier.notifyRecipient(any(), any(), anyString()))
        .thenReturn(new CriticalResultNotifier.Outcome(false, "Email is not configured on the server (MAIL_HOST)"));

    var r = service.flag(study.getId(), req(CriticalSeverity.URGENT, null), radiologist);

    assertThat(r.notified()).isFalse();
    assertThat(r.notificationDetail()).contains("phone the clinician");
    assertThat(eventTypes).containsExactly("FLAGGED", "NOT_NOTIFIED");
    assertThat(r.result().status()).isEqualTo(CriticalStatus.OPEN);
  }

  @Test
  void linkAcknowledgementClosesTheLoopOnceAndStaysReadable() {
    CriticalResult cr = open(Instant.now().plus(Duration.ofHours(1)));
    String token = "a-sufficiently-long-test-token-value";
    cr.setAckTokenHash(CriticalResultService.sha256(token));
    cr.setAckTokenExpiresAt(Instant.now().plus(Duration.ofDays(7)));
    when(repo.findByAckTokenHash(cr.getAckTokenHash())).thenReturn(Optional.of(cr));

    var first = service.acknowledgeByLink(token, "Dr. Juma");
    var second = service.acknowledgeByLink(token, "Someone Else");

    assertThat(first.status()).isEqualTo(CriticalStatus.ACKNOWLEDGED);
    assertThat(second.acknowledgedByName()).isEqualTo("Dr. Juma");
    assertThat(eventTypes).containsExactly("ACKNOWLEDGED");
    assertThat(cr.getNextEscalationAt()).isNull();
  }

  @Test
  void expiredOrUnknownLinksAreRefused() {
    CriticalResult cr = open(Instant.now());
    String token = "another-long-enough-test-token-xyz";
    cr.setAckTokenHash(CriticalResultService.sha256(token));
    cr.setAckTokenExpiresAt(Instant.now().minusSeconds(1));
    when(repo.findByAckTokenHash(cr.getAckTokenHash())).thenReturn(Optional.of(cr));
    when(repo.findByAckTokenHash(CriticalResultService.sha256("unknown-token-of-enough-length"))).thenReturn(Optional.empty());

    assertThatThrownBy(() -> service.acknowledgeByLink(token, "Dr. Juma")).hasMessageContaining("expired");
    assertThatThrownBy(() -> service.viewByToken("unknown-token-of-enough-length")).hasMessageContaining("Invalid");
    assertThat(cr.getStatus()).isEqualTo(CriticalStatus.OPEN);
  }

  @Test
  void verbalAcknowledgementNeedsAnOpenResult() {
    CriticalResult cr = open(Instant.now());
    service.documentVerbal(cr.getId(), new VerbalAckRequest("Dr. Juma", true, "by phone"), radiologist);
    assertThat(cr.getStatus()).isEqualTo(CriticalStatus.ACKNOWLEDGED);
    assertThat(cr.getAcknowledgedMethod()).isEqualTo("VERBAL");

    assertThatThrownBy(() -> service.documentVerbal(cr.getId(), new VerbalAckRequest("x", true, null), radiologist))
        .isInstanceOf(ResponseStatusException.class).hasMessageContaining("already ACKNOWLEDGED");
  }

  @Test
  void overdueResultsEscalateRepeatedlyUntilAcknowledged() {
    CriticalResult cr = open(Instant.now().minus(Duration.ofMinutes(5)));
    cr.setNextEscalationAt(cr.getAckDueAt());
    when(repo.findByStatusAndNextEscalationAtLessThanEqual(any(), any())).thenReturn(List.of(cr));
    when(notifier.notifyEscalation(any(), any(), anyList()))
        .thenReturn(new CriticalResultNotifier.Outcome(true, "Email sent"));

    service.escalateOverdue();

    assertThat(cr.getEscalationLevel()).isEqualTo((short) 1);
    assertThat(cr.getNextEscalationAt()).isAfter(Instant.now().plus(Duration.ofMinutes(14)));
    assertThat(eventTypes).containsExactly("ESCALATED");

    cr.setStatus(CriticalStatus.ACKNOWLEDGED);                 // closed before the next run
    service.escalateOverdue();
    assertThat(cr.getEscalationLevel()).isEqualTo((short) 1);
    verify(notifier, never()).notifyRecipient(any(), any(), any());
  }

  private CriticalResult open(Instant due) {
    CriticalResult cr = new CriticalResult();
    cr.setId(UUID.randomUUID());
    cr.setStudyId(study.getId());
    cr.setSeverity(CriticalSeverity.CRITICAL);
    cr.setFinding("finding");
    cr.setRecipientName("Dr. Juma");
    cr.setFlaggedBy(radiologist);
    cr.setAckDueAt(due);
    when(repo.findById(cr.getId())).thenReturn(Optional.of(cr));
    return cr;
  }
}

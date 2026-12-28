package mnh.mri.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.AuditLog;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.AuditLogRepository;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.report.DicomSrService.Copies;
import mnh.mri.report.DicomSrService.SrRef;
import mnh.mri.report.ReportSrService.Backfill;
import mnh.mri.report.ReportSrService.Outcome;
import mnh.mri.report.entity.Addendum;
import mnh.mri.report.entity.Report;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.report.repository.AddendumRepository;
import mnh.mri.report.repository.ReportRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.client.ResourceAccessException;

/** Which SR is written, recorded or left alone, and on whose authority. */
class ReportSrServiceTest {

  private static final Instant SIGNED_AT = Instant.parse("2026-01-02T10:15:00Z");
  private static final SrRef NEW = new SrRef("2.25.1", "2.25.2");

  private final ReportRepository reports = mock(ReportRepository.class);
  private final AddendumRepository addenda = mock(AddendumRepository.class);
  private final AuditLogRepository auditLog = mock(AuditLogRepository.class);
  private final UserRepository users = mock(UserRepository.class);
  private final DicomSrService sr = mock(DicomSrService.class);
  private final AuditService audit = mock(AuditService.class);
  private final ReportSrService service = new ReportSrService(
      reports, addenda, auditLog, users, sr, audit, mock(PlatformTransactionManager.class));

  private final UUID actor = UUID.randomUUID();
  private final Report report = signed();

  @BeforeEach
  void aSignedReportWithoutACopy() {
    holds(report, List.of());
    when(sr.findCopies(any(), any(), any())).thenReturn(new Copies(Optional.empty(), List.of()));
    when(sr.store(any(), any(), any(), any())).thenReturn(NEW);
  }

  @Test
  void writesTheMissingCopyAndRecordsIt() {
    assertThat(service.store(report.getId(), "dr.reader", actor)).isEqualTo(Outcome.STORED);

    verify(sr).store(report, List.of(), "dr.reader", List.of());
    verify(reports).recordSr(eq(report.getId()), eq("2.25.1"), eq("2.25.2"), eq(0), any());
    verify(audit).log("REPORT_SR_STORED", "SUCCESS", actor, "report", report.getId().toString(), null, null,
        Map.of("addenda", "0", "sopInstanceUid", "2.25.2"));
  }

  @Test
  void recordsACopyThePacsAlreadyHoldsInsteadOfWritingAnother() {
    when(sr.findCopies(any(), any(), any()))
        .thenReturn(new Copies(Optional.of(new SrRef("2.25.7", "2.25.8")), List.of()));

    assertThat(service.store(report.getId(), "dr.reader", actor)).isEqualTo(Outcome.ALREADY_IN_PACS);

    verify(sr, never()).store(any(), any(), any(), any());
    verify(reports).recordSr(eq(report.getId()), eq("2.25.7"), eq("2.25.8"), eq(0), any());
  }

  @Test
  void anUnrecordedCopyThatDiffersBecomesThePredecessor() {
    SrRef stale = new SrRef("2.25.7", "2.25.8");
    when(sr.findCopies(any(), any(), any())).thenReturn(new Copies(Optional.empty(), List.of(stale)));

    service.store(report.getId(), "dr.reader", actor);

    verify(sr).store(report, List.of(), "dr.reader", List.of(stale));
  }

  @Test
  void anAddendumSupersedesTheRecordedCopyInTheSignersName() {
    recorded(0);
    List<Addendum> one = List.of(new Addendum());
    holds(report, one);
    signedBy("dr.signer", SIGNED_AT.plusMillis(20));

    assertThat(service.store(report.getId(), null, actor)).isEqualTo(Outcome.STORED);

    verify(sr).store(report, one, "dr.signer", List.of(new SrRef("2.25.3", "2.25.4")));
    verify(reports).recordSr(eq(report.getId()), eq("2.25.1"), eq("2.25.2"), eq(1), any());
    // The recorded copy is the predecessor; the PACS is not searched for others.
    verify(sr, never()).findCopies(any(), any(), any());
  }

  @Test
  void anAuditEntryFromBeforeTheSignatureIsNotTheSigners() {
    // An earlier attempt that was rolled back also left an entry behind.
    UUID earlier = UUID.randomUUID();
    UUID real = UUID.randomUUID();
    signingEntries(entry(earlier, SIGNED_AT.minusSeconds(60)), entry(real, SIGNED_AT.plusMillis(5)));
    user(earlier, "dr.earlier");
    user(real, "dr.real");

    service.store(report.getId(), null, actor);

    verify(sr).store(report, List.of(), "dr.real", List.of());
  }

  @Test
  void nothingIsWrittenWhenTwoPeopleCouldHaveSigned() {
    UUID one = UUID.randomUUID();
    UUID other = UUID.randomUUID();
    signingEntries(entry(one, SIGNED_AT.plusMillis(5)), entry(other, SIGNED_AT.plusSeconds(30)));
    user(one, "dr.one");
    user(other, "dr.other");

    assertThatThrownBy(() -> service.store(report.getId(), null, actor))
        .isInstanceOf(ReportSrException.class)
        .hasMessageContaining("audit log");

    verifyNoInteractions(sr);
  }

  @Test
  void nothingIsWrittenWhenTheSignerIsUnknown() {
    signingEntries();

    assertThatThrownBy(() -> service.store(report.getId(), null, actor))
        .isInstanceOf(ReportSrException.class)
        .hasMessageContaining("audit log");

    verifyNoInteractions(sr);
    verify(reports, never()).recordSr(any(), any(), any(), anyInt(), any());
  }

  @Test
  void anUpToDateCopyIsLeftAlone() {
    recorded(0);

    assertThat(service.store(report.getId(), "dr.reader", actor)).isEqualTo(Outcome.UP_TO_DATE);

    verifyNoInteractions(sr, audit);
  }

  @Test
  void aDraftHasNoCopy() {
    report.setStatus(ReportStatus.DRAFT);

    assertThatThrownBy(() -> service.store(report.getId(), "dr.reader", actor))
        .isInstanceOf(ReportSrException.class);

    verifyNoInteractions(sr);
  }

  @Test
  void nothingIsRecordedWhenThePacsFails() {
    when(sr.store(any(), any(), any(), any())).thenThrow(new ResourceAccessException("http://orthanc:8042 down"));

    assertThatThrownBy(() -> service.store(report.getId(), "dr.reader", actor))
        .isInstanceOf(ReportSrException.class)
        // The administrator is told what to do, not where the PACS is.
        .hasMessageContaining("PACS")
        .satisfies(e -> assertThat(e.getMessage()).doesNotContain("orthanc:8042"));

    verify(reports, never()).recordSr(any(), any(), any(), anyInt(), any());
  }

  @Test
  void theCopyIsWrittenOnlyAfterTheCommitAndItsFailureDoesNotReachTheCaller() {
    when(sr.store(any(), any(), any(), any())).thenThrow(new ResourceAccessException("down"));

    TransactionSynchronizationManager.initSynchronization();
    try {
      service.storeAfterCommit(report.getId(), "dr.reader", actor);
      verifyNoInteractions(sr);
      TransactionSynchronizationManager.getSynchronizations().forEach(TransactionSynchronization::afterCommit);
    } finally {
      TransactionSynchronizationManager.clearSynchronization();
    }

    verify(sr).store(report, List.of(), "dr.reader", List.of());
    verify(audit).log(eq("REPORT_SR_STORED"), eq("FAILURE"), eq(actor), eq("report"), eq(report.getId().toString()),
        eq(null), eq(null), anyMap());
  }

  @Test
  void theBackfillCarriesOnPastAFailureAndSaysWhy() {
    Report second = signed();
    Report unknownSigner = signed();
    holds(second, List.of());
    holds(unknownSigner, List.of());
    when(reports.findIdsWithoutCurrentSr())
        .thenReturn(List.of(report.getId(), unknownSigner.getId(), second.getId()));
    UUID signer = UUID.randomUUID();
    user(signer, "dr.reader");
    when(auditLog.findByActionAndOutcomeAndResourceTypeAndResourceId(
        "REPORT_SIGNED", "SUCCESS", "report", report.getId().toString()))
        .thenReturn(List.of(entry(signer, SIGNED_AT)));
    when(auditLog.findByActionAndOutcomeAndResourceTypeAndResourceId(
        "REPORT_SIGNED", "SUCCESS", "report", second.getId().toString()))
        .thenReturn(List.of(entry(signer, SIGNED_AT)));

    Backfill result = service.backfill(actor, "10.0.0.1", "test");

    assertThat(result.stored()).isEqualTo(2);
    assertThat(result.alreadyInPacs()).isZero();
    assertThat(result.failed()).singleElement()
        .satisfies(f -> {
          assertThat(f.reportId()).isEqualTo(unknownSigner.getId());
          assertThat(f.reason()).contains("audit log");
        });
    verify(audit).log("REPORT_SR_BACKFILL", "FAILURE", actor, "report", null, "10.0.0.1", "test",
        Map.of("stored", "2", "alreadyInPacs", "0", "failed", "1"));
  }

  // ── Fixtures ──────────────────────────────────────────────────────────────

  private static Report signed() {
    Report report = new Report();
    report.setId(UUID.randomUUID());
    report.setStatus(ReportStatus.SIGNED);
    report.setSignedAt(SIGNED_AT);
    return report;
  }

  private void holds(Report r, List<Addendum> itsAddenda) {
    when(reports.lockById(r.getId())).thenReturn(Optional.of(r));
    when(addenda.findByReportIdOrderByCreatedAtAsc(r.getId())).thenReturn(itsAddenda);
  }

  private void recorded(int addendumCount) {
    report.setSrSeriesInstanceUid("2.25.3");
    report.setSrSopInstanceUid("2.25.4");
    report.setSrAddendumCount(addendumCount);
    report.setSrStoredAt(SIGNED_AT);
  }

  private void signedBy(String username, Instant loggedAt) {
    UUID id = UUID.randomUUID();
    user(id, username);
    signingEntries(entry(id, loggedAt));
  }

  private void signingEntries(AuditLog... entries) {
    when(auditLog.findByActionAndOutcomeAndResourceTypeAndResourceId(
        "REPORT_SIGNED", "SUCCESS", "report", report.getId().toString())).thenReturn(List.of(entries));
  }

  private static AuditLog entry(UUID userId, Instant at) {
    return AuditLog.builder().action("REPORT_SIGNED").userId(userId).createdAt(at).build();
  }

  private void user(UUID id, String username) {
    User user = new User();
    user.setUsername(username);
    when(users.findById(id)).thenReturn(Optional.of(user));
  }
}

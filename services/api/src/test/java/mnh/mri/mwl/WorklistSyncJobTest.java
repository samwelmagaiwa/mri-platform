package mnh.mri.mwl;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.fhir.order.FhirOrderRepository;
import mnh.mri.his.HisOrder;
import mnh.mri.his.HisOrderRepository;
import mnh.mri.his.HisOrderStatus;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.mwl.entity.WorklistSource;
import mnh.mri.mwl.entity.WorklistStatus;
import mnh.mri.mwl.repository.WorklistEntryRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.ResourceAccessException;

class WorklistSyncJobTest {

  private WorklistEntryRepository repo;
  private StudyRepository studyRepo;
  private OrthancClient orthanc;
  private HisOrderRepository hisOrders;
  private AuditService audit;
  private WorklistSyncJob job;

  @BeforeEach
  void setUp() {
    repo = mock(WorklistEntryRepository.class);
    studyRepo = mock(StudyRepository.class);
    orthanc = mock(OrthancClient.class);
    hisOrders = mock(HisOrderRepository.class);
    audit = mock(AuditService.class);
    WorklistEntryService entryService = mock(WorklistEntryService.class);
    when(entryService.zone()).thenReturn(ZoneId.of("Africa/Dar_es_Salaam"));
    job = new WorklistSyncJob(repo, entryService, studyRepo, hisOrders,
        mock(FhirOrderRepository.class), orthanc, mnh.mri.settings.SystemSettings.defaults(), audit);
    when(repo.save(any())).thenAnswer(inv -> inv.getArgument(0));
    when(repo.findByStatusInAndOrthancWorklistIdIsNotNull(anyCollection())).thenReturn(List.of());
    when(studyRepo.findFirstByStudyInstanceUidAndDeletedAtIsNull(anyString())).thenReturn(Optional.empty());
    when(studyRepo.findFirstByAccessionNumberAndDeletedAtIsNull(anyString())).thenReturn(Optional.empty());
  }

  private static WorklistEntry entry(WorklistStatus status, String orthancId, Instant start) {
    WorklistEntry e = new WorklistEntry();
    e.setId(UUID.randomUUID());
    e.setSource(WorklistSource.MANUAL);
    e.setPatientId("P1");
    e.setPatientName("Juma^Asha");
    e.setModality("CT");
    e.setAccessionNumber("MNH2611200000" + (int) (Math.random() * 9));
    e.setStudyInstanceUid(DicomIdentifiers.newUid());
    e.setProcedureDescription("CT chest");
    e.setScheduledStart(start);
    e.setStatus(status);
    e.setOrthancWorklistId(orthancId);
    return e;
  }

  @Test
  void publishesNewEntriesDueWithinTheWindow() {
    WorklistEntry due = entry(WorklistStatus.SCHEDULED, null, Instant.now());
    WorklistEntry farFuture = entry(WorklistStatus.SCHEDULED, null, Instant.now().plus(Duration.ofDays(30)));
    when(repo.findByStatusIn(anyCollection())).thenReturn(List.of(due, farFuture));
    when(orthanc.listWorklistIds()).thenReturn(Set.of());
    when(orthanc.createWorklist(any())).thenReturn("wl-1");

    var r = job.sync();

    assertThat(r.published()).isEqualTo(1);
    assertThat(due.getStatus()).isEqualTo(WorklistStatus.PUBLISHED);
    assertThat(due.getOrthancWorklistId()).isEqualTo("wl-1");
    assertThat(farFuture.getStatus()).isEqualTo(WorklistStatus.SCHEDULED);
  }

  @Test
  void completesByStudyInstanceUidAndThenWithdraws() {
    WorklistEntry e = entry(WorklistStatus.PUBLISHED, "wl-1", Instant.now());
    Study study = new Study();
    study.setId(UUID.randomUUID());
    when(repo.findByStatusIn(anyCollection())).thenReturn(List.of(e)).thenReturn(List.of());
    when(studyRepo.findFirstByStudyInstanceUidAndDeletedAtIsNull(e.getStudyInstanceUid()))
        .thenReturn(Optional.of(study));
    when(repo.findByStatusInAndOrthancWorklistIdIsNotNull(anyCollection())).thenReturn(List.of(e));
    when(orthanc.listWorklistIds()).thenReturn(Set.of("wl-1"));

    var r = job.sync();

    assertThat(r.completed()).isEqualTo(1);
    assertThat(r.withdrawn()).isEqualTo(1);
    assertThat(e.getStatus()).isEqualTo(WorklistStatus.COMPLETED);
    assertThat(e.getStudyId()).isEqualTo(study.getId());
    assertThat(e.getOrthancWorklistId()).isNull();
    verify(orthanc).deleteWorklist("wl-1");
  }

  @Test
  void fallsBackToAccessionNumberWhenScannerReplacedTheUid() {
    WorklistEntry e = entry(WorklistStatus.PUBLISHED, "wl-1", Instant.now());
    Study study = new Study();
    study.setId(UUID.randomUUID());
    when(repo.findByStatusIn(anyCollection())).thenReturn(List.of(e)).thenReturn(List.of());
    when(studyRepo.findFirstByAccessionNumberAndDeletedAtIsNull(e.getAccessionNumber()))
        .thenReturn(Optional.of(study));
    when(orthanc.listWorklistIds()).thenReturn(Set.of("wl-1"));

    assertThat(job.sync().completed()).isEqualTo(1);
    assertThat(e.getStudyId()).isEqualTo(study.getId());
  }

  private WorklistEntry hisEntryWithACancelledOrder() {
    WorklistEntry e = entry(WorklistStatus.PUBLISHED, "wl-1", Instant.now());
    e.setSource(WorklistSource.HIS);
    e.setSourceOrderId("RAD-7");
    HisOrder cancelled = new HisOrder();
    cancelled.setExternalOrderId("RAD-7");
    when(hisOrders.findByStatusAndExternalOrderIdIn(HisOrderStatus.CANCELLED, List.of("RAD-7")))
        .thenReturn(List.of(cancelled));
    when(repo.findByStatusIn(anyCollection())).thenReturn(List.of(e)).thenReturn(List.of());
    when(repo.findByStatusInAndOrthancWorklistIdIsNotNull(anyCollection())).thenReturn(List.of(e));
    when(orthanc.listWorklistIds()).thenReturn(Set.of("wl-1"));
    return e;
  }

  @Test
  void anOrderCancelledInHisIsTakenOffTheScanners() {
    WorklistEntry e = hisEntryWithACancelledOrder();

    assertThat(job.sync().withdrawn()).isEqualTo(1);

    assertThat(e.getStatus()).isEqualTo(WorklistStatus.CANCELLED);
    assertThat(e.getCancelReason()).isEqualTo("Cancelled in HIS");
    verify(orthanc).deleteWorklist("wl-1");
    verify(orthanc, never()).createWorklist(any());
    verify(audit).log("WORKLIST_ENTRY_CANCELLED", "SUCCESS", null, "worklist_entry", e.getId().toString(), null, null);
  }

  @Test
  void imagesAlreadyReceivedWinOverACancellation() {
    WorklistEntry e = hisEntryWithACancelledOrder();
    Study study = new Study();
    study.setId(UUID.randomUUID());
    when(studyRepo.findFirstByStudyInstanceUidAndDeletedAtIsNull(e.getStudyInstanceUid()))
        .thenReturn(Optional.of(study));

    job.sync();

    assertThat(e.getStatus()).isEqualTo(WorklistStatus.COMPLETED);
  }

  @Test
  void expiresEntriesNotPerformedInTime() {
    WorklistEntry stale = entry(WorklistStatus.PUBLISHED, "wl-1", Instant.now().minus(Duration.ofHours(40)));
    when(repo.findByStatusIn(anyCollection())).thenReturn(List.of(stale)).thenReturn(List.of());
    when(orthanc.listWorklistIds()).thenReturn(Set.of("wl-1"));

    assertThat(job.sync().expired()).isEqualTo(1);
    assertThat(stale.getStatus()).isEqualTo(WorklistStatus.EXPIRED);
  }

  @Test
  void republishesItemsOrthancLost() {
    WorklistEntry e = entry(WorklistStatus.PUBLISHED, "wl-gone", Instant.now());
    when(repo.findByStatusIn(anyCollection())).thenReturn(List.of(e));
    when(orthanc.listWorklistIds()).thenReturn(Set.of());
    when(orthanc.createWorklist(any())).thenReturn("wl-new");

    assertThat(job.sync().published()).isEqualTo(1);
    assertThat(e.getOrthancWorklistId()).isEqualTo("wl-new");
    assertThat(e.getStatus()).isEqualTo(WorklistStatus.PUBLISHED);
  }

  @Test
  void aFailedPublishIsRecordedAndRetriedNextRun() {
    WorklistEntry e = entry(WorklistStatus.SCHEDULED, null, Instant.now());
    when(repo.findByStatusIn(anyCollection())).thenReturn(List.of(e));
    when(orthanc.listWorklistIds()).thenReturn(Set.of());
    when(orthanc.createWorklist(any())).thenThrow(new ResourceAccessException("timeout"));

    var r = job.sync();

    assertThat(r.failed()).isEqualTo(1);
    assertThat(e.getStatus()).isEqualTo(WorklistStatus.SCHEDULED);
    assertThat(e.getLastError()).contains("Publish failed");
  }

  @Test
  void orthancOutageSkipsTheRunWithoutPublishing() {
    WorklistEntry e = entry(WorklistStatus.SCHEDULED, null, Instant.now());
    when(repo.findByStatusIn(anyCollection())).thenReturn(List.of(e));
    when(orthanc.listWorklistIds()).thenThrow(new ResourceAccessException("connection refused"));

    assertThatThrownBy(job::sync).isInstanceOf(ResourceAccessException.class);
    verify(orthanc, never()).createWorklist(any());
    job.scheduledRun();                                   // scheduled entry point swallows it
  }
}

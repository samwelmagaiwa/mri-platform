package mnh.mri.mwl;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.fhir.order.FhirOrderRepository;
import mnh.mri.his.HisOrder;
import mnh.mri.his.HisOrderRepository;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.mwl.entity.WorklistSource;
import mnh.mri.mwl.entity.WorklistStatus;
import mnh.mri.mwl.repository.WorklistEntryRepository;
import mnh.mri.study.entity.StudyPriority;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class WorklistEntryServiceTest {

  private WorklistEntryRepository repo;
  private AuditService audit;
  private HisOrderRepository hisOrders;
  private WorklistEntryService service;

  @BeforeEach
  void setUp() {
    repo = mock(WorklistEntryRepository.class);
    audit = mock(AuditService.class);
    hisOrders = mock(HisOrderRepository.class);
    service = new WorklistEntryService(repo, hisOrders,
        mock(FhirOrderRepository.class), audit, mock(ApplicationEventPublisher.class),
        "Africa/Dar_es_Salaam", "08:00", "stub", mnh.mri.settings.SystemSettings.defaults());
    when(repo.save(any())).thenAnswer(inv -> {
      WorklistEntry e = inv.getArgument(0);
      if (e.getId() == null) e.setId(UUID.randomUUID());
      return e;
    });
    when(repo.nextAccessionSequence()).thenReturn(7L);
  }

  private static HisOrder hisOrder(String id, String patientId, String modality, LocalDate day) {
    HisOrder o = new HisOrder();
    o.setExternalOrderId(id);
    o.setPatientId(patientId);
    o.setPatientName("Juma Asha");
    o.setOrderedModality(modality);
    o.setAccessionNumber(id);
    o.setScheduledDate(day);
    return o;
  }

  private void importFromJeeva(HisOrder... orders) {
    HisOrderRepository his = mock(HisOrderRepository.class);
    when(his.findByStatusAndScheduledDateBetween(any(), any(), any())).thenReturn(List.of(orders));
    new WorklistEntryService(repo, his, mock(FhirOrderRepository.class), audit, mock(ApplicationEventPublisher.class),
        "Africa/Dar_es_Salaam", "08:00", "jeeva", mnh.mri.settings.SystemSettings.defaults()).importFromOrders();
  }

  @Test
  void aHisOrderBecomesAWorklistEntryWithItsAccession() {
    LocalDate day = LocalDate.of(2027, 1, 4);

    importFromJeeva(hisOrder("RAD-1001", "MNH-1", "mr", day));

    var saved = org.mockito.ArgumentCaptor.forClass(WorklistEntry.class);
    verify(repo).saveAndFlush(saved.capture());
    WorklistEntry e = saved.getValue();
    assertThat(e.getSource()).isEqualTo(WorklistSource.HIS);
    assertThat(e.getSourceOrderId()).isEqualTo("RAD-1001");
    assertThat(e.getAccessionNumber()).isEqualTo("RAD-1001");
    assertThat(e.getModality()).isEqualTo("MR");
    assertThat(e.getStudyInstanceUid()).startsWith("2.25.");
    assertThat(e.getStatus()).isEqualTo(WorklistStatus.SCHEDULED);
    assertThat(e.getScheduledStart()).isEqualTo(Instant.parse("2027-01-04T05:00:00Z")); // 08:00 in Dar es Salaam
  }

  @Test
  void anOrderWithAnUnknownModalityOrUnsafePatientIdIsNotImported() {
    LocalDate day = LocalDate.of(2027, 1, 4);

    importFromJeeva(hisOrder("RAD-1", "MNH-1", "XYZ", day), hisOrder("RAD-2", "MNH\\1", "CT", day));

    verify(repo, never()).saveAndFlush(any());
  }

  @Test
  void onlyOpenEntriesCanBeCancelled() {
    WorklistEntry done = new WorklistEntry();
    done.setId(UUID.randomUUID());
    done.setStatus(WorklistStatus.COMPLETED);
    when(repo.findById(done.getId())).thenReturn(Optional.of(done));

    assertThatThrownBy(() -> service.cancel(done.getId(), "patient left", UUID.randomUUID()))
        .isInstanceOf(ResponseStatusException.class)
        .satisfies(ex -> assertThat(((ResponseStatusException) ex).getStatusCode()).isEqualTo(HttpStatus.CONFLICT));

    WorklistEntry open = new WorklistEntry();
    open.setId(UUID.randomUUID());
    open.setStatus(WorklistStatus.PUBLISHED);
    when(repo.findById(open.getId())).thenReturn(Optional.of(open));
    var dto = service.cancel(open.getId(), " patient left ", UUID.randomUUID());
    assertThat(dto.status()).isEqualTo(WorklistStatus.CANCELLED);
    assertThat(dto.cancelReason()).isEqualTo("patient left");
  }

  @Test
  void fhirPriorityMapping() {
    assertThat(WorklistEntryService.fhirPriority("stat")).isEqualTo(StudyPriority.STAT);
    assertThat(WorklistEntryService.fhirPriority("ASAP")).isEqualTo(StudyPriority.URGENT);
    assertThat(WorklistEntryService.fhirPriority(null)).isEqualTo(StudyPriority.ROUTINE);
  }

  @Test
  void stubHisOrdersAreNeverImportedIntoTheRealWorklist() {
    HisOrderRepository his = mock(HisOrderRepository.class);
    FhirOrderRepository fhir = mock(FhirOrderRepository.class);
    when(fhir.findByStatusOrderByReceivedAtDesc("PENDING")).thenReturn(java.util.List.of());

    ApplicationEventPublisher pub = mock(ApplicationEventPublisher.class);
    new WorklistEntryService(repo, his, fhir, audit, pub, "Africa/Dar_es_Salaam", "08:00", "stub", mnh.mri.settings.SystemSettings.defaults()).importFromOrders();
    org.mockito.Mockito.verifyNoInteractions(his);

    new WorklistEntryService(repo, his, fhir, audit, pub, "Africa/Dar_es_Salaam", "08:00", "hl7", mnh.mri.settings.SystemSettings.defaults()).importFromOrders();
    verify(his).findByStatusAndScheduledDateBetween(any(), any(), any());
  }

  // ── Reinstate ──────────────────────────────────────────────────────────────

  private WorklistEntry cancelledHisEntry(java.time.Instant start) {
    WorklistEntry e = new WorklistEntry();
    e.setId(UUID.randomUUID());
    e.setSource(mnh.mri.mwl.entity.WorklistSource.HIS);
    e.setSourceOrderId("HIS-42");
    e.setAccessionNumber("RD-00-000001");
    e.setStudyInstanceUid("2.25.111");
    e.setPatientId("X000002");
    e.setPatientName("Doe^Mary");
    e.setPatientSex("F");
    e.setModality("CR");
    e.setStationAet("CR_ROOM1");
    e.setProcedureDescription("CR examination");
    e.setReferringPhysician("Dr Ally");
    e.setPriority(StudyPriority.URGENT);
    e.setScheduledStart(start);
    e.setStatus(WorklistStatus.CANCELLED);
    e.setCancelReason("Patient did not come");
    e.setOrthancWorklistId("old-item");
    return e;
  }

  private void allowReinstate(WorklistEntry original) {
    when(repo.findById(original.getId())).thenReturn(Optional.of(original));
    when(repo.findByReinstatedFromId(original.getId())).thenReturn(Optional.empty());
    when(repo.saveAndFlush(any())).thenAnswer(inv -> {
      WorklistEntry e = inv.getArgument(0);
      e.setId(UUID.randomUUID());
      return e;
    });
  }

  private static void assertConflict(ThrowingCallable call, String text) {
    assertThatThrownBy(call).isInstanceOf(ResponseStatusException.class).hasMessageContaining(text)
        .satisfies(ex -> assertThat(((ResponseStatusException) ex).getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
  }

  @Test
  void reinstateClonesIntoAFreshScheduledEntryAndKeepsTheOriginal() {
    WorklistEntry original = cancelledHisEntry(Instant.now().minusSeconds(6 * 3600));
    allowReinstate(original);
    UUID user = UUID.randomUUID();

    var dto = service.reinstate(original.getId(), user);

    // Preserved: patient, procedure, order link and accession (so the HIS still matches).
    assertThat(dto.patientId()).isEqualTo("X000002");
    assertThat(dto.patientName()).isEqualTo("Doe^Mary");
    assertThat(dto.procedureDescription()).isEqualTo("CR examination");
    assertThat(dto.modality()).isEqualTo("CR");
    assertThat(dto.stationAet()).isEqualTo("CR_ROOM1");
    assertThat(dto.priority()).isEqualTo(StudyPriority.URGENT);
    assertThat(dto.accessionNumber()).isEqualTo("RD-00-000001");
    assertThat(dto.sourceOrderId()).isEqualTo("HIS-42");
    // Fresh: status, UID, no scanner item yet, link back, time not in the past.
    assertThat(dto.id()).isNotEqualTo(original.getId());
    assertThat(dto.status()).isEqualTo(WorklistStatus.SCHEDULED);
    assertThat(dto.studyInstanceUid()).startsWith("2.25.").isNotEqualTo("2.25.111");
    assertThat(dto.visibleToScanners()).isFalse();
    assertThat(dto.cancelReason()).isNull();
    assertThat(dto.reinstatedFromId()).isEqualTo(original.getId());
    assertThat(dto.scheduledStart()).isAfter(Instant.now().minusSeconds(5));
    // The cancelled original is untouched history.
    assertThat(original.getStatus()).isEqualTo(WorklistStatus.CANCELLED);
    assertThat(original.getCancelReason()).isEqualTo("Patient did not come");
    verify(audit).log(eq("WORKLIST_ENTRY_REINSTATED"), any(), eq(user), any(), any(), any(), any());
  }

  @Test
  void reinstateKeepsAFutureScheduledTime() {
    Instant tomorrow = Instant.now().plusSeconds(24 * 3600);
    WorklistEntry original = cancelledHisEntry(tomorrow);
    allowReinstate(original);

    assertThat(service.reinstate(original.getId(), UUID.randomUUID()).scheduledStart()).isEqualTo(tomorrow);
  }

  @Test
  void onlyCancelledEntriesCanBeReinstated() {
    for (WorklistStatus st : List.of(
        WorklistStatus.SCHEDULED, WorklistStatus.PUBLISHED, WorklistStatus.COMPLETED, WorklistStatus.EXPIRED)) {
      WorklistEntry e = cancelledHisEntry(Instant.now());
      e.setStatus(st);
      when(repo.findById(e.getId())).thenReturn(Optional.of(e));
      assertConflict(() -> service.reinstate(e.getId(), UUID.randomUUID()), "Only cancelled");
    }
    verify(repo, never()).saveAndFlush(any());
  }

  @Test
  void aFormerManualBookingCannotBeReinstated() {
    WorklistEntry original = cancelledHisEntry(Instant.now());
    original.setSource(WorklistSource.MANUAL);
    original.setSourceOrderId(null);
    allowReinstate(original);

    assertConflict(() -> service.reinstate(original.getId(), UUID.randomUUID()), "Manual bookings");
    verify(repo, never()).saveAndFlush(any());
  }

  @Test
  void anExamWhoseOrderIsCancelledInHisCannotBeReinstated() {
    WorklistEntry original = cancelledHisEntry(Instant.now());
    allowReinstate(original);
    HisOrder order = new HisOrder();
    order.setStatus(mnh.mri.his.HisOrderStatus.CANCELLED);
    when(hisOrders.findByExternalOrderId("HIS-42")).thenReturn(Optional.of(order));

    assertConflict(() -> service.reinstate(original.getId(), UUID.randomUUID()), "cancelled in HIS");
    verify(repo, never()).saveAndFlush(any());
  }

  @Test
  void anEntryIsReinstatedAtMostOnce() {
    WorklistEntry original = cancelledHisEntry(Instant.now());
    when(repo.findById(original.getId())).thenReturn(Optional.of(original));
    when(repo.findByReinstatedFromId(original.getId())).thenReturn(Optional.of(new WorklistEntry()));

    assertConflict(() -> service.reinstate(original.getId(), UUID.randomUUID()), "already been reinstated");
    verify(repo, never()).saveAndFlush(any());
  }

  @Test
  void refusedWhenTheAccessionOrOrderIsLiveElsewhere() {
    WorklistEntry original = cancelledHisEntry(Instant.now());
    allowReinstate(original);
    when(repo.existsByAccessionNumberAndStatusNotIn(eq("RD-00-000001"), any())).thenReturn(true);
    assertConflict(() -> service.reinstate(original.getId(), UUID.randomUUID()), "already booked");

    when(repo.existsByAccessionNumberAndStatusNotIn(any(), any())).thenReturn(false);
    when(repo.existsBySourceAndSourceOrderIdAndStatusNotIn(any(), eq("HIS-42"), any())).thenReturn(true);
    assertConflict(() -> service.reinstate(original.getId(), UUID.randomUUID()), "order is already booked");
    verify(repo, never()).saveAndFlush(any());
  }

  @Test
  void concurrentReinstateCaughtByTheDatabaseIsAConflictNotAnError() {
    WorklistEntry original = cancelledHisEntry(Instant.now());
    allowReinstate(original);
    org.mockito.Mockito.doThrow(new DataIntegrityViolationException("uq_worklist_entries_reinstated_from"))
        .when(repo).saveAndFlush(any());

    assertConflict(() -> service.reinstate(original.getId(), UUID.randomUUID()), "same moment");
    verify(audit, never()).log(eq("WORKLIST_ENTRY_REINSTATED"), any(), any(), any(), any(), any(), any());
  }

  @Test
  void unknownEntryIsNotFound() {
    UUID id = UUID.randomUUID();
    when(repo.findById(id)).thenReturn(Optional.empty());
    assertThatThrownBy(() -> service.reinstate(id, UUID.randomUUID()))
        .isInstanceOf(ResponseStatusException.class)
        .satisfies(ex -> assertThat(((ResponseStatusException) ex).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
  }

  @Test
  void dayListMarksCancelledEntriesThatWereAlreadyReinstated() {
    WorklistEntry done = cancelledHisEntry(Instant.now());
    WorklistEntry fresh = cancelledHisEntry(Instant.now());
    when(repo.findByScheduledStartBetweenOrderByScheduledStartAsc(any(), any())).thenReturn(List.of(done, fresh));
    when(repo.findReinstatedIds(any())).thenReturn(List.of(done.getId()));

    var list = service.listForDay(null);
    assertThat(list.get(0).reinstated()).isTrue();
    assertThat(list.get(1).reinstated()).isFalse();
  }
}

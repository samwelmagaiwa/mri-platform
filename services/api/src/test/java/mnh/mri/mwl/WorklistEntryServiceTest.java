package mnh.mri.mwl;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.fhir.order.FhirOrderRepository;
import mnh.mri.his.HisOrderRepository;
import mnh.mri.mwl.dto.CreateWorklistEntryRequest;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.mwl.entity.WorklistStatus;
import mnh.mri.mwl.repository.WorklistEntryRepository;
import mnh.mri.study.entity.StudyPriority;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class WorklistEntryServiceTest {

  private WorklistEntryRepository repo;
  private AuditService audit;
  private WorklistEntryService service;

  @BeforeEach
  void setUp() {
    repo = mock(WorklistEntryRepository.class);
    audit = mock(AuditService.class);
    service = new WorklistEntryService(repo, mock(HisOrderRepository.class),
        mock(FhirOrderRepository.class), audit, mock(ApplicationEventPublisher.class),
        "Africa/Dar_es_Salaam", "08:00", "stub", 7L);
    when(repo.save(any())).thenAnswer(inv -> {
      WorklistEntry e = inv.getArgument(0);
      if (e.getId() == null) e.setId(UUID.randomUUID());
      return e;
    });
    when(repo.nextAccessionSequence()).thenReturn(7L);
  }

  private static CreateWorklistEntryRequest req(String patientId, String modality, String aet) {
    return new CreateWorklistEntryRequest(patientId, "Juma", "Asha", null, "F", modality, aet,
        null, "MRI brain", null, StudyPriority.STAT);
  }

  @Test
  void bookingAssignsIdentifiersAndIsAudited() {
    var dto = service.create(req("MNH-1", "mr", null), UUID.randomUUID());

    assertThat(dto.modality()).isEqualTo("MR");
    assertThat(dto.patientName()).isEqualTo("Juma^Asha");
    assertThat(dto.accessionNumber()).matches("MNH\\d{6}00007");
    assertThat(dto.studyInstanceUid()).startsWith("2.25.");
    assertThat(dto.status()).isEqualTo(WorklistStatus.SCHEDULED);
    verify(audit).log(org.mockito.ArgumentMatchers.eq("WORKLIST_ENTRY_CREATED"), any(), any(), any(), any(), any(), any());
  }

  @Test
  void rejectsUnknownModalityUnsafePatientIdAndBadAeTitle() {
    assertThatThrownBy(() -> service.create(req("MNH-1", "XYZ", null), UUID.randomUUID()))
        .isInstanceOf(ResponseStatusException.class).hasMessageContaining("Unsupported modality");
    assertThatThrownBy(() -> service.create(req("MNH\\1", "CT", null), UUID.randomUUID()))
        .isInstanceOf(ResponseStatusException.class).hasMessageContaining("Patient ID");
    assertThatThrownBy(() -> service.create(req("MNH-1", "CT", "BAD\\AE"), UUID.randomUUID()))
        .isInstanceOf(ResponseStatusException.class).hasMessageContaining("AE title");
    verify(repo, never()).save(any());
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
    new WorklistEntryService(repo, his, fhir, audit, pub, "Africa/Dar_es_Salaam", "08:00", "stub", 7L).importFromOrders();
    org.mockito.Mockito.verifyNoInteractions(his);

    new WorklistEntryService(repo, his, fhir, audit, pub, "Africa/Dar_es_Salaam", "08:00", "hl7", 7L).importFromOrders();
    verify(his).findByStatusAndScheduledDateBetween(any(), any(), any());
  }
}

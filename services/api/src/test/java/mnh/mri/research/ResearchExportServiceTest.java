package mnh.mri.research;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.download.DownloadTicketService;
import mnh.mri.research.dto.ReviewResearchExportRequest;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class ResearchExportServiceTest {

  private ResearchExportRepository repo;
  private StudyRepository studyRepo;
  private ResearchExportWorker worker;
  private ResearchExportService service;

  @BeforeEach
  void setUp() {
    repo = mock(ResearchExportRepository.class);
    studyRepo = mock(StudyRepository.class);
    worker = mock(ResearchExportWorker.class);
    UserRepository users = mock(UserRepository.class);
    when(users.findAllById(any())).thenReturn(List.of());
    when(repo.save(any())).thenAnswer(inv -> inv.getArgument(0));
    when(studyRepo.findByAccessionNumber(anyString())).thenReturn(Optional.empty());
    when(studyRepo.findFirstByStudyInstanceUid(anyString())).thenReturn(Optional.empty());
    service = new ResearchExportService(repo, studyRepo, users, worker,
        new DownloadTicketService(), mock(AuditService.class));
  }

  private Study study(String accession) {
    Study s = new Study();
    s.setId(UUID.randomUUID());
    s.setAccessionNumber(accession);
    return s;
  }

  @Test
  void studiesResolveByAccessionUidOrIdWithoutDuplicates() {
    Study a = study("ACC-1");
    Study b = study("ACC-2");
    when(studyRepo.findByAccessionNumber("ACC-1")).thenReturn(Optional.of(a));
    when(studyRepo.findFirstByStudyInstanceUid("1.2.3")).thenReturn(Optional.of(b));
    when(studyRepo.findById(a.getId())).thenReturn(Optional.of(a));

    List<UUID> ids = service.resolveStudies(List.of(" ACC-1 ", "1.2.3", a.getId().toString()));

    assertThat(ids).containsExactly(a.getId(), b.getId());
  }

  @Test
  void unknownOrDeletedStudiesAreListedInTheError() {
    Study deleted = study("ACC-9");
    deleted.setDeletedAt(Instant.now());
    when(studyRepo.findByAccessionNumber("ACC-9")).thenReturn(Optional.of(deleted));

    assertThatThrownBy(() -> service.resolveStudies(List.of("ACC-9", "MISSING")))
        .isInstanceOfSatisfying(ResponseStatusException.class, e -> {
          assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
          assertThat(e.getReason()).contains("ACC-9").contains("MISSING");
        });
  }

  @Test
  void rejectionDoesNotStartAnExport() {
    ResearchExportRequest r = new ResearchExportRequest();
    r.setId(UUID.randomUUID());
    r.setTitle("t");
    r.setStudyIds(new UUID[0]);
    when(repo.findById(r.getId())).thenReturn(Optional.of(r));

    service.review(r.getId(), new ReviewResearchExportRequest(false, "No ethics approval"),
        UUID.randomUUID(), null, null);

    assertThat(r.getStatus()).isEqualTo(ResearchExportRequest.Status.REJECTED);
    assertThat(r.getReviewComment()).isEqualTo("No ethics approval");
    verify(worker, never()).run(any());
  }

  @Test
  void onlyTheRequesterOrAdminMayDownload() {
    ResearchExportRequest r = new ResearchExportRequest();
    r.setId(UUID.randomUUID());
    r.setRequesterId(UUID.randomUUID());
    r.setStatus(ResearchExportRequest.Status.EXPORTED);
    when(repo.findById(r.getId())).thenReturn(Optional.of(r));

    assertThatThrownBy(() -> service.downloadTicket(r.getId(), UUID.randomUUID(), false))
        .isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
  }

  @Test
  void pseudonymousUidsAreValidStableAndUnlinkableAcrossExports() {
    String uid = ResearchExportWorker.pseudoUid("export-1", "1.2.840.1.2.3");

    assertThat(uid).startsWith("2.25.").matches("[0-9.]+").hasSizeLessThanOrEqualTo(64);
    assertThat(ResearchExportWorker.pseudoUid("export-1", "1.2.840.1.2.3")).isEqualTo(uid);
    assertThat(ResearchExportWorker.pseudoUid("export-2", "1.2.840.1.2.3")).isNotEqualTo(uid);
    assertThat(ResearchExportWorker.pseudoUid("export-1", "1.2.840.1.2.4")).isNotEqualTo(uid);
  }
}

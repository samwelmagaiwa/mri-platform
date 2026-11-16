package mnh.mri.webhook;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Set;
import mnh.mri.study.StudyIngestionService;
import mnh.mri.study.StudyIngestionService.IngestResult;
import mnh.mri.study.StudyIngestionService.Outcome;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.ResourceAccessException;

class OrthancReconciliationJobTest {

  private OrthancClient orthancClient;
  private StudyRepository studyRepo;
  private StudyIngestionService ingestionService;
  private OrthancReconciliationJob job;

  @BeforeEach
  void setUp() {
    orthancClient = mock(OrthancClient.class);
    studyRepo = mock(StudyRepository.class);
    ingestionService = mock(StudyIngestionService.class);
    job = new OrthancReconciliationJob(orthancClient, studyRepo, ingestionService);
  }

  @Test
  void ingestsOnlyStableStudiesMissingFromDatabase() {
    when(orthancClient.listStudyIds()).thenReturn(List.of("known", "missed", "receiving"));
    when(studyRepo.findAllOrthancIds()).thenReturn(Set.of("known"));
    when(orthancClient.isStudyStable("missed")).thenReturn(true);
    when(orthancClient.isStudyStable("receiving")).thenReturn(false);
    when(ingestionService.ingest("missed")).thenReturn(new IngestResult(Outcome.REGISTERED, null));

    OrthancReconciliationJob.Result result = job.reconcile();

    assertThat(result).isEqualTo(new OrthancReconciliationJob.Result(2, 1, 1, 0));
    verify(ingestionService).ingest("missed");
    verify(ingestionService, never()).ingest("known");
    verify(ingestionService, never()).ingest("receiving");
  }

  @Test
  void doesNothingWhenDatabaseIsInSync() {
    when(orthancClient.listStudyIds()).thenReturn(List.of("a", "b"));
    when(studyRepo.findAllOrthancIds()).thenReturn(Set.of("a", "b"));

    assertThat(job.reconcile()).isEqualTo(new OrthancReconciliationJob.Result(0, 0, 0, 0));
    verify(ingestionService, never()).ingest(anyString());
  }

  @Test
  void oneFailingStudyDoesNotStopTheRun() {
    when(orthancClient.listStudyIds()).thenReturn(List.of("broken", "ok"));
    when(studyRepo.findAllOrthancIds()).thenReturn(Set.of());
    when(orthancClient.isStudyStable("broken")).thenThrow(new ResourceAccessException("timeout"));
    when(orthancClient.isStudyStable("ok")).thenReturn(true);
    when(ingestionService.ingest("ok")).thenReturn(new IngestResult(Outcome.REGISTERED, null));

    assertThat(job.reconcile()).isEqualTo(new OrthancReconciliationJob.Result(2, 1, 0, 1));
  }

  @Test
  void orthancOutageIsNotTreatedAsEmptyArchive() {
    when(orthancClient.listStudyIds()).thenThrow(new ResourceAccessException("connection refused"));

    assertThatThrownBy(job::reconcile).isInstanceOf(ResourceAccessException.class);
    // The scheduled entry point swallows the outage and retries on the next run.
    job.scheduledRun();
    verify(ingestionService, never()).ingest(anyString());
  }
}

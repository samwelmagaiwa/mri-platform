package mnh.mri.burn;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.burn.device.SimulatedDiscBurner;
import mnh.mri.burn.dto.BurnDtos.BurnPlanDto;
import mnh.mri.burn.dto.BurnDtos.StartBurnRequest;
import mnh.mri.download.OrthancExportClient;
import mnh.mri.download.OrthancExportClient.StudyStatistics;
import mnh.mri.report.ReportService;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class BurnJobServiceTest {

  private static final long MB = 1_000_000L;

  @TempDir Path tmp;
  private BurnJobRepository repo;
  private StudyRepository studyRepo;
  private OrthancExportClient orthanc;
  private BurnJobWorker worker;
  private AuditService audit;
  private ReportService reports;
  private BurnerProperties props;
  private Study study;
  private final UUID user = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    repo = mock(BurnJobRepository.class);
    studyRepo = mock(StudyRepository.class);
    orthanc = mock(OrthancExportClient.class);
    worker = mock(BurnJobWorker.class);
    audit = mock(AuditService.class);
    reports = mock(ReportService.class);
    when(reports.reportStatus(any())).thenReturn(Optional.of(ReportStatus.SIGNED));
    props = new BurnerProperties(BurnerProperties.Mode.SIMULATED, List.of("SIM-1"), tmp, null, "xorriso",
        Duration.ofMinutes(1), Duration.ofMinutes(1), null, new BurnerProperties.Simulated(0, 0, ""));
    study = new Study();
    study.setId(UUID.randomUUID());
    study.setOrthancId("o-1");
    when(studyRepo.findById(study.getId())).thenReturn(Optional.of(study));
    studySize(50 * MB, 100);
    when(repo.findByStatusIn(BurnStatus.ACTIVE)).thenReturn(List.of());
    when(repo.saveAndFlush(any())).thenAnswer(inv -> {
      BurnJob j = inv.getArgument(0);
      j.setId(UUID.randomUUID());
      return j;
    });
  }

  private void studySize(long bytes, long instances) {
    when(orthanc.studyStatistics("o-1")).thenReturn(new StudyStatistics(instances, bytes));
  }

  private BurnJobService service(boolean withBurner) {
    return new BurnJobService(repo, studyRepo, orthanc,
        withBurner ? Optional.of(new SimulatedDiscBurner(tmp, 0, 0, "")) : Optional.empty(),
        worker, reports, audit, props);
  }

  private BurnJobService service() {
    return service(true);
  }

  private static HttpStatus statusOf(Throwable e) {
    return HttpStatus.valueOf(((ResponseStatusException) e).getStatusCode().value());
  }

  @Test
  void startCreatesAQueuedJobAuditsAndSubmitsIt() {
    var dto = service().start(study.getId(), new StartBurnRequest("SIM-1", DiscMedia.CD, false), user, "10.0.0.1", "ua");

    assertThat(dto.status()).isEqualTo(BurnStatus.QUEUED);
    assertThat(dto.simulated()).isTrue();
    verify(audit).log("STUDY_BURN_REQUESTED", "SUCCESS", user, "study", study.getId().toString(), "10.0.0.1", "ua");
    verify(worker).submit(dto.id());
  }

  @Test
  void unsignedReportNeedsExplicitImagesOnlyConfirmation() {
    when(reports.reportStatus(study.getId())).thenReturn(Optional.of(ReportStatus.DRAFT));

    assertThatThrownBy(() -> service().start(study.getId(), new StartBurnRequest("SIM-1", DiscMedia.CD, false),
        user, null, null))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.CONFLICT))
        .hasMessageContaining("not signed");
    verify(repo, never()).saveAndFlush(any());

    var dto = service().start(study.getId(), new StartBurnRequest("SIM-1", DiscMedia.CD, true), user, null, null);
    assertThat(dto.withoutReportConfirmed()).isTrue();
  }

  @Test
  void signedReportIsAlwaysIncludedEvenIfImagesOnlyWasRequested() {
    var dto = service().start(study.getId(), new StartBurnRequest("SIM-1", DiscMedia.CD, true), user, null, null);
    assertThat(dto.withoutReportConfirmed()).isFalse();
  }

  @Test
  void planSaysWhetherTheReportGoesOnTheDisc() {
    assertThat(service().plan(study.getId()).report().included()).isTrue();

    when(reports.reportStatus(study.getId())).thenReturn(Optional.empty());
    BurnPlanDto plan = service().plan(study.getId());
    assertThat(plan.report().status()).isEqualTo("NONE");
    assertThat(plan.report().included()).isFalse();
  }

  @Test
  void noBurnerIsRefusedWithGuidance() {
    assertThatThrownBy(() -> service(false).start(study.getId(), new StartBurnRequest("SIM-1", DiscMedia.CD, false),
        user, null, null))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE))
        .hasMessageContaining("Download for USB/CD (ZIP)");
    verify(repo, never()).saveAndFlush(any());
  }

  @Test
  void unknownDriveIsRejectedSoNoArbitraryDeviceCanBeOpened() {
    assertThatThrownBy(() -> service().start(study.getId(), new StartBurnRequest("/dev/sda", DiscMedia.CD, false),
        user, null, null))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.BAD_REQUEST));
  }

  @Test
  void studyThatDoesNotFitOnACdIsRefusedBeforeAnyWork() {
    studySize(900 * MB, 2400);
    assertThatThrownBy(() -> service().start(study.getId(), new StartBurnRequest("SIM-1", DiscMedia.CD, false),
        user, null, null))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT))
        .hasMessageContaining("DVD");
    verify(worker, never()).submit(any());
  }

  @Test
  void busyDriveIsRefused() {
    BurnJob running = new BurnJob();
    running.setDrive("SIM-1");
    running.setStatus(BurnStatus.WRITING);
    when(repo.findByStatusIn(BurnStatus.ACTIVE)).thenReturn(List.of(running));

    assertThatThrownBy(() -> service().start(study.getId(), new StartBurnRequest("SIM-1", DiscMedia.CD, false),
        user, null, null))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.CONFLICT))
        .hasMessageContaining("busy");
  }

  @Test
  void losingTheRaceForTheDriveIsAConflictNotAServerError() {
    doThrow(new DataIntegrityViolationException("uq_burn_jobs_active_drive")).when(repo).saveAndFlush(any());
    assertThatThrownBy(() -> service().start(study.getId(), new StartBurnRequest("SIM-1", DiscMedia.CD, false),
        user, null, null))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.CONFLICT));
    verify(worker, never()).submit(any());
  }

  @Test
  void deletedStudyCannotBeBurned() {
    study.setDeletedAt(java.time.Instant.now());
    assertThatThrownBy(() -> service().plan(study.getId()))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.CONFLICT));
  }

  @Test
  void planRecommendsTheSmallestDiscAndReportsTheBurner() {
    studySize(900 * MB, 2400);
    BurnPlanDto plan = service().plan(study.getId());

    assertThat(plan.recommendedMedia()).isEqualTo(DiscMedia.DVD);
    assertThat(plan.media()).anySatisfy(m -> {
      assertThat(m.media()).isEqualTo(DiscMedia.CD);
      assertThat(m.fits()).isFalse();
      assertThat(m.reason()).contains("DVD");
    });
    assertThat(plan.burner().available()).isTrue();
    assertThat(plan.burner().simulated()).isTrue();
    assertThat(plan.burner().message()).contains("NO physical disc");
    assertThat(plan.burner().drives()).singleElement().satisfies(d -> assertThat(d.ready()).isTrue());
    assertThat(plan.burner().drives()).singleElement().satisfies(d -> assertThat(d.busy()).isFalse());
  }

  @Test
  void offlineBurnStationIsRefusedAndExplained() {
    mnh.mri.burn.device.DiscBurner offline = new mnh.mri.burn.device.DiscBurner() {
      public String name() { return "agent"; }
      public boolean simulated() { return false; }
      public DriveAvailability availability(String drive) {
        return DriveAvailability.offline("Burn station SIM-1 is offline. Start the burn agent on that PC.");
      }
      public void write(mnh.mri.burn.device.BurnSpec s, java.util.function.DoubleConsumer p,
          mnh.mri.burn.device.CancellationToken t) { }
      public void verify(mnh.mri.burn.device.BurnSpec s, java.util.function.DoubleConsumer p,
          mnh.mri.burn.device.CancellationToken t) { }
    };
    BurnJobService svc = new BurnJobService(repo, studyRepo, orthanc, Optional.of(offline), worker, reports, audit,
        props);

    assertThatThrownBy(() -> svc.start(study.getId(), new StartBurnRequest("SIM-1", DiscMedia.CD, false),
        user, null, null))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE))
        .hasMessageContaining("offline");
    BurnPlanDto plan = svc.plan(study.getId());
    assertThat(plan.burner().drives()).singleElement().satisfies(d -> assertThat(d.ready()).isFalse());
    assertThat(plan.burner().message()).contains("offline");
  }

  @Test
  void planSaysClearlyWhenNoBurnerIsConfigured() {
    BurnPlanDto plan = service(false).plan(study.getId());
    assertThat(plan.burner().available()).isFalse();
    assertThat(plan.burner().message()).contains("No disc burner");
  }

  @Test
  void cancellingAFinishedJobIsAConflict() {
    BurnJob done = new BurnJob();
    done.setId(UUID.randomUUID());
    done.setStudyId(study.getId());
    done.setStatus(BurnStatus.DONE);
    when(repo.findById(done.getId())).thenReturn(Optional.of(done));

    assertThatThrownBy(() -> service().cancel(done.getId(), user, null, null))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.CONFLICT));
    verify(worker, never()).cancel(any());
  }

  @Test
  void cancellingARunningJobSignalsTheWorkerAndAudits() {
    BurnJob running = new BurnJob();
    running.setId(UUID.randomUUID());
    running.setStudyId(study.getId());
    running.setStatus(BurnStatus.WRITING);
    running.setMedia(DiscMedia.CD);
    when(repo.findById(running.getId())).thenReturn(Optional.of(running));
    when(repo.requestCancel(eq(running.getId()), any())).thenReturn(1);
    when(worker.cancel(running.getId())).thenReturn(true);

    service().cancel(running.getId(), user, null, null);

    verify(worker).cancel(running.getId());
    verify(audit).log(eq("STUDY_BURN_CANCEL_REQUESTED"), eq("SUCCESS"), eq(user), eq("study"), anyString(),
        any(), any());
  }

  @Test
  void restartFailsJobsThatWereRunning() {
    BurnJob running = new BurnJob();
    running.setId(UUID.randomUUID());
    running.setStatus(BurnStatus.WRITING);
    when(repo.findByStatusIn(BurnStatus.ACTIVE)).thenReturn(List.of(running));

    service().failInterruptedJobs();

    verify(repo).abort(eq(running.getId()), eq(BurnStatus.WRITING), eq(BurnStatus.FAILED), anyString(), any());
  }
}

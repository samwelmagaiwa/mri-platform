package mnh.mri.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.aimodel.AiModelService;
import mnh.mri.analysis.dto.ReviewRegionRequest;
import mnh.mri.analysis.dto.SuggestedRegionDto;
import mnh.mri.analysis.dto.TriggerAnalysisRequest;
import mnh.mri.analysis.entity.AnalysisJob;
import mnh.mri.analysis.entity.SuggestedRegion;
import mnh.mri.analysis.repository.AnalysisJobRepository;
import mnh.mri.analysis.repository.SuggestedRegionRepository;
import mnh.mri.integration.inference.InferenceClient;
import mnh.mri.model.ModelVersionService;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.support.TransactionOperations;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

/** The analysis REST controllers and the job/region lookups behind them. */
class AnalysisEndpointsTest {

  private final UUID me = UUID.randomUUID();

  @BeforeEach
  void signIn() {
    SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(me, null, List.of()));
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  @Test
  void regionReviewActsAsTheSignedInRadiologist() {
    RegionReviewService service = mock(RegionReviewService.class);
    UUID region = UUID.randomUUID();
    SuggestedRegionDto dto = mock(SuggestedRegionDto.class);
    when(service.review(region, "EDITED", "{}", me)).thenReturn(dto);

    var res = new RegionReviewController(service).review(region, new ReviewRegionRequest("EDITED", "{}"));

    assertThat(res.getStatusCode().value()).isEqualTo(200);
    assertThat(res.getBody()).isSameAs(dto);
  }

  @Test
  void analyticsTotalsAndAveragesPerModel() {
    AnalysisJobRepository repo = mock(AnalysisJobRepository.class);
    // Columns: model, jobs, accepted jobs, mean turnaround in ms, completed jobs, fully reviewed jobs.
    when(repo.analyticsPerModel()).thenReturn(List.of(
        new Object[] {"lung", 10L, 7L, 2000.0, 9L, 8L},
        new Object[] {"brain", 4, 1, new BigDecimal("4000"), 1, 2},
        new Object[] {"new-model", 2L, 0L, BigDecimal.ZERO, 0L, 0L}));

    Map<String, Object> r = new AnalyticsController(repo).analytics();

    // Over the 10 completed jobs, (9 × 2000 + 1 × 4000) / 10; the model with none does not pull it down.
    assertThat(r).containsEntry("overallTotal", 16L).containsEntry("overallReviewed", 10L)
        .containsEntry("overallAccepted", 8L).containsEntry("avgTurnaroundMs", 2200.0);
    @SuppressWarnings("unchecked")
    List<Map<String, Object>> byModel = (List<Map<String, Object>>) r.get("byModel");
    assertThat(byModel).hasSize(3);
    assertThat(byModel.get(1)).containsOnly(Map.entry("model", "brain"), Map.entry("total", 4L),
        Map.entry("reviewed", 2L), Map.entry("accepted", 1L), Map.entry("avgTurnaroundMs", 4000.0));
  }

  @Test
  void analyticsWithNoJobsIsAllZero() {
    AnalysisJobRepository repo = mock(AnalysisJobRepository.class);
    when(repo.analyticsPerModel()).thenReturn(List.of());

    assertThat(new AnalyticsController(repo).analytics())
        .containsEntry("overallTotal", 0L).containsEntry("overallReviewed", 0L)
        .containsEntry("avgTurnaroundMs", 0.0);
  }

  @Test
  void jobControllerDelegatesWithTheSignedInUserAndOptionalModelChoice() {
    AnalysisJobService jobs = mock(AnalysisJobService.class);
    AiModelService models = mock(AiModelService.class);
    AnalysisJobController c = new AnalysisJobController(jobs, models, mock(mnh.mri.study.access.StudyAccessPolicy.class),
        mock(mnh.mri.dicomnode.RemoteCopyService.class));
    UUID study = UUID.randomUUID();
    UUID job = UUID.randomUUID();

    assertThat(c.triggerAnalysis(study, new TriggerAnalysisRequest(List.of("lung"))).getStatusCode())
        .isEqualTo(HttpStatus.ACCEPTED);
    verify(jobs).triggerAnalysis(study, me, List.of("lung"));
    c.triggerAnalysis(study, null);
    verify(jobs).triggerAnalysis(eq(study), eq(me), isNull());

    c.availableModels(study);
    verify(models).planForStudy(study);
    c.getLatestJob(study);
    verify(jobs).getLatestJob(study);
    c.getRegions(study, job);
    verify(jobs).getRegions(study, job);
  }

  // ── Lookups in AnalysisJobService ─────────────────────────────────────────

  private AnalysisJobRepository jobRepo;
  private SuggestedRegionRepository regionRepo;

  private AnalysisJobService jobService() {
    jobRepo = mock(AnalysisJobRepository.class);
    regionRepo = mock(SuggestedRegionRepository.class);
    return new AnalysisJobService(jobRepo, regionRepo, mock(StudyRepository.class), mock(ModelVersionService.class),
        mock(InferenceClient.class), new JsonMapper(), mock(AiModelService.class),
        TransactionOperations.withoutTransaction(), new SimpleMeterRegistry(), mnh.mri.settings.SystemSettings.defaults());
  }

  @Test
  void latestJobOfAStudyWithoutAnalysisIsNotFound() {
    AnalysisJobService s = jobService();
    UUID study = UUID.randomUUID();
    when(jobRepo.findTopByStudyIdOrderByRequestedAtDesc(study)).thenReturn(Optional.empty());

    assertThatThrownBy(() -> s.getLatestJob(study)).isInstanceOf(ResponseStatusException.class)
        .satisfies(e -> assertThat(((ResponseStatusException) e).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
  }

  @Test
  void regionsAreListedForAnExistingJobAndNotFoundOtherwise() {
    AnalysisJobService s = jobService();
    AnalysisJob job = new AnalysisJob();
    job.setId(UUID.randomUUID());
    SuggestedRegion r = new SuggestedRegion();
    r.setId(UUID.randomUUID());
    r.setJob(job);
    r.setLabel("nodule");
    when(jobRepo.existsById(job.getId())).thenReturn(true);
    when(regionRepo.findByJobIdOrderByCreatedAtAsc(job.getId())).thenReturn(List.of(r));

    assertThat(s.getRegions(job.getId())).singleElement()
        .satisfies(d -> assertThat(d.label()).isEqualTo("nodule"));

    UUID missing = UUID.randomUUID();
    when(jobRepo.existsById(missing)).thenReturn(false);
    assertThatThrownBy(() -> s.getRegions(missing)).isInstanceOf(ResponseStatusException.class);
    verify(regionRepo, org.mockito.Mockito.never()).findByJobIdOrderByCreatedAtAsc(missing);
  }

  @Test
  void aJobsRegionsAreOnlyReadableThroughTheStudyItBelongsTo() {
    AnalysisJobService s = jobService();
    mnh.mri.study.entity.Study own = new mnh.mri.study.entity.Study();
    own.setId(UUID.randomUUID());
    AnalysisJob job = new AnalysisJob();
    job.setId(UUID.randomUUID());
    job.setStudy(own);
    SuggestedRegion r = new SuggestedRegion();
    r.setId(UUID.randomUUID());
    r.setJob(job);
    r.setLabel("nodule");
    when(jobRepo.findById(job.getId())).thenReturn(Optional.of(job));
    when(jobRepo.existsById(job.getId())).thenReturn(true);
    when(regionRepo.findByJobIdOrderByCreatedAtAsc(job.getId())).thenReturn(List.of(r));

    assertThat(s.getRegions(own.getId(), job.getId())).hasSize(1);

    // Another study's id in the URL (for example one a doctor is allowed to open) must not unlock this job's regions.
    UUID other = UUID.randomUUID();
    assertThatThrownBy(() -> s.getRegions(other, job.getId())).isInstanceOfSatisfying(ResponseStatusException.class,
        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    UUID unknownJob = UUID.randomUUID();
    when(jobRepo.findById(unknownJob)).thenReturn(Optional.empty());
    assertThatThrownBy(() -> s.getRegions(own.getId(), unknownJob)).isInstanceOf(ResponseStatusException.class);
  }
}

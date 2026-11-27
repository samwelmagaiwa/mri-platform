package mnh.mri.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.analysis.entity.AnalysisJob;
import mnh.mri.analysis.entity.RegionReviewStatus;
import mnh.mri.analysis.entity.SuggestedRegion;
import mnh.mri.analysis.repository.SuggestedRegionRepository;
import mnh.mri.audit.AuditService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

class RegionReviewServiceTest {

  private SuggestedRegionRepository repo;
  private AuditService audit;
  private RegionReviewService service;
  private SuggestedRegion region;
  private final UUID reviewer = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    repo = mock(SuggestedRegionRepository.class);
    audit = mock(AuditService.class);
    service = new RegionReviewService(repo, audit);

    AnalysisJob job = new AnalysisJob();
    ReflectionTestUtils.setField(job, "id", UUID.randomUUID());
    region = new SuggestedRegion();
    ReflectionTestUtils.setField(region, "id", UUID.randomUUID());
    region.setJob(job);
    region.setLabel("lesion");
    region.setConfidence(new BigDecimal("0.91"));
    region.setGeometry("{\"type\":\"box\"}");
    when(repo.findById(region.getId())).thenReturn(Optional.of(region));
    when(repo.save(any())).thenAnswer(inv -> inv.getArgument(0));
  }

  private static void assertStatus(Runnable call, HttpStatus status, String text) {
    assertThatThrownBy(call::run).isInstanceOf(ResponseStatusException.class).hasMessageContaining(text)
        .satisfies(e -> assertThat(((ResponseStatusException) e).getStatusCode()).isEqualTo(status));
  }

  @Test
  void acceptingRecordsWhoAndWhenAndIsAudited() {
    var dto = service.review(region.getId(), "accepted", null, reviewer);

    assertThat(dto.reviewStatus()).isEqualTo("ACCEPTED");
    assertThat(dto.reviewedBy()).isEqualTo(reviewer);
    assertThat(dto.reviewedAt()).isNotNull();
    assertThat(dto.editedGeometry()).isNull();
    verify(audit).log("REGION_REVIEWED", "SUCCESS", reviewer, "SUGGESTED_REGION", region.getId().toString(), null, null);
  }

  @Test
  void editingKeepsTheAiGeometryAndStoresTheRadiologistsVersion() {
    var dto = service.review(region.getId(), "EDITED", "{\"type\":\"polygon\"}", reviewer);

    assertThat(dto.reviewStatus()).isEqualTo("EDITED");
    assertThat(dto.geometry()).isEqualTo("{\"type\":\"box\"}");
    assertThat(dto.editedGeometry()).isEqualTo("{\"type\":\"polygon\"}");
  }

  @Test
  void editingWithoutGeometryIsRejected() {
    assertStatus(() -> service.review(region.getId(), "EDITED", " ", reviewer), HttpStatus.BAD_REQUEST, "editedGeometry");
    verify(repo, never()).save(any());
  }

  @Test
  void unknownDecisionOrGoingBackToPendingIsRejected() {
    assertStatus(() -> service.review(region.getId(), "maybe", null, reviewer), HttpStatus.BAD_REQUEST, "Unknown decision");
    assertStatus(() -> service.review(region.getId(), "PENDING", null, reviewer), HttpStatus.BAD_REQUEST, "PENDING");
    assertThat(region.getReviewStatus()).isEqualTo(RegionReviewStatus.PENDING);
    verify(repo, never()).save(any());
  }

  @Test
  void unknownRegionIsNotFound() {
    UUID id = UUID.randomUUID();
    when(repo.findById(id)).thenReturn(Optional.empty());
    assertStatus(() -> service.review(id, "REJECTED", null, reviewer), HttpStatus.NOT_FOUND, "Region not found");
  }
}

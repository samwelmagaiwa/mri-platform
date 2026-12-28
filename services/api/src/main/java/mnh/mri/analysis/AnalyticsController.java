package mnh.mri.analysis;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.Map;
import mnh.mri.analysis.repository.AnalysisJobRepository;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/analysis-jobs")
@Tag(name = "AI Analytics", description = "Aggregate AI job statistics")
@SecurityRequirement(name = "bearerAuth")
public class AnalyticsController {

  private final AnalysisJobRepository repo;

  public AnalyticsController(AnalysisJobRepository repo) {
    this.repo = repo;
  }

  /** One row of {@link AnalysisJobRepository#analyticsPerModel()}. */
  private record ModelStats(
      String model, long total, long accepted, double avgTurnaroundMs, long completed, long reviewed) {

    static ModelStats of(Object[] row) {
      return new ModelStats(String.valueOf(row[0]), count(row[1]), count(row[2]),
          ((Number) row[3]).doubleValue(), count(row[4]), count(row[5]));
    }

    private static long count(Object value) {
      return ((Number) value).longValue();
    }

    Map<String, Object> toResponse() {
      return Map.of(
          "model", model,
          "total", total,
          "reviewed", reviewed,
          "accepted", accepted,
          "avgTurnaroundMs", avgTurnaroundMs);
    }
  }

  @Operation(summary = "AI job analytics",
      description = "Returns overall and per-model AI acceptance and turnaround stats. A job is reviewed once a "
          + "radiologist has decided on every region it suggested, and accepted if none of them was rejected (edited "
          + "counts as accepted). The acceptance rate is accepted over reviewed jobs; jobs without regions are in "
          + "neither. For admins and the Radiology HOD.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Analytics data"),
      @ApiResponse(responseCode = "401", description = "Not signed in"),
      @ApiResponse(responseCode = "403", description = "Admin or Radiology HOD role required")
  })
  @GetMapping("/analytics")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGY_HOD')")
  public Map<String, Object> analytics() {
    List<ModelStats> models = repo.analyticsPerModel().stream().map(ModelStats::of).toList();

    // Over completed jobs, not over models: each model's mean weighs as many jobs as it covers.
    long completed = models.stream().mapToLong(ModelStats::completed).sum();
    double turnaroundMs = models.stream().mapToDouble(m -> m.avgTurnaroundMs() * m.completed()).sum();

    return Map.of(
        "overallTotal", models.stream().mapToLong(ModelStats::total).sum(),
        "overallReviewed", models.stream().mapToLong(ModelStats::reviewed).sum(),
        "overallAccepted", models.stream().mapToLong(ModelStats::accepted).sum(),
        "avgTurnaroundMs", completed == 0 ? 0.0 : turnaroundMs / completed,
        "byModel", models.stream().map(ModelStats::toResponse).toList());
  }
}

package mnh.mri.analysis;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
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

  @Operation(summary = "AI job analytics", description = "Returns overall and per-model AI acceptance and turnaround stats.")
  @ApiResponse(responseCode = "200", description = "Analytics data")
  @GetMapping("/analytics")
  @PreAuthorize("hasRole('ADMIN')")
  public Map<String, Object> analytics() {
    List<Object[]> rows = repo.analyticsPerModel();
    long overallTotal    = rows.stream().mapToLong(r -> ((Number) r[1]).longValue()).sum();
    long overallAccepted = rows.stream().mapToLong(r -> ((Number) r[2]).longValue()).sum();
    // Over completed jobs, not over models: each model's mean weighs as many jobs as it covers.
    long completed = rows.stream().mapToLong(r -> ((Number) r[4]).longValue()).sum();
    double turnaroundMs = rows.stream()
        .mapToDouble(r -> ((Number) r[3]).doubleValue() * ((Number) r[4]).longValue()).sum();
    double avgMs = completed == 0 ? 0 : turnaroundMs / completed;

    List<Map<String, Object>> byModel = rows.stream().map(r -> Map.<String, Object>of(
        "model",          String.valueOf(r[0]),
        "total",          ((Number) r[1]).longValue(),
        "accepted",       ((Number) r[2]).longValue(),
        "avgTurnaroundMs", ((Number) r[3]).doubleValue()
    )).toList();

    return Map.of(
        "overallTotal",    overallTotal,
        "overallAccepted", overallAccepted,
        "avgTurnaroundMs", avgMs,
        "byModel",         byModel
    );
  }
}

package mnh.mri.analysis.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import mnh.mri.analysis.entity.SuggestedRegion;

public record SuggestedRegionDto(
    UUID id,
    UUID analysisJobId,
    String label,
    BigDecimal confidence,
    String geometry,
    String reviewStatus,
    UUID reviewedBy,
    Instant reviewedAt,
    String editedGeometry
) {
  public static SuggestedRegionDto from(SuggestedRegion r) {
    return new SuggestedRegionDto(
        r.getId(),
        r.getJob().getId(),
        r.getLabel(),
        r.getConfidence(),
        r.getGeometry(),
        r.getReviewStatus().name(),
        r.getReviewedBy(),
        r.getReviewedAt(),
        r.getEditedGeometry());
  }
}

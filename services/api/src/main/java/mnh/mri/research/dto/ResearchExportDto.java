package mnh.mri.research.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.UUID;
import mnh.mri.research.ResearchExportRequest;

@Schema(description = "A research export request and the state of its dataset")
public record ResearchExportDto(
    UUID id,
    UUID requesterId,
    String requesterName,
    String title,
    String purpose,
    String criteria,
    int studyCount,
    ResearchExportRequest.Status status,
    UUID reviewedBy,
    Instant reviewedAt,
    String reviewComment,
    @Schema(description = "Why the export failed (status FAILED)") String errorMessage,
    Instant exportedAt,
    Integer instanceCount,
    Long fileSizeBytes,
    Instant createdAt) {

  public static ResearchExportDto from(ResearchExportRequest r, String requesterName) {
    return new ResearchExportDto(
        r.getId(), r.getRequesterId(), requesterName, r.getTitle(), r.getPurpose(), r.getCriteria(),
        r.getStudyIds() == null ? 0 : r.getStudyIds().length,
        r.getStatus(), r.getReviewedBy(), r.getReviewedAt(), r.getReviewComment(), r.getErrorMessage(),
        r.getExportedAt(), r.getInstanceCount(), r.getFileSizeBytes(), r.getCreatedAt());
  }
}

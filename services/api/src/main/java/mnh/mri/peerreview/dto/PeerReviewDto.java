package mnh.mri.peerreview.dto;

import java.time.Instant;
import java.util.UUID;
import mnh.mri.peerreview.entity.PeerReview;
import mnh.mri.peerreview.entity.PeerReviewStatus;

public record PeerReviewDto(
    UUID id,
    UUID reportId,
    UUID studyId,
    UUID requestedById,
    String requestedByUsername,
    UUID assignedToId,
    String assignedToUsername,
    PeerReviewStatus status,
    String notes,
    Instant requestedAt,
    Instant completedAt
) {
  public static PeerReviewDto from(PeerReview pr) {
    return new PeerReviewDto(
        pr.getId(),
        pr.getReport().getId(),
        pr.getReport().getStudy().getId(),
        pr.getRequestedBy().getId(),
        pr.getRequestedBy().getUsername(),
        pr.getAssignedTo() != null ? pr.getAssignedTo().getId() : null,
        pr.getAssignedTo() != null ? pr.getAssignedTo().getUsername() : null,
        pr.getStatus(),
        pr.getNotes(),
        pr.getRequestedAt(),
        pr.getCompletedAt()
    );
  }
}
